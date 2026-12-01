import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { WebSocketServer, WebSocket } from 'ws';
import { Chess } from 'chess.js';
import { config } from '../shared/config.js';
import { getDb } from '../shared/db.js';
import { authenticateToken, requireAuth, type AuthenticatedRequest } from '../shared/authMiddleware.js';
import { generateRoomCode } from '../shared/security.js';
import { createRateLimiter, WsRateLimiter } from '../shared/rateLimit.js';
import { createMetrics, logEvent, summarizeMetrics, telemetryMiddleware } from '../shared/telemetry.js';
import { recordGameOutcome } from '../shared/coins.js';
import { SAFE_DARE_PROMPTS, SAFE_TRUTH_PROMPTS } from './truthOrDarePrompts.js';

const metrics = createMetrics('server2-gaming', config.ports.server2);

interface AuthedSocket extends WebSocket {
  userId?: string;
  username?: string;
  playerId?: string;
  roomId?: string;
  alive?: boolean;
}

const roomSockets = new Map<string, Set<AuthedSocket>>();
const userSockets = new Map<string, Set<AuthedSocket>>();
const inviteTimers = new Map<string, NodeJS.Timeout>();
const wsLimiter = new WsRateLimiter(60, 10_000);

function sendWs(ws: WebSocket, event: string, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event, payload, ts: Date.now() }));
  }
}

function broadcastRoom(roomId: string, event: string, payload: unknown) {
  const set = roomSockets.get(roomId);
  if (!set) return;
  for (const sock of set) {
    sendWs(sock, event, payload);
  }
}

function sendToUser(userId: string, event: string, payload: unknown) {
  const set = userSockets.get(userId);
  if (!set) return;
  for (const sock of set) {
    sendWs(sock, event, payload);
  }
}

function getRoomSnapshot(roomId: string) {
  const db = getDb();
  const room = db.prepare(`SELECT * FROM rooms WHERE id = ?`).get(roomId) as Record<string, unknown> | undefined;
  if (!room) return null;

  const members = db
    .prepare(
      `SELECT rm.user_id, rm.role, rm.connected, rm.joined_at, rm.last_seen_at,
              u.player_id, u.username, p.display_name, p.avatar_url
       FROM room_members rm
       JOIN users u ON u.id = rm.user_id
       JOIN profiles p ON p.user_id = u.id
       WHERE rm.room_id = ?
       ORDER BY rm.joined_at ASC`,
    )
    .all(roomId);

  const pendingInvite = db
    .prepare(`SELECT * FROM game_invitations WHERE room_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`)
    .get(roomId) as Record<string, unknown> | undefined;

  let activeGame: Record<string, unknown> | null = null;
  if (room.active_game_session_id) {
    const sess = db
      .prepare(`SELECT * FROM game_sessions WHERE id = ? AND status = 'active'`)
      .get(room.active_game_session_id as string) as Record<string, unknown> | undefined;
    if (sess) {
      activeGame = {
        id: sess.id,
        gameType: sess.game_type,
        status: sess.status,
        seq: sess.seq,
        state: JSON.parse(sess.state_json as string),
        startedAt: sess.started_at,
      };
    }
  }

  return {
    id: room.id,
    roomCode: room.room_code,
    ownerId: room.owner_id,
    status: room.status,
    maxPlayers: room.max_players,
    canSelectGames: members.length === 2 && room.status !== 'closed',
    members,
    pendingInvite: pendingInvite
      ? {
          id: pendingInvite.id,
          gameType: pendingInvite.game_type,
          senderId: pendingInvite.sender_id,
          receiverId: pendingInvite.receiver_id,
          status: pendingInvite.status,
          expiresAt: pendingInvite.expires_at,
        }
      : null,
    activeGame,
    createdAt: room.created_at,
  };
}

function createInitialGameState(gameType: 'chess' | 'tictactoe' | 'truth_or_dare', members: Array<Record<string, unknown>>) {
  const p1 = members[0];
  const p2 = members[1];
  if (gameType === 'chess') {
    const chess = new Chess();
    return {
      fen: chess.fen(),
      pgn: '',
      turn: 'w',
      whitePlayerId: p1.user_id,
      blackPlayerId: p2.user_id,
      whiteTimeMs: 600_000,
      blackTimeMs: 600_000,
      lastMoveAt: Date.now(),
      moves: [] as Array<{ san: string; from: string; to: string; by: string }>,
      inCheck: false,
      result: null as null | { winnerId: string | null; reason: string; isDraw: boolean },
      rematchRequestedBy: [] as string[],
    };
  }
  if (gameType === 'tictactoe') {
    return {
      board: Array(9).fill(null) as Array<string | null>,
      xPlayerId: p1.user_id,
      oPlayerId: p2.user_id,
      turnSymbol: 'X',
      scores: { [String(p1.user_id)]: 0, [String(p2.user_id)]: 0, draws: 0 },
      winningLine: null as number[] | null,
      result: null as null | { winnerId: string | null; reason: string; isDraw: boolean },
      history: [] as Array<{ round: number; winnerId: string | null; isDraw: boolean }>,
      round: 1,
      rematchRequestedBy: [] as string[],
    };
  }
  return {
    playerA: { userId: p1.user_id, name: p1.display_name || p1.username, avatarUrl: p1.avatar_url || null },
    playerB: { userId: p2.user_id, name: p2.display_name || p2.username, avatarUrl: p2.avatar_url || null },
    round: 1,
    phase: 'idle' as 'idle' | 'victim_selected' | 'prompt_assigned',
    selectionMode: 'dice_bottle' as 'bottle' | 'dice' | 'dice_bottle',
    bottleAngleDeg: 0,
    diceValues: [1, 1],
    victimId: null as string | null,
    selectorId: null as string | null,
    selectedPlayerId: null as string | null,
    chosenType: null as 'truth' | 'dare' | null,
    chosenById: null as string | null,
    currentPrompt: null as string | null,
    spinTimestamp: 0,
    history: [] as Array<{ round: number; victimId: string; selectorId: string; type: string; prompt: string; outcome: string }>,
    chat: [] as Array<{ id: string; senderId: string; senderName: string; text: string; createdAt: number }>,
  };
}

function checkTttWinner(board: Array<string | null>) {
  const lines = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];
  for (const line of lines) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winnerSymbol: board[a], line };
    }
  }
  return null;
}

export function createServer2App() {
  const db = getDb();
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(compression());
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(telemetryMiddleware('server2-gaming', metrics));
  app.use('/api/game', createRateLimiter({ windowMs: 60_000, max: 300, keyPrefix: 's2-api' }));

  app.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, ...summarizeMetrics(metrics) });
    } catch (e) {
      res.status(503).json({ ok: false, error: (e as Error).message });
    }
  });

  app.get('/metrics', (_req, res) => {
    res.json(summarizeMetrics(metrics));
  });

  // Create private 2-player room
  app.post('/api/game/rooms', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const now = Date.now();
    // Close any stale single-player rooms previously owned by same user if requested or leave active
    const roomId = crypto.randomUUID();
    let code = generateRoomCode();
    while (db.prepare(`SELECT 1 FROM rooms WHERE room_code = ? AND status != 'closed'`).get(code)) {
      code = generateRoomCode();
    }

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO rooms (id, room_code, owner_id, status, max_players, created_at, updated_at)
         VALUES (?, ?, ?, 'waiting', 2, ?, ?)`,
      ).run(roomId, code, uid, now, now);

      db.prepare(
        `INSERT INTO room_members (room_id, user_id, role, connected, joined_at, last_seen_at)
         VALUES (?, ?, 'owner', 1, ?, ?)`,
      ).run(roomId, uid, now, now);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const snap = getRoomSnapshot(roomId);
    res.status(201).json({ room: snap });
  });

  // Join existing room by Room Code
  app.post('/api/game/rooms/join', requireAuth, (req: AuthenticatedRequest, res) => {
    const roomCode = String(req.body?.roomCode || '').trim();
    if (!roomCode) {
      res.status(422).json({ error: { code: 'INVALID_ROOM_CODE', message: 'Please enter a valid Room ID.' } });
      return;
    }
    const room = db
      .prepare(`SELECT * FROM rooms WHERE room_code = ? AND status != 'closed'`)
      .get(roomCode) as Record<string, unknown> | undefined;

    if (!room) {
      res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found or already closed.' } });
      return;
    }

    const roomId = String(room.id);
    const uid = req.auth!.sub;
    const existingMember = db
      .prepare(`SELECT * FROM room_members WHERE room_id = ? AND user_id = ?`)
      .get(roomId, uid);

    const members = db.prepare(`SELECT * FROM room_members WHERE room_id = ?`).all(roomId);
    if (!existingMember && members.length >= Number(room.max_players || 2)) {
      res.status(403).json({ error: { code: 'ROOM_FULL', message: 'This private room already has 2 active players.' } });
      return;
    }

    const now = Date.now();
    if (!existingMember) {
      db.prepare(
        `INSERT INTO room_members (room_id, user_id, role, connected, joined_at, last_seen_at)
         VALUES (?, ?, 'member', 1, ?, ?)`,
      ).run(roomId, uid, now, now);
      db.prepare(`UPDATE rooms SET status = 'ready', updated_at = ? WHERE id = ?`).run(now, roomId);
    } else {
      db.prepare(`UPDATE room_members SET connected = 1, last_seen_at = ? WHERE room_id = ? AND user_id = ?`).run(
        now,
        roomId,
        uid,
      );
    }

    const snap = getRoomSnapshot(roomId);
    broadcastRoom(roomId, 'room:updated', snap);
    res.json({ room: snap });
  });

  app.get('/api/game/rooms/active', requireAuth, (req: AuthenticatedRequest, res) => {
    const row = db
      .prepare(
        `SELECT r.id FROM rooms r
         JOIN room_members rm ON rm.room_id = r.id
         WHERE rm.user_id = ? AND r.status != 'closed'
         ORDER BY r.updated_at DESC LIMIT 1`,
      )
      .get(req.auth!.sub) as { id: string } | undefined;
    if (!row) {
      res.json({ room: null });
      return;
    }
    res.json({ room: getRoomSnapshot(row.id) });
  });

  app.get('/api/game/rooms/:roomId', requireAuth, (req: AuthenticatedRequest, res) => {
    const roomId = String(req.params.roomId);
    const member = db
      .prepare(`SELECT last_seen_at FROM room_members WHERE room_id = ? AND user_id = ?`)
      .get(roomId, req.auth!.sub) as { last_seen_at?: number } | undefined;
    if (!member) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Not a member of this private room.' } });
      return;
    }
    const now = Date.now();
    if (!member.last_seen_at || now - member.last_seen_at > 3000) {
      db.prepare(`UPDATE room_members SET connected = 1, last_seen_at = ? WHERE room_id = ? AND user_id = ?`).run(
        now,
        roomId,
        req.auth!.sub,
      );
    }
    res.json({ room: getRoomSnapshot(roomId) });
  });

  // Transfer Room Ownership (Owner only)
  app.post('/api/game/rooms/:roomId/transfer-ownership', requireAuth, (req: AuthenticatedRequest, res) => {
    const roomId = String(req.params.roomId);
    const targetUserId = String(req.body?.targetUserId || '');
    const room = db.prepare(`SELECT * FROM rooms WHERE id = ? AND status != 'closed'`).get(roomId) as
      | { owner_id: string }
      | undefined;
    if (!room || room.owner_id !== req.auth!.sub) {
      res.status(403).json({ error: { code: 'OWNER_ONLY', message: 'Only the Room Owner can transfer ownership.' } });
      return;
    }
    const targetMember = db
      .prepare(`SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?`)
      .get(roomId, targetUserId);
    if (!targetMember) {
      res.status(404).json({ error: { code: 'TARGET_NOT_IN_ROOM', message: 'Target player is not in the room.' } });
      return;
    }
    db.exec('BEGIN');
    try {
      db.prepare(`UPDATE rooms SET owner_id = ?, updated_at = ? WHERE id = ?`).run(targetUserId, Date.now(), roomId);
      db.prepare(`UPDATE room_members SET role = 'member' WHERE room_id = ? AND user_id = ?`).run(roomId, req.auth!.sub);
      db.prepare(`UPDATE room_members SET role = 'owner' WHERE room_id = ? AND user_id = ?`).run(roomId, targetUserId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    const snap = getRoomSnapshot(roomId);
    broadcastRoom(roomId, 'room:updated', snap);
    res.json({ room: snap });
  });

  app.post('/api/game/action', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!wsLimiter.allow(req.auth!.sub)) {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Action rate limit exceeded.' } });
      return;
    }
    const action = String(req.body?.action || '');
    const data = (req.body?.data && typeof req.body.data === 'object' ? req.body.data : {}) as Record<string, unknown>;
    let errorPayload: { code?: string; message?: string } | null = null;
    let noticePayload: string | null = null;
    let closedPayload: { roomId?: string; reason?: string } | null = null;

    const httpShim = {
      userId: req.auth!.sub,
      username: req.auth!.username,
      playerId: req.auth!.playerId,
      roomId: String(data.roomId || ''),
      readyState: WebSocket.OPEN,
      send(raw: string) {
        try {
          const parsed = JSON.parse(raw) as { event: string; payload: any };
          if (parsed.event === 'error') errorPayload = parsed.payload;
          else if (parsed.event === 'room:notice') noticePayload = parsed.payload?.message || null;
          else if (parsed.event === 'room:closed') closedPayload = parsed.payload;
        } catch {
          // ignore
        }
      },
    } as unknown as AuthedSocket;

    handleGameWsAction(httpShim, action, data);

    if (errorPayload) {
      res.status(400).json({ error: errorPayload });
      return;
    }
    const roomId = String(data.roomId || httpShim.roomId || '');
    const room = closedPayload || !roomId ? null : getRoomSnapshot(roomId);
    res.json({
      ok: true,
      room,
      notice: noticePayload || (closedPayload as { reason?: string } | null)?.reason || null,
      closed: Boolean(closedPayload),
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/game' });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const s = client as AuthedSocket;
      if (s.alive === false) {
        s.terminate();
        continue;
      }
      s.alive = false;
      s.ping();
    }
  }, 20_000);
  heartbeat.unref();

  wss.on('connection', (ws: AuthedSocket, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const token = url.searchParams.get('token') || undefined;
    const auth = authenticateToken(token);
    if (!auth) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    ws.userId = auth.sub;
    ws.username = auth.username;
    ws.playerId = auth.playerId;
    ws.alive = true;
    metrics.activeWsConnections++;

    if (!userSockets.has(auth.sub)) userSockets.set(auth.sub, new Set());
    userSockets.get(auth.sub)!.add(ws);

    ws.on('pong', () => {
      ws.alive = true;
    });

    ws.on('message', (raw) => {
      if (!wsLimiter.allow(auth.sub)) {
        sendWs(ws, 'error', { code: 'RATE_LIMITED', message: 'Action rate limit exceeded.' });
        return;
      }
      let msg: { action: string; data?: Record<string, unknown> };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      handleGameWsAction(ws, msg.action, msg.data || {});
    });

    ws.on('close', () => {
      metrics.activeWsConnections = Math.max(0, metrics.activeWsConnections - 1);
      userSockets.get(auth.sub)?.delete(ws);
      if (ws.roomId) {
        roomSockets.get(ws.roomId)?.delete(ws);
        const remainingForUserInRoom = Array.from(roomSockets.get(ws.roomId) || []).some((s) => s.userId === auth.sub);
        if (!remainingForUserInRoom) {
          db.prepare(`UPDATE room_members SET connected = 0, last_seen_at = ? WHERE room_id = ? AND user_id = ?`).run(
            Date.now(),
            ws.roomId,
            auth.sub,
          );
          const snap = getRoomSnapshot(ws.roomId);
          if (snap && snap.status !== 'closed') {
            broadcastRoom(ws.roomId, 'room:updated', snap);
            broadcastRoom(ws.roomId, 'room:notice', {
              type: 'disconnect',
              message: `${auth.username} disconnected. Waiting for reconnection...`,
            });
          }
        }
      }
    });
  });

  function handleGameWsAction(ws: AuthedSocket, action: string, data: Record<string, unknown>) {
    const uid = ws.userId!;
    const roomId = String(data.roomId || ws.roomId || '');

    if (action === 'ping') {
      sendWs(ws, 'pong', { ts: Date.now() });
      return;
    }

    if (!roomId) {
      sendWs(ws, 'error', { code: 'MISSING_ROOM', message: 'Room ID is required.' });
      return;
    }

    const member = db.prepare(`SELECT * FROM room_members WHERE room_id = ? AND user_id = ?`).get(roomId, uid) as
      | Record<string, unknown>
      | undefined;
    if (!member) {
      sendWs(ws, 'error', { code: 'NOT_IN_ROOM', message: 'You are not authorized in this room.' });
      return;
    }

    if (action === 'room:subscribe') {
      if (ws.roomId && ws.roomId !== roomId) {
        roomSockets.get(ws.roomId)?.delete(ws);
      }
      ws.roomId = roomId;
      if (!roomSockets.has(roomId)) roomSockets.set(roomId, new Set());
      roomSockets.get(roomId)!.add(ws);
      db.prepare(`UPDATE room_members SET connected = 1, last_seen_at = ? WHERE room_id = ? AND user_id = ?`).run(
        Date.now(),
        roomId,
        uid,
      );
      const snap = getRoomSnapshot(roomId);
      sendWs(ws, 'room:snapshot', snap);
      broadcastRoom(roomId, 'room:updated', snap);
      return;
    }

    const room = db.prepare(`SELECT * FROM rooms WHERE id = ?`).get(roomId) as Record<string, unknown> | undefined;
    if (!room || room.status === 'closed') {
      sendWs(ws, 'room:closed', { roomId, reason: 'Room is closed.' });
      return;
    }

    // --- INVITE OPPONENT TO GAME (OWNER ONLY) ---
    if (action === 'game:invite') {
      if (room.owner_id !== uid) {
        sendWs(ws, 'error', { code: 'OWNER_ONLY', message: 'Only the Room Owner can select and start a game.' });
        return;
      }
      if (room.active_game_session_id) {
        sendWs(ws, 'error', { code: 'GAME_ACTIVE', message: 'Exit the current game before starting another.' });
        return;
      }
      const members = db.prepare(`SELECT user_id FROM room_members WHERE room_id = ?`).all(roomId) as Array<{
        user_id: string;
      }>;
      if (members.length < 2) {
        sendWs(ws, 'error', { code: 'NEED_TWO_PLAYERS', message: 'Wait for a second player to join the room first.' });
        return;
      }
      const gameType = String(data.gameType || '') as 'chess' | 'tictactoe' | 'truth_or_dare';
      if (!['chess', 'tictactoe', 'truth_or_dare'].includes(gameType)) {
        sendWs(ws, 'error', { code: 'INVALID_GAME', message: 'Unsupported game type.' });
        return;
      }

      const opponent = members.find((m) => m.user_id !== uid)!;
      const now = Date.now();
      const expiresAt = now + 20_000;
      const inviteId = crypto.randomUUID();

      db.prepare(`UPDATE game_invitations SET status = 'expired' WHERE room_id = ? AND status = 'pending'`).run(roomId);
      db.prepare(
        `INSERT INTO game_invitations (id, room_id, sender_id, receiver_id, game_type, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      ).run(inviteId, roomId, uid, opponent.user_id, gameType, expiresAt, now);

      const snap = getRoomSnapshot(roomId);
      broadcastRoom(roomId, 'room:updated', snap);
      broadcastRoom(roomId, 'game:invite_sent', {
        inviteId,
        roomId,
        gameType,
        senderId: uid,
        senderName: ws.username,
        receiverId: opponent.user_id,
        expiresAt,
      });

      const oldTimer = inviteTimers.get(roomId);
      if (oldTimer) clearTimeout(oldTimer);
      const timer = setTimeout(() => {
        const inv = db.prepare(`SELECT status FROM game_invitations WHERE id = ?`).get(inviteId) as
          | { status: string }
          | undefined;
        if (inv && inv.status === 'pending') {
          db.prepare(`UPDATE game_invitations SET status = 'expired', responded_at = ? WHERE id = ?`).run(
            Date.now(),
            inviteId,
          );
          const nextSnap = getRoomSnapshot(roomId);
          broadcastRoom(roomId, 'game:invite_timeout', { inviteId, roomId, gameType });
          broadcastRoom(roomId, 'room:updated', nextSnap);
        }
      }, 20_500);
      timer.unref();
      inviteTimers.set(roomId, timer);
      return;
    }

    // --- ACCEPT / DECLINE INVITATION ---
    if (action === 'game:invite_respond') {
      const inviteId = String(data.inviteId || '');
      const accept = Boolean(data.accept);
      const inv = db
        .prepare(`SELECT * FROM game_invitations WHERE id = ? AND room_id = ? AND receiver_id = ? AND status = 'pending'`)
        .get(inviteId, roomId, uid) as Record<string, unknown> | undefined;
      if (!inv) {
        sendWs(ws, 'error', { code: 'INVITE_NOT_FOUND', message: 'Invitation is no longer active.' });
        return;
      }

      const timer = inviteTimers.get(roomId);
      if (timer) clearTimeout(timer);

      const now = Date.now();
      if (now > Number(inv.expires_at)) {
        db.prepare(`UPDATE game_invitations SET status = 'expired', responded_at = ? WHERE id = ?`).run(now, inviteId);
        broadcastRoom(roomId, 'game:invite_timeout', { inviteId, roomId });
        broadcastRoom(roomId, 'room:updated', getRoomSnapshot(roomId));
        return;
      }

      if (!accept) {
        db.prepare(`UPDATE game_invitations SET status = 'declined', responded_at = ? WHERE id = ?`).run(now, inviteId);
        broadcastRoom(roomId, 'game:invite_declined', {
          inviteId,
          roomId,
          gameType: inv.game_type,
          byUserId: uid,
        });
        broadcastRoom(roomId, 'room:updated', getRoomSnapshot(roomId));
        return;
      }

      // Accepted: create ONE authoritative shared game session
      const members = db
        .prepare(
          `SELECT rm.user_id, u.username, p.display_name, p.avatar_url
           FROM room_members rm JOIN users u ON u.id = rm.user_id JOIN profiles p ON p.user_id = u.id
           WHERE rm.room_id = ? ORDER BY rm.joined_at ASC`,
        )
        .all(roomId) as Array<Record<string, unknown>>;

      if (members.length < 2) {
        sendWs(ws, 'error', { code: 'OPPONENT_MISSING', message: 'Both players must be in the room.' });
        return;
      }

      const gameType = inv.game_type as 'chess' | 'tictactoe' | 'truth_or_dare';
      const sessionId = crypto.randomUUID();
      const initialState = createInitialGameState(gameType, members);

      db.exec('BEGIN');
      try {
        db.prepare(`UPDATE game_invitations SET status = 'accepted', responded_at = ? WHERE id = ?`).run(now, inviteId);
        db.prepare(
          `INSERT INTO game_sessions (id, room_id, game_type, status, seq, state_json, started_at)
           VALUES (?, ?, ?, 'active', 0, ?, ?)`,
        ).run(sessionId, roomId, gameType, JSON.stringify(initialState), now);
        db.prepare(`UPDATE rooms SET status = 'in_game', active_game_session_id = ?, updated_at = ? WHERE id = ?`).run(
          sessionId,
          now,
          roomId,
        );
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const snap = getRoomSnapshot(roomId);
      broadcastRoom(roomId, 'game:started', snap);
      return;
    }

    // --- EXIT ACTIVE GAME ONLY (KEEP ROOM ACTIVE) ---
    if (action === 'game:exit') {
      const now = Date.now();
      if (room.active_game_session_id) {
        db.prepare(`UPDATE game_sessions SET status = 'ended', result_reason = 'player_exited', ended_at = ? WHERE id = ?`).run(
          now,
          String(room.active_game_session_id),
        );
      }
      db.prepare(`UPDATE rooms SET status = 'ready', active_game_session_id = NULL, updated_at = ? WHERE id = ?`).run(
        now,
        roomId,
      );
      const snap = getRoomSnapshot(roomId);
      broadcastRoom(roomId, 'game:ended_to_room', {
        room: snap,
        exitedBy: uid,
        exitedByName: ws.username,
        message: `${ws.username} exited the game. Returned to room game selection.`,
      });
      return;
    }

    // --- EXIT ROOM (CLOSE ROOM FOR BOTH PLAYERS) ---
    if (action === 'room:exit') {
      const now = Date.now();
      const timer = inviteTimers.get(roomId);
      if (timer) clearTimeout(timer);
      db.exec('BEGIN');
      try {
        if (room.active_game_session_id) {
          db.prepare(`UPDATE game_sessions SET status = 'ended', result_reason = 'room_closed', ended_at = ? WHERE id = ?`).run(
            now,
            String(room.active_game_session_id),
          );
        }
        db.prepare(`UPDATE game_invitations SET status = 'expired' WHERE room_id = ? AND status = 'pending'`).run(roomId);
        db.prepare(`UPDATE rooms SET status = 'closed', active_game_session_id = NULL, closed_at = ?, updated_at = ? WHERE id = ?`).run(
          now,
          now,
          roomId,
        );
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      broadcastRoom(roomId, 'room:closed', {
        roomId,
        closedBy: uid,
        closedByName: ws.username,
        reason: `${ws.username} exited the room. Room closed for all players.`,
      });
      return;
    }

    // --- GAMEPLAY ACTIONS ON ACTIVE SESSION ---
    if (!room.active_game_session_id) {
      sendWs(ws, 'error', { code: 'NO_ACTIVE_GAME', message: 'No active game session in this room.' });
      return;
    }
    const sess = db
      .prepare(`SELECT * FROM game_sessions WHERE id = ? AND status = 'active'`)
      .get(room.active_game_session_id as string) as Record<string, unknown> | undefined;
    if (!sess) return;

    const state = JSON.parse(sess.state_json as string);
    const seq = Number(sess.seq) + 1;
    const now = Date.now();
    const members = db.prepare(`SELECT user_id FROM room_members WHERE room_id = ?`).all(roomId) as Array<{
      user_id: string;
    }>;
    const playerIds = members.map((m) => m.user_id);

    // 1. CHESS ACTIONS
    if (sess.game_type === 'chess') {
      if (action === 'chess:move') {
        if (state.result) return;
        const expectedUid = state.turn === 'w' ? state.whitePlayerId : state.blackPlayerId;
        if (expectedUid !== uid) {
          sendWs(ws, 'error', { code: 'NOT_YOUR_TURN', message: 'Wait for your turn.' });
          return;
        }
        const chess = new Chess(state.fen);
        const elapsed = Math.max(0, now - Number(state.lastMoveAt || now));
        if (state.turn === 'w') state.whiteTimeMs = Math.max(0, state.whiteTimeMs - elapsed);
        else state.blackTimeMs = Math.max(0, state.blackTimeMs - elapsed);

        if (state.whiteTimeMs === 0 || state.blackTimeMs === 0) {
          const winnerId = state.whiteTimeMs === 0 ? state.blackPlayerId : state.whitePlayerId;
          state.result = { winnerId, reason: 'timeout', isDraw: false };
          saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'timeout' }, true, winnerId, false, 'chess', playerIds);
          return;
        }

        let move;
        try {
          move = chess.move({
            from: String(data.from || ''),
            to: String(data.to || ''),
            promotion: data.promotion ? String(data.promotion) : 'q',
          });
        } catch {
          move = null;
        }
        if (!move) {
          sendWs(ws, 'error', { code: 'ILLEGAL_MOVE', message: 'Illegal chess move.' });
          return;
        }

        state.fen = chess.fen();
        state.pgn = chess.pgn();
        state.turn = chess.turn();
        state.inCheck = chess.inCheck();
        state.lastMoveAt = now;
        state.moves.push({ san: move.san, from: move.from, to: move.to, by: uid });

        let ended = false;
        let winnerId: string | null = null;
        let isDraw = false;
        if (chess.isCheckmate()) {
          ended = true;
          winnerId = uid;
          state.result = { winnerId, reason: 'checkmate', isDraw: false };
        } else if (chess.isDraw() || chess.isStalemate() || chess.isThreefoldRepetition() || chess.isInsufficientMaterial()) {
          ended = true;
          isDraw = true;
          state.result = { winnerId: null, reason: chess.isStalemate() ? 'stalemate' : 'draw', isDraw: true };
        }

        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, move, ended, winnerId, isDraw, 'chess', playerIds);
        return;
      }

      if (action === 'chess:resign' && !state.result) {
        const winnerId = state.whitePlayerId === uid ? state.blackPlayerId : state.whitePlayerId;
        state.result = { winnerId, reason: 'resignation', isDraw: false };
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'resign' }, true, winnerId, false, 'chess', playerIds);
        return;
      }

      if (action === 'chess:rematch' && state.result) {
        const reqs = new Set<string>(state.rematchRequestedBy || []);
        reqs.add(uid);
        state.rematchRequestedBy = [...reqs];
        if (reqs.size >= 2) {
          const chess = new Chess();
          const swappedWhite = state.blackPlayerId;
          const swappedBlack = state.whitePlayerId;
          const resetState = {
            fen: chess.fen(),
            pgn: '',
            turn: 'w',
            whitePlayerId: swappedWhite,
            blackPlayerId: swappedBlack,
            whiteTimeMs: 600_000,
            blackTimeMs: 600_000,
            lastMoveAt: now,
            moves: [],
            inCheck: false,
            result: null,
            rematchRequestedBy: [],
          };
          saveAndBroadcastGameState(sess.id as string, roomId, seq, resetState, uid, { type: 'rematch' }, false, null, false, 'chess', playerIds);
        } else {
          saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'rematch_request' }, false, null, false, 'chess', playerIds);
        }
        return;
      }
    }

    // 2. TIC-TAC-TOE ACTIONS
    if (sess.game_type === 'tictactoe') {
      if (action === 'ttt:move' && !state.result) {
        const expectedUid = state.turnSymbol === 'X' ? state.xPlayerId : state.oPlayerId;
        if (expectedUid !== uid) {
          sendWs(ws, 'error', { code: 'NOT_YOUR_TURN', message: 'Wait for your turn.' });
          return;
        }
        const idx = Number(data.index);
        if (!Number.isInteger(idx) || idx < 0 || idx > 8 || state.board[idx] !== null) {
          sendWs(ws, 'error', { code: 'INVALID_CELL', message: 'Cell is invalid or already occupied.' });
          return;
        }
        state.board[idx] = state.turnSymbol;
        const win = checkTttWinner(state.board);
        let ended = false;
        let winnerId: string | null = null;
        let isDraw = false;

        if (win) {
          ended = true;
          winnerId = win.winnerSymbol === 'X' ? state.xPlayerId : state.oPlayerId;
          state.winningLine = win.line;
          state.scores[winnerId!] = (state.scores[winnerId!] || 0) + 1;
          state.result = { winnerId, reason: 'line_match', isDraw: false };
          state.history.push({ round: state.round, winnerId, isDraw: false });
        } else if (state.board.every((c: string | null) => c !== null)) {
          ended = true;
          isDraw = true;
          state.scores.draws = (state.scores.draws || 0) + 1;
          state.result = { winnerId: null, reason: 'draw', isDraw: true };
          state.history.push({ round: state.round, winnerId: null, isDraw: true });
        } else {
          state.turnSymbol = state.turnSymbol === 'X' ? 'O' : 'X';
        }
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { index: idx }, ended, winnerId, isDraw, 'tictactoe', playerIds);
        return;
      }

      if (action === 'ttt:rematch' && state.result) {
        const reqs = new Set<string>(state.rematchRequestedBy || []);
        reqs.add(uid);
        state.rematchRequestedBy = [...reqs];
        if (reqs.size >= 2) {
          state.board = Array(9).fill(null);
          const prevX = state.xPlayerId;
          state.xPlayerId = state.oPlayerId;
          state.oPlayerId = prevX;
          state.turnSymbol = 'X';
          state.winningLine = null;
          state.result = null;
          state.round = (state.round || 1) + 1;
          state.rematchRequestedBy = [];
        }
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'rematch' }, false, null, false, 'tictactoe', playerIds);
        return;
      }
    }

    // 3. TRUTH OR DARE ACTIONS
    if (sess.game_type === 'truth_or_dare') {
      if (action === 'tod:set_names') {
        if (typeof data.nameA === 'string' && data.nameA.trim()) state.playerA.name = data.nameA.trim().slice(0, 24);
        if (typeof data.nameB === 'string' && data.nameB.trim()) state.playerB.name = data.nameB.trim().slice(0, 24);
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'names' }, false, null, false, 'truth_or_dare', playerIds);
        return;
      }

      if (action === 'tod:spin') {
        if (state.victimId) {
          sendWs(ws, 'error', { code: 'ROUND_IN_PROGRESS', message: 'Complete or skip the current round before spinning again.' });
          return;
        }
        const mode = data.mode === 'dice' ? 'dice' : data.mode === 'bottle' ? 'bottle' : 'dice_bottle';
        state.selectionMode = mode;

        // Roll two fair dice and spin bottle to point directly at the selected Victim
        const d1 = crypto.randomInt(1, 7);
        const d2 = crypto.randomInt(1, 7);
        state.diceValues = [d1, d2];
        const pickA = (d1 + d2) % 2 === 1;
        const victim = pickA ? state.playerA : state.playerB;
        const opponent = pickA ? state.playerB : state.playerA;

        const base = Number(state.bottleAngleDeg || 0);
        const spins = 360 * (4 + crypto.randomInt(0, 3));
        // Left player (A) sits at 270deg (West), Right player (B) sits at 90deg (East)
        const targetAngle = pickA ? 270 : 90;
        const jitter = crypto.randomInt(-12, 13);
        state.bottleAngleDeg = base - (base % 360) + spins + targetAngle + jitter;

        state.phase = 'victim_selected';
        state.victimId = victim.userId;
        state.selectorId = opponent.userId;
        state.selectedPlayerId = victim.userId;
        state.chosenType = null;
        state.chosenById = null;
        state.currentPrompt = null;
        state.spinTimestamp = now;

        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'spin', mode, victimId: victim.userId }, false, null, false, 'truth_or_dare', playerIds);
        return;
      }

      if (action === 'tod:choose') {
        if (!state.victimId || !state.selectorId) {
          sendWs(ws, 'error', { code: 'NO_VICTIM', message: 'Roll the dice / spin the bottle first.' });
          return;
        }
        if (state.chosenType) {
          sendWs(ws, 'error', { code: 'ALREADY_SELECTED', message: 'Truth or Dare has already been chosen for this round.' });
          return;
        }
        if (uid === state.victimId || uid !== state.selectorId) {
          sendWs(ws, 'error', {
            code: 'VICTIM_CANNOT_CHOOSE',
            message: 'The victim cannot select Truth or Dare. Only the opponent chooses!',
          });
          return;
        }
        const choice = data.choice === 'dare' ? 'dare' : 'truth';
        const deck = choice === 'truth' ? SAFE_TRUTH_PROMPTS : SAFE_DARE_PROMPTS;
        const prompt = deck[crypto.randomInt(0, deck.length)];
        state.chosenType = choice;
        state.chosenById = uid;
        state.currentPrompt = prompt;
        state.phase = 'prompt_assigned';
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'choose', choice, by: uid }, false, null, false, 'truth_or_dare', playerIds);
        return;
      }

      if (action === 'tod:complete_round') {
        const outcome = data.outcome === 'skipped' ? 'skipped' : 'completed';
        if (state.victimId && state.chosenType && state.currentPrompt) {
          state.history.unshift({
            round: state.round,
            victimId: state.victimId,
            selectorId: state.selectorId,
            type: state.chosenType,
            prompt: state.currentPrompt,
            outcome,
          });
          state.history = state.history.slice(0, 30);
        }
        state.round = (state.round || 1) + 1;
        state.phase = 'idle';
        state.victimId = null;
        state.selectorId = null;
        state.selectedPlayerId = null;
        state.chosenType = null;
        state.chosenById = null;
        state.currentPrompt = null;
        if (outcome === 'completed') {
          recordGameOutcome({
            gameType: 'truth_or_dare',
            playerIds,
            winnerId: null,
            isDraw: true,
            sessionId: sess.id as string,
          });
        }
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'complete', outcome }, false, null, false, 'truth_or_dare', playerIds);
        return;
      }

      if (action === 'tod:restart') {
        state.round = 1;
        state.phase = 'idle';
        state.victimId = null;
        state.selectorId = null;
        state.selectedPlayerId = null;
        state.chosenType = null;
        state.chosenById = null;
        state.currentPrompt = null;
        state.history = [];
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'restart' }, false, null, false, 'truth_or_dare', playerIds);
        return;
      }

      if (action === 'tod:chat') {
        const text = String(data.text || '').trim().slice(0, 500);
        if (!text) return;
        const senderName = uid === state.playerA.userId ? state.playerA.name : state.playerB.name;
        state.chat.push({
          id: crypto.randomUUID(),
          senderId: uid,
          senderName,
          text,
          createdAt: now,
        });
        if (state.chat.length > 80) state.chat.shift();
        saveAndBroadcastGameState(sess.id as string, roomId, seq, state, uid, { type: 'chat' }, false, null, false, 'truth_or_dare', playerIds);
        return;
      }
    }
  }

  function saveAndBroadcastGameState(
    sessionId: string,
    roomId: string,
    seq: number,
    state: Record<string, unknown>,
    actorId: string,
    movePayload: unknown,
    ended: boolean,
    winnerId: string | null,
    isDraw: boolean,
    gameType: 'chess' | 'tictactoe' | 'truth_or_dare',
    playerIds: string[],
  ) {
    const now = Date.now();
    db.prepare(`UPDATE game_sessions SET seq = ?, state_json = ? WHERE id = ?`).run(seq, JSON.stringify(state), sessionId);
    db.prepare(
      `INSERT INTO game_moves (id, session_id, seq, player_id, move_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), sessionId, seq, actorId, JSON.stringify(movePayload), now);

    if (ended && (gameType === 'chess' || gameType === 'tictactoe')) {
      recordGameOutcome({
        gameType,
        playerIds,
        winnerId,
        isDraw,
        sessionId,
      });
    }

    broadcastRoom(roomId, 'game:state', {
      sessionId,
      gameType,
      seq,
      state,
    });
  }

  return { app, server, wss };
}

export function startServer2(port = config.ports.server2) {
  const { app, server, wss } = createServer2App();
  server.listen(port, () => {
    logEvent('info', 'server2-gaming', 'listening', { port });
  });
  return { app, server, wss };
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  startServer2();
}
