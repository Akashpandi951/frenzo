# FRENZO — Security & Privacy Architecture

## 1. Authentication & Session Security
- **Password Hashing:** `crypto.scrypt` (`N=16384, r=8, p=1`, 64-byte key, per-user 16-byte random salt) compared with `crypto.timingSafeEqual`. Plaintext passwords are never stored or logged.
- **Session Tokens:** Short-lived JWT access tokens (`2h` expiry, HS256, `jti` + `sid` claims) paired with 48-byte cryptographic refresh tokens stored SHA-256 hashed in `sessions`.
- **Revocation & Device Management:** Every HTTP request and WebSocket upgrade validates both JWT signature and live `sessions` DB state (`revoked_at IS NULL AND expires_at > now`). Logging out of a single device or "Logout All Devices" immediately invalidates access & refresh tokens.
- **Permanent Account Deletion:** Requires current password verification (`verifyPassword`), explicit acknowledgement checkbox, and exact phrase `"DELETE FRENZO ACCOUNT"`. Revokes all sessions, removes friends/settings/notifications, and anonymizes `users` and `profiles` (`deleted_<hex>`). Rolling backups/match-ledger references follow a 30-day scheduled purge cycle (documented honestly in the completion response).

## 2. Game & Coin Integrity
- **Server-Authoritative State:** All Chess moves (`chess.js`), Tic-Tac-Toe moves, Truth or Dare turns/RNG, and virtual coin rewards are validated and persisted exclusively on Server 2 & Server 1.
- **Room Access Control:** Private 2-player rooms enforce `max_players = 2`, reject unauthorized 3rd-party joins (`403 ROOM_FULL`), and restrict game invitations and ownership transfers to the `owner_id`.

## 3. Private Messaging & End-to-End Encryption (E2EE)
- **Web Crypto E2EE:** Devices generate an **ECDH P-256** keypair (`crypto.subtle`). Private JWK stays on-device; SPKI public key and SHA-256 safety fingerprint are published to `profiles`. Messages encrypted between E2EE-enabled peers use **AES-256-GCM** with a fresh 96-bit random IV per message. Server 3 relays and stores ciphertext + IV without access to private keys.
- **Authorization:** Every conversation query (`/api/comm/conversations/:convId/messages`) and WebSocket send/edit/delete/read/typing action verifies the caller is `user_a` or `user_b`.
- **Private Media Vault:** Uploads validate both MIME allowlist and file magic bytes (`PNG`, `JPEG`, `WebP`, `GIF`, `MP4`, `WebM`, `OGG`, `WAV`, `MP3`) and enforce size caps (`10 MB` images/voice, `50 MB` videos). Media is never exposed via unauthenticated static paths; downloads require HMAC-SHA256 signed URLs (`verifyMediaToken`) or participant Bearer authorization.

## 4. Abuse & Edge Defenses
- Express `helmet()` security headers, sliding-window HTTP rate limiting (auth endpoints capped at 30 req/min/IP, gateway DDoS guard at 600 req/min/IP), WebSocket per-user event rate limiting, and `CircuitBreaker` isolation in the API Gateway.
