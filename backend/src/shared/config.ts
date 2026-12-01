import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const WORKSPACE_ROOT = path.resolve(BACKEND_ROOT, '..');

function getSecret(envName: string): string {
  const val = process.env[envName];
  if (val && val.trim().length >= 16) return val.trim();
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Missing required production secret: ${envName}`);
  }
  // Stable deterministic dev key per workspace path so separate Server 1/2/3 processes share verification in local dev
  return crypto.createHash('sha256').update(`frenzo-dev-${envName}-${WORKSPACE_ROOT}`).digest('hex');
}

const DEFAULT_DB_PATH = process.env.VERCEL ? '/tmp/frenzo/frenzo.sqlite' : 'data/frenzo.sqlite';
const DEFAULT_MEDIA_DIR = process.env.VERCEL ? '/tmp/frenzo/uploads' : 'data/uploads';
const DEFAULT_DOWNLOADS_DIR = process.env.VERCEL ? '/tmp/frenzo/downloads' : 'data/downloads';

export const config = {
  env: process.env.NODE_ENV || 'development',
  workspaceRoot: WORKSPACE_ROOT,
  backendRoot: BACKEND_ROOT,
  ports: {
    gateway: Number(process.env.GATEWAY_PORT || 4000),
    server1: Number(process.env.SERVER1_PORT || 4001),
    server2: Number(process.env.SERVER2_PORT || 4002),
    server3: Number(process.env.SERVER3_PORT || 4003),
  },
  upstreams: {
    server1: (process.env.SERVER1_UPSTREAMS || 'http://127.0.0.1:4001').split(',').map((s) => s.trim()).filter(Boolean),
    server2: (process.env.SERVER2_UPSTREAMS || 'http://127.0.0.1:4002').split(',').map((s) => s.trim()).filter(Boolean),
    server3: (process.env.SERVER3_UPSTREAMS || 'http://127.0.0.1:4003').split(',').map((s) => s.trim()).filter(Boolean),
  },
  secrets: {
    jwt: getSecret('JWT_SECRET'),
    mediaHmac: getSecret('MEDIA_HMAC_SECRET'),
    internalService: getSecret('INTERNAL_SERVICE_SECRET'),
  },
  paths: {
    db: path.resolve(BACKEND_ROOT, process.env.FRENZO_DB_PATH || DEFAULT_DB_PATH),
    mediaDir: path.resolve(BACKEND_ROOT, process.env.FRENZO_MEDIA_DIR || DEFAULT_MEDIA_DIR),
    downloadsDir: path.resolve(BACKEND_ROOT, process.env.FRENZO_DOWNLOADS_DIR || DEFAULT_DOWNLOADS_DIR),
    webDistDir: path.resolve(WORKSPACE_ROOT, 'web/dist'),
  },
  allowedOrigins: (
    process.env.ALLOWED_ORIGINS ||
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4000,http://127.0.0.1:4000,capacitor://localhost,http://localhost,https://frenzo.local,https://appassets.androidplatform.net,https://frenzo.app'
  )
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  uploads: {
    maxImageBytes: Number(process.env.MAX_IMAGE_BYTES || 10 * 1024 * 1024),
    maxVideoBytes: Number(process.env.MAX_VIDEO_BYTES || 50 * 1024 * 1024),
    maxVoiceBytes: Number(process.env.MAX_VOICE_BYTES || 10 * 1024 * 1024),
  },
};
