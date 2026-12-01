import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

export interface AccessTokenPayload {
  sub: string;
  playerId: string;
  username: string;
  sid: string;
  role: string;
  platform: string;
  jti: string;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  const expected = Buffer.from(expectedHex, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expected.length, { N, r, p }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signAccessToken(payload: Omit<AccessTokenPayload, 'jti'>): string {
  const fullPayload: AccessTokenPayload = {
    ...payload,
    jti: crypto.randomUUID(),
  };
  return jwt.sign(fullPayload, config.secrets.jwt, {
    expiresIn: '2h',
    issuer: 'frenzo-auth',
    audience: 'frenzo-ecosystem',
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, config.secrets.jwt, {
      issuer: 'frenzo-auth',
      audience: 'frenzo-ecosystem',
    });
    if (typeof decoded === 'string') return null;
    return decoded as unknown as AccessTokenPayload;
  } catch {
    return null;
  }
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generatePlayerId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return `FRZ-${code}`;
}

export function generateRoomCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function signMediaToken(mediaId: string, userId: string, expiresAtMs: number): string {
  const data = `${mediaId}.${userId}.${expiresAtMs}`;
  const sig = crypto.createHmac('sha256', config.secrets.mediaHmac).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyMediaToken(token: string): { mediaId: string; userId: string; expiresAtMs: number } | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [mediaId, userId, expStr, sig] = parts;
  const expiresAtMs = Number(expStr);
  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) return null;
  const expected = crypto
    .createHmac('sha256', config.secrets.mediaHmac)
    .update(`${mediaId}.${userId}.${expStr}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { mediaId, userId, expiresAtMs };
}
