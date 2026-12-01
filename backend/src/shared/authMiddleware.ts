import type { Request, Response, NextFunction } from 'express';
import { getDb } from './db.js';
import { verifyAccessToken, type AccessTokenPayload } from './security.js';

export interface AuthenticatedRequest extends Request {
  auth?: AccessTokenPayload;
}

export function authenticateToken(token: string | undefined): AccessTokenPayload | null {
  if (!token) return null;
  const payload = verifyAccessToken(token);
  if (!payload) return null;

  const db = getDb();
  const session = db
    .prepare(
      `SELECT s.id, s.revoked_at, s.expires_at, u.status, u.deleted_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.user_id = ?`,
    )
    .get(payload.sid, payload.sub) as
    | { id: string; revoked_at: number | null; expires_at: number; status: string; deleted_at: number | null }
    | undefined;

  if (!session) return null;
  if (session.revoked_at !== null) return null;
  if (Date.now() > session.expires_at) return null;
  if (session.status !== 'active' || session.deleted_at !== null) return null;

  return payload;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
  const payload = authenticateToken(token);
  if (!payload) {
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required or session has been revoked.',
      },
    });
    return;
  }
  req.auth = payload;
  next();
}
