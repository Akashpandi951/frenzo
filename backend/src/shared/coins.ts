import crypto from 'node:crypto';
import { getDb } from './db.js';

export function awardVirtualCoins(userId: string, amount: number, reason: string, refId?: string): number {
  const db = getDb();
  const now = Date.now();
  const row = db.prepare(`SELECT coins FROM users WHERE id = ? AND status = 'active'`).get(userId) as
    | { coins: number }
    | undefined;
  if (!row) return 0;

  const nextBalance = Math.max(0, row.coins + Math.trunc(amount));
  db.prepare(`UPDATE users SET coins = ?, updated_at = ? WHERE id = ?`).run(nextBalance, now, userId);
  db.prepare(
    `INSERT INTO coin_transactions (id, user_id, amount, balance_after, reason, ref_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(crypto.randomUUID(), userId, Math.trunc(amount), nextBalance, reason, refId || null, now);
  return nextBalance;
}

export function recordGameOutcome(params: {
  gameType: 'chess' | 'tictactoe' | 'truth_or_dare';
  playerIds: string[];
  winnerId: string | null;
  isDraw: boolean;
  sessionId: string;
}) {
  const db = getDb();
  const now = Date.now();
  for (const uid of params.playerIds) {
    db.prepare(
      `INSERT OR IGNORE INTO game_statistics (user_id, updated_at) VALUES (?, ?)`,
    ).run(uid, now);

    const won = !params.isDraw && params.winnerId === uid;
    const lost = !params.isDraw && params.winnerId !== null && params.winnerId !== uid;
    const draw = params.isDraw;

    db.prepare(
      `UPDATE game_statistics SET
         total_games = total_games + 1,
         wins = wins + ?,
         losses = losses + ?,
         draws = draws + ?,
         chess_played = chess_played + ?,
         chess_wins = chess_wins + ?,
         ttt_played = ttt_played + ?,
         ttt_wins = ttt_wins + ?,
         tod_played = tod_played + ?,
         updated_at = ?
       WHERE user_id = ?`,
    ).run(
      won ? 1 : 0,
      lost ? 1 : 0,
      draw ? 1 : 0,
      params.gameType === 'chess' ? 1 : 0,
      params.gameType === 'chess' && won ? 1 : 0,
      params.gameType === 'tictactoe' ? 1 : 0,
      params.gameType === 'tictactoe' && won ? 1 : 0,
      params.gameType === 'truth_or_dare' ? 1 : 0,
      now,
      uid,
    );

    if (params.gameType === 'truth_or_dare') {
      awardVirtualCoins(uid, 25, 'Completed Truth or Dare match', params.sessionId);
    } else if (won) {
      awardVirtualCoins(uid, params.gameType === 'chess' ? 100 : 50, `Won ${params.gameType} match`, params.sessionId);
    } else if (draw) {
      awardVirtualCoins(uid, 20, `Draw in ${params.gameType} match`, params.sessionId);
    } else {
      awardVirtualCoins(uid, 10, `Participation reward in ${params.gameType}`, params.sessionId);
    }
  }
}
