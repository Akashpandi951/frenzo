import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { WebSocketServer, WebSocket } from 'ws';
import { config } from '../shared/config.js';
import { getDb } from '../shared/db.js';
import { authenticateToken, requireAuth, type AuthenticatedRequest } from '../shared/authMiddleware.js';
import { createRateLimiter, WsRateLimiter } from '../shared/rateLimit.js';
import { createMetrics, logEvent, summarizeMetrics, telemetryMiddleware } from '../shared/telemetry.js';

const metrics = createMetrics('server3-communication', config.ports.server3);

interface CommSocket extends WebSocket {
  userId?: string;
  username?: string;
  playerId?: string;
  alive?: boolean;
}

const activeCommSockets = new Map<string, Set<CommSocket>>();
const activeCalls = new Map<
  string,
  { callId: string; callerId: string; calleeId: string; mode: 'audio' | 'video'; conversationId: string; timeout?: NodeJS.Timeout }
>();
const commLimiter = new WsRateLimiter(80, 10_000);

function sendWs(ws: WebSocket, event: string, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event, payload, ts: Date.now() }));
  }
}

function pushToUser(userId: string, event: string, payload: unknown) {
  const set = activeCommSockets.get(userId);
  if (!set) return;
  for (const sock of set) sendWs(sock, event, payload);
}

/** Broadcasts a message event to both participants and echoes to non-socket callers (e.g. HTTP-sync). */
function broadcastMessageEvent(
  actorWs: CommSocket,
  senderId: string,
  recipientId: string,
  event: 'comm:message' | 'comm:message_updated',
  payload: unknown,
) {
  pushToUser(senderId, event, payload);
  pushToUser(recipientId, event, payload);
  if (!activeCommSockets.get(senderId)?.has(actorWs)) {
    sendWs(actorWs, event, payload);
  }
}

function isBlockedBetween(uidA: string, uidB: string): boolean {
  const db = getDb();
  const rows = db.prepare(`SELECT user_id, privacy_json FROM user_settings WHERE user_id IN (?, ?)`).all(uidA, uidB) as Array<{
    user_id: string;
    privacy_json: string;
  }>;
  for (const r of rows) {
    try {
      const p = JSON.parse(r.privacy_json);
      const blocked = Array.isArray(p.blockedUsers) ? p.blockedUsers : [];
      if (r.user_id === uidA && blocked.includes(uidB)) return true;
      if (r.user_id === uidB && blocked.includes(uidA)) return true;
    } catch {
      // ignore malformed
    }
  }
  return false;
}

function getOrCreateConversation(uidA: string, uidB: string) {
  const db = getDb();
  const [userA, userB] = uidA < uidB ? [uidA, uidB] : [uidB, uidA];
  let conv = db
    .prepare(`SELECT * FROM conversations WHERE user_a = ? AND user_b = ?`)
    .get(userA, userB) as Record<string, unknown> | undefined;
  if (!conv) {
    const id = crypto.randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO conversations (id, user_a, user_b, last_message_at, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(id, userA, userB, now, now);
    conv = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(id) as Record<string, unknown>;
  }
  return conv;
}

export function createServer3App() {
  const db = getDb();
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(compression());
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(telemetryMiddleware('server3-communication', metrics));
  app.use('/api/comm', createRateLimiter({ windowMs: 60_000, max: 350, keyPrefix: 's3-api' }));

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

  // List authorized conversations for current user
  app.get('/api/comm/conversations', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const convs = db
      .prepare(
        `SELECT c.*,
                CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END AS peer_id,
                CASE WHEN c.user_a = ? THEN c.pinned_by_a ELSE c.pinned_by_b END AS pinned,
                CASE WHEN c.user_a = ? THEN c.archived_by_a ELSE c.archived_by_b END AS archived,
                u.player_id AS peer_player_id, u.username AS peer_username,
                p.display_name AS peer_display_name, p.avatar_url AS peer_avatar_url,
                p.online_status AS peer_online_status, p.last_seen_at AS peer_last_seen_at,
                p.e2ee_public_key AS peer_e2ee_public_key, p.e2ee_key_fingerprint AS peer_e2ee_fingerprint
         FROM conversations c
         JOIN users u ON u.id = CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END
         JOIN profiles p ON p.user_id = u.id
         WHERE (c.user_a = ? OR c.user_b = ?) AND u.status = 'active'
         ORDER BY pinned DESC, c.last_message_at DESC`,
      )
      .all(uid, uid, uid, uid, uid, uid) as Array<Record<string, unknown>>;

    const enriched = convs.map((c) => {
      const lastMsg = db
        .prepare(
          `SELECT id, sender_id, msg_type, body, encrypted, deleted_at, created_at
           FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1`,
        )
        .get(c.id as string) as Record<string, unknown> | undefined;
      const unread = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ? AND recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL`,
        )
        .get(c.id as string, uid) as { cnt: number };
      return {
        ...c,
        pinned: Boolean(c.pinned),
        archived: Boolean(c.archived),
        unreadCount: unread.cnt,
        lastMessage: lastMsg || null,
      };
    });

    res.json({ conversations: enriched });
  });

  // Start or retrieve conversation with a peer
  app.post('/api/comm/conversations/with/:peerId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const peerId = String(req.params.peerId);
    if (!peerId || peerId === uid) {
      res.status(422).json({ error: { code: 'INVALID_PEER', message: 'Cannot start conversation with yourself.' } });
      return;
    }
    const peer = db
      .prepare(
        `SELECT u.id, u.player_id, u.username, p.display_name, p.avatar_url, p.online_status, p.last_seen_at, p.e2ee_public_key, p.e2ee_key_fingerprint
         FROM users u JOIN profiles p ON p.user_id = u.id
         WHERE u.id = ? AND u.status = 'active'`,
      )
      .get(peerId) as Record<string, unknown> | undefined;
    if (!peer) {
      res.status(404).json({ error: { code: 'USER_NOT_FOUND', message: 'Target user not found.' } });
      return;
    }
    if (isBlockedBetween(uid, peerId)) {
      res.status(403).json({ error: { code: 'BLOCKED', message: 'Messaging is blocked between these users.' } });
      return;
    }
    const conv = getOrCreateConversation(uid, peerId);
    res.json({
      conversation: {
        ...conv,
        peer_id: peer.id,
        peer_player_id: peer.player_id,
        peer_username: peer.username,
        peer_display_name: peer.display_name,
        peer_avatar_url: peer.avatar_url,
        peer_online_status: peer.online_status,
        peer_last_seen_at: peer.last_seen_at,
        peer_e2ee_public_key: peer.e2ee_public_key,
        peer_e2ee_fingerprint: peer.e2ee_key_fingerprint,
      },
    });
  });

  // Authorized message history
  app.get('/api/comm/conversations/:convId/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const convId = String(req.params.convId);
    const conv = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(convId) as
      | { user_a: string; user_b: string }
      | undefined;
    if (!conv || (conv.user_a !== uid && conv.user_b !== uid)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Not authorized to view this conversation.' } });
      return;
    }
    const rows = db
      .prepare(
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 200`,
      )
      .all(convId);
    res.json({ messages: rows });
  });

  app.patch('/api/comm/conversations/:convId/flags', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const convId = String(req.params.convId);
    const conv = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(convId) as
      | { user_a: string; user_b: string; pinned_by_a: number; pinned_by_b: number; archived_by_a: number; archived_by_b: number }
      | undefined;
    if (!conv || (conv.user_a !== uid && conv.user_b !== uid)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Not authorized.' } });
      return;
    }
    const isA = conv.user_a === uid;
    if (typeof req.body?.pinned === 'boolean') {
      db.prepare(`UPDATE conversations SET ${isA ? 'pinned_by_a' : 'pinned_by_b'} = ? WHERE id = ?`).run(
        req.body.pinned ? 1 : 0,
        convId,
      );
    }
    if (typeof req.body?.archived === 'boolean') {
      db.prepare(`UPDATE conversations SET ${isA ? 'archived_by_a' : 'archived_by_b'} = ? WHERE id = ?`).run(
        req.body.archived ? 1 : 0,
        convId,
      );
    }
    res.json({ ok: true });
  });

  app.get('/api/comm/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`)
      .all(req.auth!.sub);
    res.json({ notifications: rows });
  });

  app.post('/api/comm/notifications/read', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`).run(
      Date.now(),
      req.auth!.sub,
    );
    res.json({ ok: true });
  });

  app.post('/api/comm/action', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!commLimiter.allow(req.auth!.sub)) {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Messaging rate limit exceeded.' } });
      return;
    }
    const action = String(req.body?.action || '');
    const data = (req.body?.data && typeof req.body.data === 'object' ? req.body.data : {}) as Record<string, unknown>;
    let errorPayload: { code?: string; message?: string } | null = null;
    let lastMsg: unknown = null;

    const httpShim = {
      userId: req.auth!.sub,
      username: req.auth!.username,
      playerId: req.auth!.playerId,
      readyState: WebSocket.OPEN,
      send(raw: string) {
        try {
          const parsed = JSON.parse(raw) as { event: string; payload: any };
          if (parsed.event === 'error') errorPayload = parsed.payload;
          else if (parsed.event === 'comm:message' || parsed.event === 'comm:message_updated') {
            lastMsg = parsed.payload;
          }
        } catch {
          // ignore
        }
      },
    } as unknown as CommSocket;

    handleCommAction(httpShim, action, data);

    if (errorPayload) {
      res.status(400).json({ error: errorPayload });
      return;
    }
    res.json({ ok: true, message: lastMsg });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/comm' });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const s = client as CommSocket;
      if (s.alive === false) {
        s.terminate();
        continue;
      }
      s.alive = false;
      s.ping();
    }
  }, 20_000);
  heartbeat.unref();

  wss.on('connection', (ws: CommSocket, req) => {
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

    if (!activeCommSockets.has(auth.sub)) activeCommSockets.set(auth.sub, new Set());
    activeCommSockets.get(auth.sub)!.add(ws);

    const now = Date.now();
    db.prepare(`UPDATE profiles SET online_status = 'online', last_seen_at = ? WHERE user_id = ?`).run(now, auth.sub);
    broadcastPresence(auth.sub, 'online', now);

    // Mark undelivered messages for this user as delivered
    const undelivered = db
      .prepare(`SELECT id, conversation_id, sender_id FROM messages WHERE recipient_id = ? AND delivered_at IS NULL`)
      .all(auth.sub) as Array<{ id: string; conversation_id: string; sender_id: string }>;
    if (undelivered.length > 0) {
      db.prepare(`UPDATE messages SET delivered_at = ? WHERE recipient_id = ? AND delivered_at IS NULL`).run(
        now,
        auth.sub,
      );
      for (const m of undelivered) {
        pushToUser(m.sender_id, 'comm:receipt', {
          messageId: m.id,
          conversationId: m.conversation_id,
          deliveredAt: now,
        });
      }
    }

    ws.on('pong', () => {
      ws.alive = true;
    });

    ws.on('message', (raw) => {
      if (!commLimiter.allow(auth.sub)) {
        sendWs(ws, 'error', { code: 'RATE_LIMITED', message: 'Messaging rate limit exceeded.' });
        return;
      }
      let msg: { action: string; data?: Record<string, unknown> };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      handleCommAction(ws, msg.action, msg.data || {});
    });

    ws.on('close', () => {
      metrics.activeWsConnections = Math.max(0, metrics.activeWsConnections - 1);
      const set = activeCommSockets.get(auth.sub);
      set?.delete(ws);
      if (!set || set.size === 0) {
        const offAt = Date.now();
        db.prepare(`UPDATE profiles SET online_status = 'offline', last_seen_at = ? WHERE user_id = ?`).run(
          offAt,
          auth.sub,
        );
        broadcastPresence(auth.sub, 'offline', offAt);
      }
    });
  });

  function broadcastPresence(userId: string, status: 'online' | 'offline', lastSeenAt: number) {
    const convs = db
      .prepare(`SELECT user_a, user_b FROM conversations WHERE user_a = ? OR user_b = ?`)
      .all(userId, userId) as Array<{ user_a: string; user_b: string }>;
    for (const c of convs) {
      const peerId = c.user_a === userId ? c.user_b : c.user_a;
      pushToUser(peerId, 'comm:presence', { userId, status, lastSeenAt });
    }
  }

  function handleCommAction(ws: CommSocket, action: string, data: Record<string, unknown>) {
    const uid = ws.userId!;
    const now = Date.now();

    if (action === 'ping') {
      sendWs(ws, 'pong', { ts: now });
      return;
    }

    if (action === 'comm:send') {
      const convId = String(data.conversationId || '');
      const conv = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(convId) as
        | { id: string; user_a: string; user_b: string }
        | undefined;
      if (!conv || (conv.user_a !== uid && conv.user_b !== uid)) {
        sendWs(ws, 'error', { code: 'FORBIDDEN', message: 'Not authorized in this conversation.' });
        return;
      }
      const recipientId = conv.user_a === uid ? conv.user_b : conv.user_a;
      if (isBlockedBetween(uid, recipientId)) {
        sendWs(ws, 'error', { code: 'BLOCKED', message: 'Cannot message a blocked user.' });
        return;
      }

      const msgType = ['text', 'image', 'video', 'voice', 'call_log'].includes(String(data.msgType))
        ? String(data.msgType)
        : 'text';
      const body = String(data.body || '').slice(0, 8000);
      const encrypted = Boolean(data.encrypted) ? 1 : 0;
      const iv = data.iv ? String(data.iv).slice(0, 128) : null;
      const mediaId = data.mediaId ? String(data.mediaId) : null;
      const mediaMetaJson = data.mediaMeta ? JSON.stringify(data.mediaMeta) : null;
      const replyToId = data.replyToId ? String(data.replyToId) : null;
      const msgId = crypto.randomUUID();

      const recipientOnline = (activeCommSockets.get(recipientId)?.size || 0) > 0;
      const deliveredAt = recipientOnline ? now : null;

      db.prepare(
        `INSERT INTO messages (id, conversation_id, sender_id, recipient_id, msg_type, body, encrypted, iv, media_id, media_meta_json, reply_to_id, delivered_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(msgId, convId, uid, recipientId, msgType, body, encrypted, iv, mediaId, mediaMetaJson, replyToId, deliveredAt, now);

      db.prepare(`UPDATE conversations SET last_message_at = ? WHERE id = ?`).run(now, convId);
      db.prepare(
        `INSERT INTO notifications (id, user_id, type, title, body, payload_json, created_at) VALUES (?, ?, 'message', ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        recipientId,
        `New message from ${ws.username}`,
        encrypted ? 'Encrypted message' : msgType === 'text' ? body.slice(0, 80) : `Sent a ${msgType}`,
        JSON.stringify({ conversationId: convId, senderId: uid }),
        now,
      );

      const saved = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msgId);
      broadcastMessageEvent(ws, uid, recipientId, 'comm:message', saved);
      return;
    }

    if (action === 'comm:typing') {
      const convId = String(data.conversationId || '');
      const conv = db.prepare(`SELECT user_a, user_b FROM conversations WHERE id = ?`).get(convId) as
        | { user_a: string; user_b: string }
        | undefined;
      if (!conv || (conv.user_a !== uid && conv.user_b !== uid)) return;
      const peerId = conv.user_a === uid ? conv.user_b : conv.user_a;
      pushToUser(peerId, 'comm:typing', { conversationId: convId, userId: uid, typing: Boolean(data.typing) });
      return;
    }

    if (action === 'comm:read') {
      const convId = String(data.conversationId || '');
      const conv = db.prepare(`SELECT user_a, user_b FROM conversations WHERE id = ?`).get(convId) as
        | { user_a: string; user_b: string }
        | undefined;
      if (!conv || (conv.user_a !== uid && conv.user_b !== uid)) return;
      const peerId = conv.user_a === uid ? conv.user_b : conv.user_a;
      db.prepare(
        `UPDATE messages SET read_at = ?, delivered_at = COALESCE(delivered_at, ?) WHERE conversation_id = ? AND recipient_id = ? AND read_at IS NULL`,
      ).run(now, now, convId, uid);
      pushToUser(peerId, 'comm:read_receipt', { conversationId: convId, readerId: uid, readAt: now });
      return;
    }

    if (action === 'comm:edit') {
      const msgId = String(data.messageId || '');
      const nextBody = String(data.body || '').trim().slice(0, 8000);
      const msg = db.prepare(`SELECT * FROM messages WHERE id = ? AND sender_id = ?`).get(msgId, uid) as
        | { conversation_id: string; recipient_id: string }
        | undefined;
      if (!msg || !nextBody) return;
      db.prepare(`UPDATE messages SET body = ?, edited_at = ? WHERE id = ?`).run(nextBody, now, msgId);
      const updated = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msgId);
      broadcastMessageEvent(ws, uid, msg.recipient_id, 'comm:message_updated', updated);
      return;
    }

    if (action === 'comm:delete') {
      const msgId = String(data.messageId || '');
      const msg = db.prepare(`SELECT * FROM messages WHERE id = ? AND sender_id = ?`).get(msgId, uid) as
        | { conversation_id: string; recipient_id: string }
        | undefined;
      if (!msg) return;
      db.prepare(`UPDATE messages SET deleted_at = ?, body = '' WHERE id = ?`).run(now, msgId);
      const updated = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msgId);
      broadcastMessageEvent(ws, uid, msg.recipient_id, 'comm:message_updated', updated);
      return;
    }

    // --- WEBRTC AUDIO / VIDEO CALL SIGNALING ---
    if (action === 'call:initiate') {
      const calleeId = String(data.calleeId || '');
      const conversationId = String(data.conversationId || '');
      const mode = data.mode === 'video' ? 'video' : 'audio';
      if (!calleeId || isBlockedBetween(uid, calleeId)) {
        sendWs(ws, 'error', { code: 'CALL_BLOCKED', message: 'Cannot call this user.' });
        return;
      }
      const callId = crypto.randomUUID();
      const callerProfile = db
        .prepare(`SELECT u.username, p.display_name, p.avatar_url FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = ?`)
        .get(uid) as { username: string; display_name: string; avatar_url: string | null } | undefined;

      const timeout = setTimeout(() => {
        const active = activeCalls.get(callId);
        if (active) {
          activeCalls.delete(callId);
          db.prepare(
            `INSERT INTO notifications (id, user_id, type, title, body, payload_json, created_at) VALUES (?, ?, 'missed_call', 'Missed Call', ?, ?, ?)`,
          ).run(
            crypto.randomUUID(),
            calleeId,
            `Missed ${mode} call from ${callerProfile?.display_name || ws.username}`,
            JSON.stringify({ callId, callerId: uid, mode }),
            Date.now(),
          );
          pushToUser(uid, 'call:missed', { callId, reason: 'No answer (timeout)' });
          pushToUser(calleeId, 'call:missed', { callId, callerId: uid, mode });
        }
      }, 30_000);
      timeout.unref();

      activeCalls.set(callId, { callId, callerId: uid, calleeId, mode, conversationId, timeout });
      pushToUser(calleeId, 'call:incoming', {
        callId,
        conversationId,
        mode,
        caller: {
          id: uid,
          username: callerProfile?.username || ws.username,
          displayName: callerProfile?.display_name || ws.username,
          avatarUrl: callerProfile?.avatar_url || null,
        },
      });
      sendWs(ws, 'call:ringing', { callId, calleeId, mode });
      return;
    }

    if (action === 'call:accept') {
      const callId = String(data.callId || '');
      const call = activeCalls.get(callId);
      if (!call || call.calleeId !== uid) return;
      if (call.timeout) clearTimeout(call.timeout);
      pushToUser(call.callerId, 'call:accepted', { callId, by: uid });
      return;
    }

    if (action === 'call:reject') {
      const callId = String(data.callId || '');
      const call = activeCalls.get(callId);
      if (!call || (call.calleeId !== uid && call.callerId !== uid)) return;
      if (call.timeout) clearTimeout(call.timeout);
      activeCalls.delete(callId);
      pushToUser(call.callerId, 'call:rejected', { callId, by: uid });
      pushToUser(call.calleeId, 'call:rejected', { callId, by: uid });
      return;
    }

    if (action === 'call:offer' || action === 'call:answer' || action === 'call:ice' || action === 'call:media_state') {
      const callId = String(data.callId || '');
      const call = activeCalls.get(callId);
      if (!call || (call.callerId !== uid && call.calleeId !== uid)) return;
      const targetId = call.callerId === uid ? call.calleeId : call.callerId;
      pushToUser(targetId, action, { ...data, from: uid });
      return;
    }

    if (action === 'call:hangup') {
      const callId = String(data.callId || '');
      const call = activeCalls.get(callId);
      if (!call || (call.callerId !== uid && call.calleeId !== uid)) return;
      if (call.timeout) clearTimeout(call.timeout);
      activeCalls.delete(callId);
      const targetId = call.callerId === uid ? call.calleeId : call.callerId;
      pushToUser(targetId, 'call:ended', { callId, by: uid, durationSec: data.durationSec || 0 });
      pushToUser(uid, 'call:ended', { callId, by: uid, durationSec: data.durationSec || 0 });
      return;
    }
  }

  return { app, server, wss };
}

export function startServer3(port = config.ports.server3) {
  const { app, server, wss } = createServer3App();
  server.listen(port, () => {
    logEvent('info', 'server3-communication', 'listening', { port });
  });
  return { app, server, wss };
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  startServer3();
}
