# FRENZO — Enterprise Cross-Platform Architecture

## 1. Platform & Connectivity Overview

FRENZO unifies **Website (Responsive SPA/PWA)**, **Android Application (Native APK)**, and **Windows Desktop Application (Native EXE)** over a single authoritative **Three-Server Enterprise Backend** behind an **Intelligent Load Balancer & API Gateway**.

```mermaid
flowchart TB
    subgraph Clients["Unified Cross-Platform Clients"]
        WEB["Responsive Website\n(React + Vite + WebGL2 Liquid Glass)"]
        AND["Android APK\n(Native WebView + Camera/Mic/File/Notify)"]
        WIN["Windows Desktop EXE\n(.NET 10 WebView2 + Tray/Toast)"]
    end

    subgraph Edge["Edge / Load Balancer & API Gateway (:4000)"]
        GW["API Gateway & Least-Connections LB\nRate Limiter • Circuit Breaker • Health Checks\nWS Upgrade Proxy • Verified APK/EXE Downloads"]
    end

    subgraph Services["Independent Scalable Server Tier"]
        S1["SERVER 1: Application & Auth (:4001)\nAuth/JWT/Sessions • Profiles • 10-Cat Settings\nAccount Deletion • Virtual Coins • AI Colour API • Media"]
        S2["SERVER 2: Authoritative Gaming (:4002)\nRooms (2-Player) • Invitations & Timeouts\nChess Engine • Tic-Tac-Toe • Truth or Dare\nReconnect & State Recovery"]
        S3["SERVER 3: Communication & RTC (:4003)\nWhatsApp-style Chat • Presence • Typing/Receipts\nE2EE Key Directory • WebRTC SDP/ICE Signaling\nNotifications"]
    end

    subgraph Data["Shared Persistence & Event Bus"]
        DB[("SQLite WAL / PostgreSQL-ready Schema\n15 Indexed Tables + Connection Pool")]
        BUS["Distributed Cache & Pub/Sub Bus\n(In-Process + Redis-compatible Adapter)"]
        MEDIA[("Signed Private Media Vault\nImages • Videos • Voice Notes")]
    end

    WEB & AND & WIN -->|HTTPS / WSS| GW
    GW -->|/api/v1/*| S1
    GW -->|/api/game/* & /ws/game| S2
    GW -->|/api/comm/* & /ws/comm| S3
    S1 & S2 & S3 --> DB
    S1 & S2 & S3 --> BUS
    S1 & S3 --> MEDIA
```

---

## 2. Three-Server Separation & Fault Tolerance

| Logical Server | Default Port | Core Responsibilities | Independent Scaling & Isolation |
|---|---|---|---|
| **API Gateway / LB** | `4000` | Least-connections instance routing, active health checks, circuit breakers, IP/token rate limiting, WebSocket upgrade proxy, static web & verified binary downloads (`/downloads/*`) | Horizontal stateless edge; Nginx/Docker/K8s configs provided in `infra/` |
| **Server 1 — Application** | `4001` | Scrypt registration/login, unique `FRZ-XXXXXX` Player IDs, JWT + rotating refresh tokens, device sessions, 10-category settings, 5-step permanent account deletion, virtual coins ledger, AI OKLCH palette endpoint, signed media upload/download, admin metrics | Can scale CPU independently for scrypt hashing & media validation |
| **Server 2 — Gaming** | `4002` | Authoritative room lifecycle (separate from game sessions), 2-player capacity enforcement, room owner/admin controls & ownership transfer, game invitations with timeout, full Chess rules engine, Tic-Tac-Toe engine, Truth or Dare engine (bottle spin, dice, safe prompts, in-game chat), Exit Game vs Exit Room semantics, reconnect snapshots | Stateful room/game event loop with sequence numbers & DB checkpoints |
| **Server 3 — Communication** | `4003` | WhatsApp-inspired 1:1 messaging, user search (username / Player ID / display name), online/last-seen presence, typing indicators, sent/delivered/read receipts, reply/edit/delete/pin/archive/block/report, ECDH P-256 public key directory for genuine E2EE, WebRTC SDP/ICE audio & video call signaling, call logs & notifications | High-concurrency WebSocket fan-out decoupled from game loop & auth |

---

## 3. Core Database Schema (15 Indexed Entities)

1. `users` — `id`, `player_id` (`FRZ-...`), `username` (unique, case-insensitive index), `email` (unique), `password_hash` (`scrypt`), `role`, `status`, `created_at`, `deleted_at`
2. `profiles` — `user_id`, `display_name`, `avatar_url`, `bio`, `public_profile`, `e2ee_public_key`
3. `sessions` — `id`, `user_id`, `refresh_token_hash`, `device_name`, `platform` (`web`/`android`/`windows`), `ip_address`, `user_agent`, `last_active_at`, `expires_at`, `revoked_at`
4. `user_settings` — `user_id`, JSON columns for Account, Privacy, Security, Notifications, Appearance (AI OKLCH theme), Chat, Game, Device/Storage, Language/Accessibility
5. `friends` — `id`, `requester_id`, `addressee_id`, `status` (`pending`/`accepted`/`blocked`), `created_at`
6. `rooms` — `id`, `room_code` (6-char unique), `owner_id`, `status` (`waiting`/`ready`/`in_game`/`closed`), `max_players` (`2`), `settings_json`, `created_at`, `closed_at`
7. `room_members` — `room_id`, `user_id`, `role` (`owner`/`member`), `connected`, `last_seen_at`, `joined_at`
8. `game_invitations` — `id`, `room_id`, `sender_id`, `receiver_id`, `game_type`, `status` (`pending`/`accepted`/`declined`/`expired`), `expires_at`, `created_at`
9. `game_sessions` — `id`, `room_id`, `game_type` (`chess`/`tictactoe`/`truth_or_dare`), `status` (`active`/`ended`/`abandoned`), `winner_id`, `result_reason`, `seq`, `state_json`, `started_at`, `ended_at`
10. `game_moves` — `id`, `session_id`, `seq`, `player_id`, `move_json`, `created_at`
11. `conversations` — `id`, `user_a`, `user_b`, `pinned_by_a`, `pinned_by_b`, `archived_by_a`, `archived_by_b`, `last_message_at`
12. `messages` — `id`, `conversation_id`, `sender_id`, `recipient_id`, `msg_type` (`text`/`image`/`video`/`voice`/`call_log`/`e2ee`), `ciphertext_or_body`, `iv`, `media_id`, `reply_to_id`, `edited_at`, `deleted_at`, `delivered_at`, `read_at`, `created_at`
13. `media_assets` — `id`, `owner_id`, `mime_type`, `size_bytes`, `storage_path`, `signed_token`, `expires_at`, `created_at`
14. `notifications` — `id`, `user_id`, `type`, `title`, `body`, `payload_json`, `read_at`, `created_at`
15. `coin_transactions` & `game_statistics` — Server-validated virtual points ledger (no real-money gambling) + per-user wins/losses/draws/ELO/matches played.

---

## 4. Genuine Security & Cryptography Guarantees

- **Passwords:** Node `crypto.scrypt` with per-user 16-byte random salt (`N=16384, r=8, p=1`), timing-safe comparison (`crypto.timingSafeEqual`).
- **Sessions:** Short-lived JWT access tokens + rotating refresh tokens stored hashed in `sessions`, enabling individual device logout & "Logout All Devices".
- **Permanent Account Deletion:** 5-step workflow requiring current password re-verification, explicit consent acknowledgement, token/session revocation, PII anonymization, and honest disclosure of backup/legal retention policy.
- **Private Messaging E2EE:** Optional/toggleable genuine client-side End-to-End Encryption using Web Crypto **ECDH P-256** key agreement + **AES-256-GCM** authenticated encryption (`iv` + ciphertext stored on server; server cannot decrypt E2EE payloads). Plaintext fallback is clearly labeled as Transport-Encrypted (TLS/HTTPS) when a peer has no E2EE key published.
- **Media Access Control:** Media files are stored outside public web roots and served only via short-lived HMAC-SHA256 signed download tokens scoped to conversation participants.
- **Authoritative Game Validation:** Every Chess move, Tic-Tac-Toe move, and Truth or Dare turn is validated on Server 2; client-submitted wins or coin claims are rejected.
