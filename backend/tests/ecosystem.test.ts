import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';

// Isolate test database in a temporary directory before importing app modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frenzo-test-'));
process.env.FRENZO_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.FRENZO_MEDIA_DIR = path.join(tmpDir, 'uploads');
process.env.FRENZO_QUIET_LOGS = '1';
process.env.GATEWAY_PORT = '4100';
process.env.SERVER1_PORT = '4101';
process.env.SERVER2_PORT = '4102';
process.env.SERVER3_PORT = '4103';
process.env.SERVER1_UPSTREAMS = 'http://127.0.0.1:4101';
process.env.SERVER2_UPSTREAMS = 'http://127.0.0.1:4102';
process.env.SERVER3_UPSTREAMS = 'http://127.0.0.1:4103';

const { startServer1 } = await import('../src/server1-app/index.js');
const { startServer2 } = await import('../src/server2-game/index.js');
const { startServer3 } = await import('../src/server3-comm/index.js');
const { startGateway } = await import('../src/gateway/index.js');
const { closeDb } = await import('../src/shared/db.js');

const BASE = 'http://127.0.0.1:4100';
const WS_GAME = 'ws://127.0.0.1:4100/ws/game';
const WS_COMM = 'ws://127.0.0.1:4100/ws/comm';

let s1: ReturnType<typeof startServer1>;
let s2: ReturnType<typeof startServer2>;
let s3: ReturnType<typeof startServer3>;
let gw: ReturnType<typeof startGateway>;

test.before(async () => {
  s1 = startServer1(4101);
  s2 = startServer2(4102);
  s3 = startServer3(4103);
  gw = startGateway(4100);
  await new Promise((r) => setTimeout(r, 400));
});

test.after(() => {
  gw.close();
  s1.server.close();
  s2.server.close();
  s3.server.close();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function api(pathUrl: string, opts: RequestInit = {}, token?: string) {
  const headers = new Headers(opts.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(opts.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${BASE}${pathUrl}`, { ...opts, headers });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json as any };
}

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForEvent(ws: WebSocket, eventName: string, timeoutMs = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error(`Timeout waiting for WS event: ${eventName}`));
    }, timeoutMs);
    const handler = (raw: Buffer) => {
      const msg = JSON.parse(raw.toString());
      if (msg.event === eventName) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(msg.payload);
      }
    };
    ws.on('message', handler);
  });
}

test('FRENZO full cross-platform ecosystem integration & security suite', async () => {
  // 1. Register 3 users across Android, Web, and Windows
  const regA = await api('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username: 'alpha_android',
      email: 'alpha@frenzo.test',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      platform: 'android',
    }),
  });
  assert.equal(regA.status, 201);
  assert.ok(regA.data.user.playerId.startsWith('FRZ-'));
  assert.equal(regA.data.user.coins, 500);

  const regB = await api('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username: 'beta_web',
      email: 'beta@frenzo.test',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      platform: 'web',
    }),
  });
  assert.equal(regB.status, 201);

  const regC = await api('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username: 'gamma_windows',
      email: 'gamma@frenzo.test',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      platform: 'windows',
    }),
  });
  assert.equal(regC.status, 201);

  // 2. Same user (alpha_android) logs in from Windows platform -> shared account & multiple device sessions
  const loginAWin = await api('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'alpha_android', password: 'Password123!', platform: 'windows' }),
  });
  assert.equal(loginAWin.status, 200);
  assert.equal(loginAWin.data.user.playerId, regA.data.user.playerId);

  const tokenA = regA.data.accessToken;
  const tokenB = regB.data.accessToken;
  const tokenC = regC.data.accessToken;

  // 3. Create Room (Player A) & Invalid Join & Valid Join (Player B) & 3rd Player Blocked
  const createRoom = await api('/api/game/rooms', { method: 'POST' }, tokenA);
  assert.equal(createRoom.status, 201);
  const room = createRoom.data.room;
  assert.equal(room.canSelectGames, false);
  assert.equal(room.ownerId, regA.data.user.id);

  const invalidJoin = await api('/api/game/rooms/join', { method: 'POST', body: JSON.stringify({ roomCode: '000000' }) }, tokenB);
  assert.equal(invalidJoin.status, 404);

  const joinB = await api('/api/game/rooms/join', { method: 'POST', body: JSON.stringify({ roomCode: room.roomCode }) }, tokenB);
  assert.equal(joinB.status, 200);
  assert.equal(joinB.data.room.canSelectGames, true);
  assert.equal(joinB.data.room.members.length, 2);

  // 3rd unauthorized player cannot enter 2-player room
  const joinC = await api('/api/game/rooms/join', { method: 'POST', body: JSON.stringify({ roomCode: room.roomCode }) }, tokenC);
  assert.equal(joinC.status, 403);

  // 4. Connect WebSockets for Player A & Player B
  const wsA = await connectWs(`${WS_GAME}?token=${encodeURIComponent(tokenA)}`);
  const wsB = await connectWs(`${WS_GAME}?token=${encodeURIComponent(tokenB)}`);

  wsA.send(JSON.stringify({ action: 'room:subscribe', data: { roomId: room.id } }));
  wsB.send(JSON.stringify({ action: 'room:subscribe', data: { roomId: room.id } }));
  await waitForEvent(wsA, 'room:snapshot');
  await waitForEvent(wsB, 'room:snapshot');

  // 5. Invitation decline test (Owner sends TTT invite, B declines -> stays in room)
  const inviteSentP = waitForEvent(wsB, 'game:invite_sent');
  wsA.send(JSON.stringify({ action: 'game:invite', data: { roomId: room.id, gameType: 'tictactoe' } }));
  const inv = await inviteSentP;
  const declinedP = waitForEvent(wsA, 'game:invite_declined');
  wsB.send(JSON.stringify({ action: 'game:invite_respond', data: { roomId: room.id, inviteId: inv.inviteId, accept: false } }));
  await declinedP;

  // 6. Chess Invite + Accept + Authoritative Chess Play (Scholar's Mate) + Exit Game Keeping Room Active
  const chessInviteP = waitForEvent(wsB, 'game:invite_sent');
  wsA.send(JSON.stringify({ action: 'game:invite', data: { roomId: room.id, gameType: 'chess' } }));
  const chessInv = await chessInviteP;
  const startedP_A = waitForEvent(wsA, 'game:started');
  const startedP_B = waitForEvent(wsB, 'game:started');
  wsB.send(JSON.stringify({ action: 'game:invite_respond', data: { roomId: room.id, inviteId: chessInv.inviteId, accept: true } }));
  const [startA, startB] = await Promise.all([startedP_A, startedP_B]);
  assert.equal(startA.activeGame.id, startB.activeGame.id);

  // Out-of-turn move rejected
  const errTurnP = waitForEvent(wsB, 'error');
  wsB.send(JSON.stringify({ action: 'chess:move', data: { roomId: room.id, from: 'e7', to: 'e5' } }));
  const errTurn = await errTurnP;
  assert.equal(errTurn.code, 'NOT_YOUR_TURN');

  // Legal Scholar's Mate moves (White = A, Black = B)
  const playMove = async (sock: WebSocket, from: string, to: string) => {
    const p = waitForEvent(wsB, 'game:state');
    sock.send(JSON.stringify({ action: 'chess:move', data: { roomId: room.id, from, to } }));
    return p;
  };
  await playMove(wsA, 'e2', 'e4');
  await playMove(wsB, 'e7', 'e5');
  await playMove(wsA, 'd1', 'h5');
  await playMove(wsB, 'b8', 'c6');
  await playMove(wsA, 'f1', 'c4');
  await playMove(wsB, 'g8', 'f6');
  const mateState = await playMove(wsA, 'h5', 'f7');
  assert.equal(mateState.state.result.reason, 'checkmate');
  assert.equal(mateState.state.result.winnerId, regA.data.user.id);

  // Verify coins rewarded server-side (+100 for chess win)
  const coinsA = await api('/api/v1/coins', {}, tokenA);
  assert.equal(coinsA.data.balance, 600);

  // Exit Chess ONLY -> Room MUST remain active!
  const exitGameP = waitForEvent(wsB, 'game:ended_to_room');
  wsA.send(JSON.stringify({ action: 'game:exit', data: { roomId: room.id } }));
  const exitedToRoom = await exitGameP;
  assert.equal(exitedToRoom.room.status, 'ready');
  assert.equal(exitedToRoom.room.activeGame, null);

  // 7. Start Truth or Dare in the SAME room
  const todInviteP = waitForEvent(wsB, 'game:invite_sent');
  wsA.send(JSON.stringify({ action: 'game:invite', data: { roomId: room.id, gameType: 'truth_or_dare' } }));
  const todInv = await todInviteP;
  const todStartP = waitForEvent(wsA, 'game:started');
  wsB.send(JSON.stringify({ action: 'game:invite_respond', data: { roomId: room.id, inviteId: todInv.inviteId, accept: true } }));
  await todStartP;

  const spinP = waitForEvent(wsB, 'game:state');
  wsA.send(JSON.stringify({ action: 'tod:spin', data: { roomId: room.id, mode: 'dice_bottle' } }));
  const spun = await spinP;
  assert.ok(spun.state.victimId);
  assert.ok(spun.state.selectorId);
  assert.notEqual(spun.state.victimId, spun.state.selectorId);

  // Victim MUST NOT be allowed to choose Truth or Dare
  const victimWs = spun.state.victimId === regA.data.user.id ? wsA : wsB;
  const oppWs = spun.state.selectorId === regA.data.user.id ? wsA : wsB;
  const victimErrP = waitForEvent(victimWs, 'error');
  victimWs.send(JSON.stringify({ action: 'tod:choose', data: { roomId: room.id, choice: 'truth' } }));
  const victimErr = await victimErrP;
  assert.equal(victimErr.code, 'VICTIM_CANNOT_CHOOSE');

  // Opponent chooses Dare for Victim -> synchronized to both players
  const chosenP_V = waitForEvent(victimWs, 'game:state');
  const chosenP_O = waitForEvent(oppWs, 'game:state');
  oppWs.send(JSON.stringify({ action: 'tod:choose', data: { roomId: room.id, choice: 'dare' } }));
  const [chosenState, chosenStateOpp] = await Promise.all([chosenP_V, chosenP_O]);
  assert.equal(chosenState.state.chosenType, 'dare');
  assert.equal(chosenStateOpp.state.chosenType, 'dare');
  assert.equal(chosenState.state.chosenById, spun.state.selectorId);
  assert.ok(chosenState.state.currentPrompt);

  const chatTodP = waitForEvent(wsB, 'game:state');
  wsA.send(JSON.stringify({ action: 'tod:chat', data: { roomId: room.id, text: 'Ready for round 1!' } }));
  const chattedTod = await chatTodP;
  assert.equal(chattedTod.state.chat[0].text, 'Ready for round 1!');

  // 8. Exit Room -> closes room cleanly for both players
  const closeP = waitForEvent(wsB, 'room:closed');
  wsA.send(JSON.stringify({ action: 'room:exit', data: { roomId: room.id } }));
  await closeP;
  wsA.close();
  wsB.close();

  // 9. Private Messaging + Genuine WebCrypto ECDH P-256 E2EE + Unauthorized Access Check
  const convRes = await api(`/api/comm/conversations/with/${regB.data.user.id}`, { method: 'POST' }, tokenA);
  assert.equal(convRes.status, 200);
  const convId = convRes.data.conversation.id;

  // Player C cannot read A<->B private conversation
  const unauthorizedRead = await api(`/api/comm/conversations/${convId}/messages`, {}, tokenC);
  assert.equal(unauthorizedRead.status, 403);

  // Genuine WebCrypto E2EE keypair exchange & AES-256-GCM encryption
  const pairA = await crypto.webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const pairB = await crypto.webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const aesA = await crypto.webcrypto.subtle.deriveKey(
    { name: 'ECDH', public: pairB.publicKey },
    pairA.privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const aesB = await crypto.webcrypto.subtle.deriveKey(
    { name: 'ECDH', public: pairA.publicKey },
    pairB.privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const iv = crypto.randomBytes(12);
  const cipherBuf = await crypto.webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesA,
    new TextEncoder().encode('Top secret FRENZO match plan'),
  );
  const cipherB64 = Buffer.from(cipherBuf).toString('base64');

  const commA = await connectWs(`${WS_COMM}?token=${encodeURIComponent(tokenA)}`);
  const commB = await connectWs(`${WS_COMM}?token=${encodeURIComponent(tokenB)}`);
  const msgRecvP = waitForEvent(commB, 'comm:message');
  commA.send(
    JSON.stringify({
      action: 'comm:send',
      data: { conversationId: convId, msgType: 'text', body: cipherB64, encrypted: true, iv: iv.toString('base64') },
    }),
  );
  const msgRecv = await msgRecvP;
  assert.equal(msgRecv.encrypted, 1);
  assert.equal(msgRecv.body, cipherB64);

  const decBuf = await crypto.webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(msgRecv.iv, 'base64') },
    aesB,
    Buffer.from(msgRecv.body, 'base64'),
  );
  assert.equal(new TextDecoder().decode(decBuf), 'Top secret FRENZO match plan');
  commA.close();
  commB.close();

  // 10. Media Upload Magic-Byte Validation & Signed Access Control
  const fakeForm = new FormData();
  fakeForm.append('file', new Blob([Buffer.from('MZ_NOT_A_PNG_PAYLOAD')], { type: 'image/png' }), 'evil.png');
  const fakeUpload = await api('/api/v1/media/upload', { method: 'POST', body: fakeForm }, tokenA);
  assert.equal(fakeUpload.status, 422);

  // Valid minimal PNG header
  const realPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const validForm = new FormData();
  validForm.append('file', new Blob([realPng], { type: 'image/png' }), 'avatar.png');
  validForm.append('conversationId', convId);
  const validUpload = await api('/api/v1/media/upload', { method: 'POST', body: validForm }, tokenA);
  assert.equal(validUpload.status, 201);

  const signedRes = await fetch(`${BASE}${validUpload.data.signedUrl}`);
  assert.equal(signedRes.status, 200);
  const unauthMedia = await fetch(`${BASE}/api/v1/media/${validUpload.data.mediaId}`, {
    headers: { Authorization: `Bearer ${tokenC}` },
  });
  assert.equal(unauthMedia.status, 403);

  // 11. Logout & Permanent Account Deletion Verification
  const badDel = await api(
    '/api/v1/account/delete',
    {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: 'WrongPassword',
        confirmUnderstand: true,
        finalConfirmation: 'DELETE FRENZO ACCOUNT',
      }),
    },
    tokenC,
  );
  assert.equal(badDel.status, 403);

  const goodDel = await api(
    '/api/v1/account/delete',
    {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: 'Password123!',
        confirmUnderstand: true,
        finalConfirmation: 'DELETE FRENZO ACCOUNT',
      }),
    },
    tokenC,
  );
  assert.equal(goodDel.status, 200);

  // Revoked token after deletion must fail immediately
  const afterDel = await api('/api/v1/profile/me', {}, tokenC);
  assert.equal(afterDel.status, 401);

  // 12. Gateway & 3-Server Monitoring check
  const mon = await api('/api/v1/admin/monitoring', {}, tokenA);
  assert.equal(mon.status, 200);
  assert.equal(mon.data.servers.length, 3);
});
