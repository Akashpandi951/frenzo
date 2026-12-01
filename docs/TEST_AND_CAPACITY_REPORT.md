# FRENZO — Verification, Security & Capacity Report

## 1. Verified Build Deliverables
- **Website Production Bundle (`web/dist/`):** Built cleanly via `tsc -b && vite build` (`2.34s`).
- **Android APK (`backend/data/downloads/frenzo-android.apk` & `android/app/build/outputs/apk/debug/app-debug.apk`):** Compiled via Gradle `8.10.2` + Android SDK 35 (`3,368,362` bytes / `3.21 MB`).
- **Windows Desktop EXE (`backend/data/downloads/frenzo-windows.exe` & `windows-desktop/publish/frenzo-windows.exe`):** Published via `.NET 10.0.301` (`win-x64` single-file WinForms + WebView2, `1,105,267` bytes / `1.05 MB`).
- **Backend Typecheck (`backend/`):** `tsc --noEmit` exited with code `0`.

---

## 2. Automated Integration, Multiplayer & Security Tests (`backend/tests/ecosystem.test.ts`)
Executed via `npm test` (`tsx --test tests/*.test.ts`) against live Gateway (`:4100`), Server 1 (`:4101`), Server 2 (`:4102`), and Server 3 (`:4103`): **1/1 suite passed (`841.5ms`, 0 failures)**:
1. Cross-platform registration (`android`, `web`, `windows`) with `FRZ-XXXXXXXX` Player IDs and server-side 500 welcome coins.
2. Same-account cross-platform login & multi-device session tracking.
3. Room creation (owner/admin assignment), invalid Room ID rejection (`404`), 2-player join, and 3rd unauthorized player rejection (`403 ROOM_FULL`).
4. Invitation decline workflow returning players cleanly to room game selection.
5. Authoritative Chess gameplay (out-of-turn move rejection `NOT_YOUR_TURN`, Scholar's Mate checkmate detection, server-side +100 coin award).
6. Exit Game (`game:exit`) preserving active room state (`status = 'ready'`, `activeGame = null`) so players can launch Truth or Dare in the same room.
7. Truth or Dare bottle spin RNG and room-scoped private in-game chat synchronization.
8. Exit Room (`room:exit`) closing the room cleanly for both participants (`room:closed`).
9. Private messaging authorization (`403` for unrelated 3rd party) and genuine WebCrypto **ECDH P-256 + AES-256-GCM** E2EE verification.
10. Media upload magic-byte verification (rejects spoofed PNG payload with `422`) and HMAC-signed download authorization (`200` with valid token, `403` for unauthorized user).
11. 5-step Permanent Account Deletion (rejects wrong password with `403`; revokes sessions and returns `401` on subsequent token use).
12. Aggregated 3-server monitoring endpoint verification.

---

## 3. Headless Chrome Browser E2E Verification (`scripts/browser_e2e.mjs`)
Executed against live Gateway (`:4300`) serving `web/dist/`:
- `glassEngine`: `"webgl2-optical"` (real GPU optical refraction, RGB dispersion, SDF edge geometry)
- `aiPalette`: `"luxury-obsidian-dark"` (OKLCH metallic gold + electric blue + violet palette)
- `hasChessCardBeforeTwoPlayers`: `0` (verified games remain hidden until 2 players join)
- `mobileOverflow`: `false` at `390×844`
- `consoleErrors`: `[]`
- `pageErrors`: `[]`

---

## 4. Progressive Load & DDoS Rate-Limit Benchmark (`backend/tests/load-test.ts`)
Measured locally on this workstation against the single-node 4-process cluster (Gateway `:4200` -> Server 1/2/3):

| Test Scenario | Concurrency | Total Requests | Server Errors (5xx) | Rate-Limited (429) | Throughput (RPS) | p50 Latency | p95 Latency | p99 Latency |
|---|---|---|---|---|---|---|---|---|
| Single-IP DDoS Guard (`/api/gateway/status`) | 100 | 1,000 | 0 | 400 (expected >600/min cap) | 1,329.7 | 79.60 ms | 143.80 ms | 178.52 ms |
| Multi-Client Stage 1 (`/health`) | 50 | 1,000 | 0 | 0 | 1,542.9 | 30.47 ms | 41.88 ms | 44.62 ms |
| Multi-Client Stage 2 (`/api/gateway/status`) | 150 | 3,000 | 0 | 0 | 1,802.3 | 73.93 ms | 125.47 ms | 130.04 ms |
| Multi-Client Stage 3 (`/api/v1/downloads/manifest`) | 250 | 5,000 | 0 | 0 | 2,263.7 | 105.75 ms | 153.32 ms | 173.56 ms |

### Honest Capacity Boundary & Horizontal Scaling Notes
- **Measured Single-Host Capacity:** Verified up to **250 concurrent HTTP workers / 2,263.7 RPS** with **0 server errors** and `173.56 ms` p99 latency on a single Windows workstation.
- **Scaling Beyond Single Node (10,000 to 100M+ Users):** Single-node SQLite WAL and in-memory WebSocket maps cannot serve millions of concurrent users on one machine. `infra/nginx/nginx.conf` and `infra/docker-compose.yml` provide horizontal multi-replica topology with `least_conn` / `ip_hash` WebSocket routing and Redis pub/sub coordination; scaling to multi-million concurrency requires migrating the persistence adapter to sharded PostgreSQL + managed Redis Cluster across multiple cloud availability zones and load-testing that deployed cluster directly.
