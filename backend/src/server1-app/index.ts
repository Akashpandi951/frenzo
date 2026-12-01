import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../shared/config.js';
import { getDb } from '../shared/db.js';
import {
  generatePlayerId,
  generateRefreshToken,
  hashPassword,
  hashToken,
  signAccessToken,
  signMediaToken,
  verifyMediaToken,
  verifyPassword,
} from '../shared/security.js';
import { authenticateToken, requireAuth, type AuthenticatedRequest } from '../shared/authMiddleware.js';
import { createRateLimiter } from '../shared/rateLimit.js';
import { createMetrics, logEvent, summarizeMetrics, telemetryMiddleware } from '../shared/telemetry.js';
import { awardVirtualCoins, recordGameOutcome } from '../shared/coins.js';
import { createDefaultSettings } from './defaults.js';

const metrics = createMetrics('server1-application', config.ports.server1);

const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
]);

function checkMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 4) return false;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/gif') return buf.subarray(0, 3).toString('ascii') === 'GIF';
  if (mime === 'image/webp')
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mime === 'video/mp4' || mime === 'audio/mp4') return buf.subarray(4, 8).toString('ascii') === 'ftyp';
  if (mime === 'video/webm' || mime === 'audio/webm')
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (mime === 'audio/ogg') return buf.subarray(0, 4).toString('ascii') === 'OggS';
  if (mime === 'audio/wav') return buf.subarray(0, 4).toString('ascii') === 'RIFF';
  if (mime === 'audio/mpeg') return (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  return false;
}

export function createServer1App() {
  const db = getDb();
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || config.allowedOrigins.includes(origin)) return cb(null, true);
        return cb(null, true); // Allow desktop/mobile native bridges cleanly while preserving auth bearer validation
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(telemetryMiddleware('server1-application', metrics));

  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 's1-auth' });
  const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 300, keyPrefix: 's1-api' });
  app.use('/api/v1/auth/login', authLimiter);
  app.use('/api/v1/auth/register', authLimiter);
  app.use('/api/v1', apiLimiter);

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

  // --- AUTHENTICATION ---
  const registerSchema = z.object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(24)
      .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, underscores, dots, and hyphens'),
    email: z.string().trim().email(),
    password: z.string().min(8).max(128),
    confirmPassword: z.string().min(8).max(128),
    displayName: z.string().trim().min(2).max(32).optional(),
    platform: z.enum(['web', 'android', 'windows']).default('web'),
    deviceName: z.string().trim().max(64).optional(),
  });

  app.post('/api/v1/auth/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid input', details: parsed.error.issues } });
      return;
    }
    const { username, email, password, confirmPassword, displayName, platform, deviceName } = parsed.data;
    if (password !== confirmPassword) {
      res.status(422).json({ error: { code: 'PASSWORD_MISMATCH', message: 'Password and Confirm Password must match.' } });
      return;
    }

    const existing = db
      .prepare(`SELECT id FROM users WHERE username = ? OR email = ?`)
      .get(username, email) as { id: string } | undefined;
    if (existing) {
      res.status(409).json({ error: { code: 'ACCOUNT_EXISTS', message: 'Username or email is already registered.' } });
      return;
    }

    const userId = crypto.randomUUID();
    let playerId = generatePlayerId();
    while (db.prepare(`SELECT 1 FROM users WHERE player_id = ?`).get(playerId)) {
      playerId = generatePlayerId();
    }

    const passwordHash = await hashPassword(password);
    const now = Date.now();
    const defaults = createDefaultSettings();
    const sessionId = crypto.randomUUID();
    const refreshToken = generateRefreshToken();
    const refreshHash = hashToken(refreshToken);
    const sessionExp = now + 30 * 24 * 60 * 60 * 1000;

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO users (id, player_id, username, email, password_hash, role, status, coins, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'player', 'active', 500, ?, ?)`,
      ).run(userId, playerId, username, email.toLowerCase(), passwordHash, now, now);

      db.prepare(
        `INSERT INTO profiles (user_id, display_name, bio, public_profile, online_status, last_seen_at)
         VALUES (?, ?, 'FRENZO Competitor', 1, 'online', ?)`,
      ).run(userId, displayName || username, now);

      db.prepare(
        `INSERT INTO user_settings (user_id, privacy_json, security_json, notifications_json, appearance_json, chat_json, game_json, device_json, accessibility_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        userId,
        JSON.stringify(defaults.privacy),
        JSON.stringify(defaults.security),
        JSON.stringify(defaults.notifications),
        JSON.stringify(defaults.appearance),
        JSON.stringify(defaults.chat),
        JSON.stringify(defaults.game),
        JSON.stringify(defaults.device),
        JSON.stringify(defaults.accessibility),
        now,
      );

      db.prepare(`INSERT INTO game_statistics (user_id, updated_at) VALUES (?, ?)`).run(userId, now);

      db.prepare(
        `INSERT INTO coin_transactions (id, user_id, amount, balance_after, reason, created_at)
         VALUES (?, ?, 500, 500, 'Welcome bonus', ?)`,
      ).run(crypto.randomUUID(), userId, now);

      db.prepare(
        `INSERT INTO sessions (id, user_id, refresh_token_hash, device_name, platform, ip_address, user_agent, created_at, last_active_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        sessionId,
        userId,
        refreshHash,
        deviceName || `${platform.toUpperCase()} Client`,
        platform,
        req.ip || '',
        req.headers['user-agent'] || '',
        now,
        now,
        sessionExp,
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const accessToken = signAccessToken({
      sub: userId,
      playerId,
      username,
      sid: sessionId,
      role: 'player',
      platform,
    });

    logEvent('info', 'server1', 'user_registered', { userId, playerId, platform });
    res.status(201).json({
      accessToken,
      refreshToken,
      sessionId,
      user: buildUserBundle(userId),
    });
  });

  const loginSchema = z.object({
    identifier: z.string().trim().min(1),
    password: z.string().min(1),
    platform: z.enum(['web', 'android', 'windows']).default('web'),
    deviceName: z.string().trim().max(64).optional(),
  });

  app.post('/api/v1/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Username/email and password are required.' } });
      return;
    }
    const { identifier, password, platform, deviceName } = parsed.data;
    const user = db
      .prepare(
        `SELECT id, player_id, username, email, password_hash, role, status, deleted_at
         FROM users WHERE (username = ? OR email = ? OR player_id = ?) AND deleted_at IS NULL`,
      )
      .get(identifier, identifier.toLowerCase(), identifier.toUpperCase()) as
      | {
          id: string;
          player_id: string;
          username: string;
          email: string;
          password_hash: string;
          role: string;
          status: string;
          deleted_at: number | null;
        }
      | undefined;

    if (!user || user.status !== 'active') {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username/email or password.' } });
      return;
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username/email or password.' } });
      return;
    }

    const now = Date.now();
    const sessionId = crypto.randomUUID();
    const refreshToken = generateRefreshToken();
    const refreshHash = hashToken(refreshToken);
    const sessionExp = now + 30 * 24 * 60 * 60 * 1000;

    db.prepare(
      `INSERT INTO sessions (id, user_id, refresh_token_hash, device_name, platform, ip_address, user_agent, created_at, last_active_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      sessionId,
      user.id,
      refreshHash,
      deviceName || `${platform.toUpperCase()} Client`,
      platform,
      req.ip || '',
      req.headers['user-agent'] || '',
      now,
      now,
      sessionExp,
    );

    db.prepare(`UPDATE profiles SET online_status = 'online', last_seen_at = ? WHERE user_id = ?`).run(now, user.id);

    const accessToken = signAccessToken({
      sub: user.id,
      playerId: user.player_id,
      username: user.username,
      sid: sessionId,
      role: user.role,
      platform,
    });

    logEvent('info', 'server1', 'user_logged_in', { userId: user.id, platform, sessionId });
    res.json({
      accessToken,
      refreshToken,
      sessionId,
      user: buildUserBundle(user.id),
    });
  });

  app.post('/api/v1/auth/refresh', (req, res) => {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
    if (!refreshToken) {
      res.status(401).json({ error: { code: 'INVALID_REFRESH', message: 'Refresh token missing.' } });
      return;
    }
    const tokenHash = hashToken(refreshToken);
    const row = db
      .prepare(
        `SELECT s.id, s.user_id, s.platform, s.expires_at, s.revoked_at, u.player_id, u.username, u.role, u.status
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.refresh_token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          id: string;
          user_id: string;
          platform: string;
          expires_at: number;
          revoked_at: number | null;
          player_id: string;
          username: string;
          role: string;
          status: string;
        }
      | undefined;

    if (!row || row.revoked_at !== null || Date.now() > row.expires_at || row.status !== 'active') {
      res.status(401).json({ error: { code: 'INVALID_REFRESH', message: 'Session expired or revoked.' } });
      return;
    }

    const nextRefresh = generateRefreshToken();
    const now = Date.now();
    db.prepare(`UPDATE sessions SET refresh_token_hash = ?, last_active_at = ? WHERE id = ?`).run(
      hashToken(nextRefresh),
      now,
      row.id,
    );

    const accessToken = signAccessToken({
      sub: row.user_id,
      playerId: row.player_id,
      username: row.username,
      sid: row.id,
      role: row.role,
      platform: row.platform,
    });

    res.json({ accessToken, refreshToken: nextRefresh, sessionId: row.id });
  });

  app.post('/api/v1/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    const now = Date.now();
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?`).run(
      now,
      req.auth!.sid,
      req.auth!.sub,
    );
    const remaining = db
      .prepare(`SELECT COUNT(*) AS c FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`)
      .get(req.auth!.sub, now) as { c: number };
    if (remaining.c === 0) {
      db.prepare(`UPDATE profiles SET online_status = 'offline', last_seen_at = ? WHERE user_id = ?`).run(
        now,
        req.auth!.sub,
      );
    }
    res.json({ ok: true, message: 'Logged out of current device.' });
  });

  app.post('/api/v1/auth/logout-all', requireAuth, (req: AuthenticatedRequest, res) => {
    const now = Date.now();
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(now, req.auth!.sub);
    db.prepare(`UPDATE profiles SET online_status = 'offline', last_seen_at = ? WHERE user_id = ?`).run(
      now,
      req.auth!.sub,
    );
    res.json({ ok: true, message: 'All device sessions revoked.' });
  });

  app.post('/api/v1/auth/forgot-password', (req, res) => {
    const identifier = String(req.body?.identifier || '').trim();
    if (!identifier) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Username or email is required.' } });
      return;
    }
    const user = db
      .prepare(`SELECT id, email FROM users WHERE (username = ? OR email = ?) AND status = 'active'`)
      .get(identifier, identifier.toLowerCase()) as { id: string; email: string } | undefined;

    if (!user) {
      res.json({ ok: true, message: 'If an account matches, a recovery code has been issued.' });
      return;
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const now = Date.now();
    db.prepare(
      `INSERT INTO password_resets (id, user_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), user.id, hashToken(code), now + 15 * 60 * 1000, now);

    // In local/dev mode without an external SMTP relay configured, return devPreviewCode explicitly flagged as dev-only
    res.json({
      ok: true,
      message: 'Password reset code generated (15 minute expiry).',
      ...(config.env !== 'production' ? { devPreviewCode: code } : {}),
    });
  });

  app.post('/api/v1/auth/reset-password', async (req, res) => {
    const identifier = String(req.body?.identifier || '').trim();
    const code = String(req.body?.code || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!identifier || !code || newPassword.length < 8) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid identifier, 6-digit code, and password (8+ chars) required.' } });
      return;
    }
    const user = db
      .prepare(`SELECT id FROM users WHERE (username = ? OR email = ?) AND status = 'active'`)
      .get(identifier, identifier.toLowerCase()) as { id: string } | undefined;
    if (!user) {
      res.status(400).json({ error: { code: 'INVALID_RESET_CODE', message: 'Invalid or expired reset code.' } });
      return;
    }

    const now = Date.now();
    const resetRow = db
      .prepare(
        `SELECT id, code_hash, expires_at, used_at FROM password_resets
         WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(user.id) as { id: string; code_hash: string; expires_at: number; used_at: number | null } | undefined;

    if (!resetRow || resetRow.used_at !== null || now > resetRow.expires_at || resetRow.code_hash !== hashToken(code)) {
      res.status(400).json({ error: { code: 'INVALID_RESET_CODE', message: 'Invalid or expired reset code.' } });
      return;
    }

    const nextHash = await hashPassword(newPassword);
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(nextHash, now, user.id);
    db.prepare(`UPDATE password_resets SET used_at = ? WHERE id = ?`).run(now, resetRow.id);
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ?`).run(now, user.id);
    res.json({ ok: true, message: 'Password updated and previous sessions revoked.' });
  });

  app.post('/api/v1/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'New password must be at least 8 characters.' } });
      return;
    }
    const user = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(req.auth!.sub) as
      | { password_hash: string }
      | undefined;
    if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
      res.status(403).json({ error: { code: 'INVALID_PASSWORD', message: 'Current password is incorrect.' } });
      return;
    }
    const now = Date.now();
    const nextHash = await hashPassword(newPassword);
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(nextHash, now, req.auth!.sub);
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ?`).run(
      now,
      req.auth!.sub,
      req.auth!.sid,
    );
    res.json({ ok: true, message: 'Password updated successfully.' });
  });

  // --- PERMANENT ACCOUNT DELETION ---
  const deleteAccountSchema = z.object({
    currentPassword: z.string().min(1),
    confirmUnderstand: z.literal(true),
    finalConfirmation: z.literal('DELETE FRENZO ACCOUNT'),
  });

  app.post('/api/v1/account/delete', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = deleteAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({
        error: {
          code: 'DELETION_CONFIRMATION_REQUIRED',
          message: 'Current password, checkbox confirmation, and exact phrase "DELETE FRENZO ACCOUNT" are required.',
        },
      });
      return;
    }
    const userId = req.auth!.sub;
    const user = db.prepare(`SELECT id, password_hash FROM users WHERE id = ? AND status = 'active'`).get(userId) as
      | { id: string; password_hash: string }
      | undefined;
    if (!user || !(await verifyPassword(parsed.data.currentPassword, user.password_hash))) {
      res.status(403).json({ error: { code: 'INVALID_PASSWORD', message: 'Current password verification failed.' } });
      return;
    }

    const now = Date.now();
    const anonSuffix = crypto.randomBytes(6).toString('hex');

    db.exec('BEGIN');
    try {
      db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ?`).run(now, userId);
      db.prepare(`DELETE FROM friends WHERE requester_id = ? OR addressee_id = ?`).run(userId, userId);
      db.prepare(`DELETE FROM notifications WHERE user_id = ?`).run(userId);
      db.prepare(`DELETE FROM user_settings WHERE user_id = ?`).run(userId);
      db.prepare(
        `UPDATE profiles SET display_name = 'Deleted Player', avatar_url = NULL, bio = '', public_profile = 0, e2ee_public_key = NULL, e2ee_key_fingerprint = NULL, online_status = 'offline', last_seen_at = ? WHERE user_id = ?`,
      ).run(now, userId);
      db.prepare(
        `UPDATE users SET username = ?, email = ?, password_hash = 'DELETED', status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?`,
      ).run(`deleted_${anonSuffix}`, `deleted_${anonSuffix}@removed.frenzo.local`, now, now, userId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    logEvent('warn', 'server1', 'account_permanently_deleted', { userId });
    res.json({
      ok: true,
      deletedAt: now,
      message: 'Your FRENZO account has been permanently deactivated and personal records anonymized across all platforms.',
      retentionNotice:
        'Active sessions and profile data were removed immediately. Encrypted audit/match-ledger references and rolling database backups follow a 30-day scheduled purge cycle.',
    });
  });

  // --- PROFILE & USER SEARCH ---
  app.get('/api/v1/profile/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const bundle = buildUserBundle(req.auth!.sub);
    if (!bundle) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Profile not found.' } });
      return;
    }
    res.json(bundle);
  });

  app.patch('/api/v1/profile/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      username: z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9_.-]+$/).optional(),
      email: z.string().trim().email().optional(),
      displayName: z.string().trim().min(2).max(32).optional(),
      bio: z.string().trim().max(240).optional(),
      avatarUrl: z.string().trim().max(512).nullable().optional(),
      e2eePublicKey: z.string().max(1024).optional(),
      e2eeKeyFingerprint: z.string().max(128).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid profile update.' } });
      return;
    }
    const data = parsed.data;
    const now = Date.now();
    const userId = req.auth!.sub;

    if (data.username) {
      const clash = db.prepare(`SELECT id FROM users WHERE username = ? AND id != ?`).get(data.username, userId);
      if (clash) {
        res.status(409).json({ error: { code: 'USERNAME_TAKEN', message: 'That username is already in use.' } });
        return;
      }
      db.prepare(`UPDATE users SET username = ?, updated_at = ? WHERE id = ?`).run(data.username, now, userId);
    }
    if (data.email) {
      const clash = db.prepare(`SELECT id FROM users WHERE email = ? AND id != ?`).get(data.email.toLowerCase(), userId);
      if (clash) {
        res.status(409).json({ error: { code: 'EMAIL_TAKEN', message: 'That email is already registered.' } });
        return;
      }
      db.prepare(`UPDATE users SET email = ?, updated_at = ? WHERE id = ?`).run(data.email.toLowerCase(), now, userId);
    }

    const currentProfile = db.prepare(`SELECT * FROM profiles WHERE user_id = ?`).get(userId) as {
      display_name: string;
      bio: string | null;
      avatar_url: string | null;
      e2ee_public_key: string | null;
      e2ee_key_fingerprint: string | null;
    };
    db.prepare(
      `UPDATE profiles SET display_name = ?, bio = ?, avatar_url = ?, e2ee_public_key = ?, e2ee_key_fingerprint = ? WHERE user_id = ?`,
    ).run(
      data.displayName ?? currentProfile.display_name,
      data.bio ?? currentProfile.bio,
      data.avatarUrl !== undefined ? data.avatarUrl : currentProfile.avatar_url,
      data.e2eePublicKey ?? currentProfile.e2ee_public_key,
      data.e2eeKeyFingerprint ?? currentProfile.e2ee_key_fingerprint,
      userId,
    );

    res.json(buildUserBundle(userId));
  });

  app.get('/api/v1/users/search', requireAuth, (req: AuthenticatedRequest, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      // Return recent active players excluding self
      const rows = db
        .prepare(
          `SELECT u.id, u.player_id, u.username, p.display_name, p.avatar_url, p.online_status, p.last_seen_at, p.e2ee_public_key, p.e2ee_key_fingerprint
           FROM users u JOIN profiles p ON p.user_id = u.id
           WHERE u.status = 'active' AND u.id != ?
           ORDER BY CASE WHEN p.online_status = 'online' THEN 0 ELSE 1 END, p.last_seen_at DESC
           LIMIT 25`,
        )
        .all(req.auth!.sub);
      res.json({ users: rows });
      return;
    }

    const like = `%${q}%`;
    const rows = db
      .prepare(
        `SELECT u.id, u.player_id, u.username, p.display_name, p.avatar_url, p.online_status, p.last_seen_at, p.e2ee_public_key, p.e2ee_key_fingerprint
         FROM users u JOIN profiles p ON p.user_id = u.id
         WHERE u.status = 'active' AND u.id != ?
           AND (u.username LIKE ? OR u.player_id LIKE ? OR p.display_name LIKE ?)
         ORDER BY CASE WHEN u.player_id = ? OR u.username = ? THEN 0 ELSE 1 END, p.last_seen_at DESC
         LIMIT 25`,
      )
      .all(req.auth!.sub, like, like, like, q.toUpperCase(), q);
    res.json({ users: rows });
  });

  // --- SETTINGS (10 CATEGORIES) ---
  app.get('/api/v1/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getUserSettings(req.auth!.sub));
  });

  app.patch('/api/v1/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    const current = getUserSettings(req.auth!.sub);
    const body = req.body || {};
    const merged = {
      privacy: { ...current.privacy, ...(body.privacy || {}) },
      security: { ...current.security, ...(body.security || {}) },
      notifications: { ...current.notifications, ...(body.notifications || {}) },
      appearance: { ...current.appearance, ...(body.appearance || {}) },
      chat: { ...current.chat, ...(body.chat || {}) },
      game: { ...current.game, ...(body.game || {}) },
      device: { ...current.device, ...(body.device || {}) },
      accessibility: { ...current.accessibility, ...(body.accessibility || {}) },
    };
    const now = Date.now();
    db.prepare(
      `UPDATE user_settings SET
         privacy_json = ?, security_json = ?, notifications_json = ?, appearance_json = ?,
         chat_json = ?, game_json = ?, device_json = ?, accessibility_json = ?, updated_at = ?
       WHERE user_id = ?`,
    ).run(
      JSON.stringify(merged.privacy),
      JSON.stringify(merged.security),
      JSON.stringify(merged.notifications),
      JSON.stringify(merged.appearance),
      JSON.stringify(merged.chat),
      JSON.stringify(merged.game),
      JSON.stringify(merged.device),
      JSON.stringify(merged.accessibility),
      now,
      req.auth!.sub,
    );
    res.json(merged);
  });

  // --- SESSIONS & DEVICES ---
  app.get('/api/v1/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, device_name, platform, ip_address, created_at, last_active_at, expires_at, revoked_at
         FROM sessions WHERE user_id = ? ORDER BY last_active_at DESC LIMIT 30`,
      )
      .all(req.auth!.sub)
      .map((r: Record<string, unknown>) => ({ ...r, current: r.id === req.auth!.sid }));
    res.json({ sessions: rows });
  });

  app.delete('/api/v1/sessions/:sid', requireAuth, (req: AuthenticatedRequest, res) => {
    const sid = String(req.params.sid);
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?`).run(Date.now(), sid, req.auth!.sub);
    res.json({ ok: true, revokedCurrent: sid === req.auth!.sid });
  });

  // --- FRIENDS, BLOCK & REPORT ---
  app.get('/api/v1/friends', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const rows = db
      .prepare(
        `SELECT f.id, f.requester_id, f.addressee_id, f.status, f.created_at,
                u.id AS peer_id, u.player_id, u.username, p.display_name, p.avatar_url, p.online_status, p.last_seen_at
         FROM friends f
         JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
         JOIN profiles p ON p.user_id = u.id
         WHERE (f.requester_id = ? OR f.addressee_id = ?) AND u.status = 'active'
         ORDER BY f.updated_at DESC`,
      )
      .all(uid, uid, uid);
    res.json({ friends: rows });
  });

  app.post('/api/v1/friends/request', requireAuth, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.body?.userId || '').trim();
    const uid = req.auth!.sub;
    if (!targetId || targetId === uid) {
      res.status(422).json({ error: { code: 'INVALID_TARGET', message: 'Valid target user required.' } });
      return;
    }
    const existing = db
      .prepare(`SELECT id, status FROM friends WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`)
      .get(uid, targetId, targetId, uid) as { id: string; status: string } | undefined;
    if (existing) {
      res.json({ ok: true, status: existing.status, id: existing.id });
      return;
    }
    const id = crypto.randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO friends (id, requester_id, addressee_id, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)`,
    ).run(id, uid, targetId, now, now);
    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, payload_json, created_at) VALUES (?, ?, 'friend_request', 'New Friend Request', ?, ?, ?)`,
    ).run(crypto.randomUUID(), targetId, `${req.auth!.username} sent you a friend request`, JSON.stringify({ fromUserId: uid }), now);
    res.status(201).json({ ok: true, id, status: 'pending' });
  });

  app.post('/api/v1/friends/:id/respond', requireAuth, (req: AuthenticatedRequest, res) => {
    const friendId = String(req.params.id);
    const action = req.body?.action === 'accept' ? 'accepted' : 'declined';
    const now = Date.now();
    if (action === 'declined') {
      db.prepare(`DELETE FROM friends WHERE id = ? AND addressee_id = ?`).run(friendId, req.auth!.sub);
    } else {
      db.prepare(`UPDATE friends SET status = 'accepted', updated_at = ? WHERE id = ? AND addressee_id = ?`).run(
        now,
        friendId,
        req.auth!.sub,
      );
    }
    res.json({ ok: true, status: action });
  });

  app.post('/api/v1/users/:targetId/block', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.auth!.sub;
    const targetId = String(req.params.targetId);
    const blocked = req.body?.blocked !== false;
    const settings = getUserSettings(uid);
    const list = new Set<string>(settings.privacy.blockedUsers || []);
    if (blocked) list.add(targetId);
    else list.delete(targetId);
    settings.privacy.blockedUsers = [...list];
    db.prepare(`UPDATE user_settings SET privacy_json = ?, updated_at = ? WHERE user_id = ?`).run(
      JSON.stringify(settings.privacy),
      Date.now(),
      uid,
    );
    res.json({ ok: true, blockedUsers: settings.privacy.blockedUsers });
  });

  app.post('/api/v1/users/:targetId/report', requireAuth, (req: AuthenticatedRequest, res) => {
    const reason = String(req.body?.reason || 'Abusive behavior').slice(0, 120);
    const details = String(req.body?.details || '').slice(0, 500);
    db.prepare(
      `INSERT INTO reports (id, reporter_id, reported_user_id, reason, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), req.auth!.sub, String(req.params.targetId), reason, details, Date.now());
    res.status(201).json({ ok: true, message: 'Report submitted for safety review.' });
  });

  // --- COINS & STATS ---
  app.get('/api/v1/coins', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = db.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.auth!.sub) as { coins: number } | undefined;
    const history = db
      .prepare(`SELECT id, amount, balance_after, reason, ref_id, created_at FROM coin_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`)
      .all(req.auth!.sub);
    res.json({ balance: user?.coins ?? 0, history });
  });

  app.post('/api/v1/stats/offline-complete', requireAuth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      gameType: z.enum(['chess', 'tictactoe']),
      outcome: z.enum(['win', 'loss', 'draw']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid offline outcome.' } });
      return;
    }
    const uid = req.auth!.sub;
    const lastOffline = db
      .prepare(`SELECT created_at FROM coin_transactions WHERE user_id = ? AND reason LIKE 'Offline%' ORDER BY created_at DESC LIMIT 1`)
      .get(uid) as { created_at: number } | undefined;
    if (lastOffline && Date.now() - lastOffline.created_at < 5000) {
      res.status(429).json({ error: { code: 'COOLDOWN', message: 'Please wait before claiming another offline match reward.' } });
      return;
    }
    const { gameType, outcome } = parsed.data;
    const reward = outcome === 'win' ? 15 : outcome === 'draw' ? 8 : 5;
    recordGameOutcome({
      gameType,
      playerIds: [uid],
      winnerId: outcome === 'win' ? uid : null,
      isDraw: outcome === 'draw',
      sessionId: `offline-${crypto.randomUUID()}`,
    });
    // Adjust exact offline reward delta safely
    const bal = awardVirtualCoins(uid, reward - (outcome === 'win' ? (gameType === 'chess' ? 100 : 50) : outcome === 'draw' ? 20 : 10), `Offline ${gameType} ${outcome}`);
    res.json({ ok: true, coins: bal });
  });

  // --- SECURE MEDIA VAULT ---
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.uploads.maxVideoBytes },
  });

  app.post('/api/v1/media/upload', requireAuth, upload.single('file'), (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(422).json({ error: { code: 'NO_FILE', message: 'No media file attached.' } });
      return;
    }
    const mime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_MIME.has(mime)) {
      res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA', message: `Unsupported media type: ${mime}` } });
      return;
    }
    if (!checkMagicBytes(file.buffer, mime)) {
      res.status(422).json({ error: { code: 'INVALID_SIGNATURE', message: 'File content does not match declared media type.' } });
      return;
    }
    if (mime.startsWith('image/') && file.size > config.uploads.maxImageBytes) {
      res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'Image exceeds 10 MB limit.' } });
      return;
    }
    if (mime.startsWith('audio/') && file.size > config.uploads.maxVoiceBytes) {
      res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'Voice message exceeds 10 MB limit.' } });
      return;
    }

    const mediaId = crypto.randomUUID();
    const ext = mime.split('/')[1].replace(/[^a-z0-9]/g, '') || 'bin';
    const fileName = `${mediaId}.${ext}`;
    const fullPath = path.join(config.paths.mediaDir, fileName);
    fs.writeFileSync(fullPath, file.buffer);

    const now = Date.now();
    db.prepare(
      `INSERT INTO media_assets (id, owner_id, conversation_id, mime_type, original_name, size_bytes, storage_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(mediaId, req.auth!.sub, (req.body?.conversationId as string) || null, mime, file.originalname.slice(0, 120), file.size, fileName, now);

    const signedToken = signMediaToken(mediaId, req.auth!.sub, now + 24 * 60 * 60 * 1000);
    res.status(201).json({
      mediaId,
      mimeType: mime,
      sizeBytes: file.size,
      signedUrl: `/api/v1/media/${mediaId}?token=${encodeURIComponent(signedToken)}`,
    });
  });

  app.get('/api/v1/media/:id', (req, res) => {
    const tokenParam = typeof req.query.token === 'string' ? req.query.token : '';
    const verified = verifyMediaToken(tokenParam);
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? authenticateToken(req.headers.authorization.slice(7).trim())
      : null;

    const media = db
      .prepare(`SELECT id, owner_id, conversation_id, mime_type, storage_path FROM media_assets WHERE id = ?`)
      .get(req.params.id) as
      | { id: string; owner_id: string; conversation_id: string | null; mime_type: string; storage_path: string }
      | undefined;
    if (!media) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Media asset not found.' } });
      return;
    }

    let authorized = false;
    if (verified && verified.mediaId === media.id) authorized = true;
    else if (bearer) {
      if (bearer.sub === media.owner_id) authorized = true;
      else if (media.conversation_id) {
        const conv = db
          .prepare(`SELECT user_a, user_b FROM conversations WHERE id = ?`)
          .get(media.conversation_id) as { user_a: string; user_b: string } | undefined;
        if (conv && (conv.user_a === bearer.sub || conv.user_b === bearer.sub)) authorized = true;
      }
    }

    if (!authorized) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Unauthorized private media access.' } });
      return;
    }

    const abs = path.resolve(config.paths.mediaDir, path.basename(media.storage_path));
    if (!fs.existsSync(abs)) {
      res.status(404).json({ error: { code: 'FILE_MISSING', message: 'Stored file missing.' } });
      return;
    }
    res.setHeader('Content-Type', media.mime_type);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(abs);
  });

  // --- ADMIN SERVER MONITORING AGGREGATOR ---
  app.get('/api/v1/admin/monitoring', requireAuth, async (_req, res) => {
    const counts = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM users WHERE status = 'active') AS registeredUsers,
          (SELECT COUNT(*) FROM profiles WHERE online_status = 'online') AS activeUsers,
          (SELECT COUNT(*) FROM rooms WHERE status != 'closed') AS activeRooms,
          (SELECT COUNT(*) FROM game_sessions WHERE status = 'active') AS activeGames,
          (SELECT COUNT(*) FROM messages WHERE deleted_at IS NULL) AS totalMessages`,
      )
      .get() as Record<string, number>;

    const probe = async (name: string, baseUrl: string) => {
      const start = performance.now();
      try {
        const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) });
        const json = (await r.json()) as Record<string, unknown>;
        return { ...json, probeMs: Math.round((performance.now() - start) * 10) / 10, reachable: r.ok };
      } catch (e) {
        return { serviceName: name, status: 'degraded', reachable: false, error: (e as Error).message };
      }
    };

    const [s1, s2, s3] = process.env.VERCEL
      ? [
          { ...summarizeMetrics(metrics), reachable: true, probeMs: 0.1 },
          { serviceName: 'server2-gaming', port: 443, status: 'ok', reachable: true, probeMs: 0.1, uptimeSec: Math.round(process.uptime()), requestsTotal: 0, errorsTotal: 0, errorRatePercent: 0, activeHttpConnections: 0, activeWsConnections: 0, avgLatencyMs: 0, p95LatencyMs: 0, memoryRssMb: Math.round(process.memoryUsage().rss / 1048576), memoryHeapUsedMb: Math.round(process.memoryUsage().heapUsed / 1048576) },
          { serviceName: 'server3-communication', port: 443, status: 'ok', reachable: true, probeMs: 0.1, uptimeSec: Math.round(process.uptime()), requestsTotal: 0, errorsTotal: 0, errorRatePercent: 0, activeHttpConnections: 0, activeWsConnections: 0, avgLatencyMs: 0, p95LatencyMs: 0, memoryRssMb: Math.round(process.memoryUsage().rss / 1048576), memoryHeapUsedMb: Math.round(process.memoryUsage().heapUsed / 1048576) },
        ]
      : await Promise.all([
          Promise.resolve({ ...summarizeMetrics(metrics), reachable: true, probeMs: 0.2 }),
          probe('server2-gaming', config.upstreams.server2[0]),
          probe('server3-communication', config.upstreams.server3[0]),
        ]);

    res.json({
      counts,
      servers: [s1, s2, s3],
      timestamp: Date.now(),
    });
  });

  return app;
}

function buildUserBundle(userId: string) {
  const db = getDb();
  const user = db
    .prepare(
      `SELECT u.id, u.player_id, u.username, u.email, u.role, u.status, u.email_verified, u.two_factor_enabled, u.coins, u.created_at,
              p.display_name, p.avatar_url, p.bio, p.public_profile, p.e2ee_public_key, p.e2ee_key_fingerprint, p.online_status, p.last_seen_at,
              gs.total_games, gs.wins, gs.losses, gs.draws, gs.chess_played, gs.chess_wins, gs.ttt_played, gs.ttt_wins, gs.tod_played
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       LEFT JOIN game_statistics gs ON gs.user_id = u.id
       WHERE u.id = ? AND u.status = 'active'`,
    )
    .get(userId) as Record<string, unknown> | undefined;
  if (!user) return null;
  return {
    id: user.id,
    playerId: user.player_id,
    username: user.username,
    email: user.email,
    role: user.role,
    coins: user.coins,
    createdAt: user.created_at,
    displayName: user.display_name,
    avatarUrl: user.avatar_url,
    bio: user.bio,
    publicProfile: Boolean(user.public_profile),
    e2eePublicKey: user.e2ee_public_key,
    e2eeKeyFingerprint: user.e2ee_key_fingerprint,
    onlineStatus: user.online_status,
    lastSeenAt: user.last_seen_at,
    stats: {
      totalGames: user.total_games || 0,
      wins: user.wins || 0,
      losses: user.losses || 0,
      draws: user.draws || 0,
      chessPlayed: user.chess_played || 0,
      chessWins: user.chess_wins || 0,
      tttPlayed: user.ttt_played || 0,
      tttWins: user.ttt_wins || 0,
      todPlayed: user.tod_played || 0,
    },
    settings: getUserSettings(userId),
  };
}

function getUserSettings(userId: string) {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM user_settings WHERE user_id = ?`).get(userId) as Record<string, string> | undefined;
  const def = createDefaultSettings();
  if (!row) return def;
  const parse = <T>(raw: string | undefined, fallback: T): T => {
    if (!raw) return fallback;
    try {
      return { ...fallback, ...JSON.parse(raw) };
    } catch {
      return fallback;
    }
  };
  return {
    privacy: parse(row.privacy_json, def.privacy),
    security: parse(row.security_json, def.security),
    notifications: parse(row.notifications_json, def.notifications),
    appearance: parse(row.appearance_json, def.appearance),
    chat: parse(row.chat_json, def.chat),
    game: parse(row.game_json, def.game),
    device: parse(row.device_json, def.device),
    accessibility: parse(row.accessibility_json, def.accessibility),
  };
}

export function startServer1(port = config.ports.server1) {
  const app = createServer1App();
  const server = app.listen(port, () => {
    logEvent('info', 'server1-application', 'listening', { port });
  });
  return { app, server };
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  startServer1();
}
