# FRENZO — Project Analysis, Skills Inventory & Plugin/MCP Matrix

## 1. Existing Project Analysis (`d:\Desktop\game 3`)

### Discovered Workspace State (Before Implementation)
- **Workspace Root:** `d:\Desktop\game 3`
- **Existing Files:**
  - `WhatsApp Image 2026-11-30 at 7.17.33 PM.jpeg` (1600×900 RGB) — Primary FRENZO reference branding artwork containing the crowned golden lion emblem, circular golden ring, electric blue & purple neon accents, metallic 3D `FRENZO` wordmark with integrated play-button `O`, tagline `PLAY • CONNECT • WIN`, and four bottom platform icons (Chess Knight, Neon X/O board, Glowing Potion Bottle, Dual Chat Bubbles).
  - `.animoria/thumbnails/` — Generated asset thumbnail cache.
  - `.kombai/canvas/`, `.kombai/design-systems/` — Empty design workspace folders.
- **Assessment:** Greenfield application workspace with no pre-existing frontend, backend, Android, or Windows source code. No working features exist yet to break; `WhatsApp Image 2026-11-30 at 7.17.33 PM.jpeg` is preserved untouched.

### Local Toolchain Inventory (Verified)
- **Node.js:** `v26.12.1` (`npm` `11.20.0`) — Supports native `node:sqlite`, `node:crypto` (scrypt, ECDH, AES-GCM), ESM/TS execution, Vite/React/Three.js builds.
- **Python:** `3.14.6` with `Pillow` — Used for asset extraction, transparent alpha matting, favicon/ICO/mipmap icon generation.
- **Java / Android:** `OpenJDK 21.0.13.1` + `Android SDK` (`platforms/android-34`, `android-35`, `build-tools/34.0.0–36.0.0`, `ndk/27.0.12077973`, `adb.exe`, cached Gradle 8.10.2–9.7.1) — Capable of building genuine signed Android `.apk` packages.
- **Windows Desktop:** `.NET 10.0.301` (`dotnet`) + Visual Studio 18 — Capable of building genuine self-contained Windows `.exe` desktop applications (WebView2 shell + native Windows notifications/tray/integration).
- **Flutter / Dart:** Not installed on this workstation (`flutter`/`dart` absent from PATH and standard install roots). Therefore, the unified cross-platform strategy uses **React + TypeScript + Vite + Three.js/WebGL2** for the responsive website, wrapped natively for **Android (Gradle/WebView + native hardware permissions)** and **Windows Desktop (.NET 10 WPF/WinForms WebView2 `.exe`)**, all sharing one unified Node.js three-server backend & SQLite/Redis-compatible persistence layer.

---

## 2. Installed Skills Inventory & Utilization Matrix

| Skill Name | Category | Location | Relevant FRENZO Module | Compatible | Planned & Used | Notes |
|---|---|---|---|---|---|---|
| `real-liquid-glass-ui-engine` | UI/UX & WebGL | `~/.gemini/config/skills/real-liquid-glass-ui-engine/SKILL.md` | `web/src/engines/liquid-glass/`, `web/src/shaders/` | Yes | **Yes** | Shared-context WebGL2/GLSL SDF rounded-box refraction, RGB chromatic dispersion, Fresnel specular, quality tiers, explicit `data-glass-mode="fallback-css"` |
| `liquid-glass-ui` | UI/UX & Accessibility | `~/.gemini/config/skills/liquid-glass-ui/SKILL.md` | `web/src/components/liquid-glass/`, `web/src/styles/` | Yes | **Yes** | Contrast discipline, concentric radii, reduced motion & reduced transparency guards |
| `taste-skill` / `design-taste-frontend` | Art Direction | `~/.agents/skills/taste-skill/SKILL.md` | `web/src/features/` | Yes | **Yes** | Anti-slop hierarchy, real product surfaces, intentional layout decisions |
| `impeccable` | UI Craft & Audit | `~/.gemini/config/skills/impeccable/SKILL.md` | `web/` | Yes | **Yes** | Craft floor checks: contrast >=4.5:1, tabular numerals, focus states, typography, browser surfaces |
| `react` | Frontend Engineering | `~/.gemini/config/skills/react/SKILL.md` | `web/src/` | Yes | **Yes** | React 19 composition, effect cleanup (WebSocket/WebRTC/AudioContext), error boundaries |
| `frontend-ui-engineering` | Frontend Architecture | `~/.gemini/config/plugins/agent-skills/skills/frontend-ui-engineering/SKILL.md` | `web/src/features/`, `web/src/components/` | Yes | **Yes** | Feature modularization, accessible keyboard navigation, ARIA |
| `radix-ui-design-system` | Accessible Primitives | `~/.gemini/config/skills/radix-ui-design-system/SKILL.md` | `web/src/components/` | Yes | **Yes** | Accessible dialog/dropdown/tabs/tooltip patterns |
| `api-and-interface-design` | Backend Contracts | `~/.gemini/config/plugins/agent-skills/skills/api-and-interface-design/SKILL.md` | `backend/src/server1-app/`, `server2-game/`, `server3-comm/` | Yes | **Yes** | Contract-first REST & WS payloads, consistent `APIError` semantics |
| `security-and-hardening` | Cybersecurity | `~/.gemini/config/plugins/agent-skills/skills/security-and-hardening/SKILL.md` | `backend/src/shared/`, Auth, E2EE, Uploads | Yes | **Yes** | Scrypt password hashing, JWT rotation, rate limiting, MIME/size upload checks, strict authz |
| `system-design-primer` | Distributed Systems | `~/.gemini/config/skills/system-design-primer/SKILL.md` | `backend/src/gateway/`, `infra/` | Yes | **Yes** | 3-server decoupling, least-connections LB, cache-aside, circuit breakers, DB indexing |
| `observability-and-instrumentation` | Monitoring & Telemetry | `~/.gemini/config/plugins/agent-skills/skills/observability-and-instrumentation/SKILL.md` | `backend/src/shared/telemetry.ts`, Admin Dashboard | Yes | **Yes** | Structured JSON logs, correlation IDs, per-server health/latency/error metrics |
| `playwright-cli` | Browser E2E Testing | `~/.gemini/config/skills/playwright-cli/SKILL.md` | Verification Phase | Yes | **Yes** | Real headless Chromium visual, multiplayer & UI verification |
| `img2threejs`, `bento`, `neumorphism`, `ant-design`, `material-ui-*`, `chakra-ui-*`, `vercel-*`, `dbt-*`, `bigquery-*`, `chemistry/*`, `genomics/*`, `structural-biology/*` | Specialized / Unrelated | `~/.gemini/config/...` | N/A | Selective | **No** | Not applicable to FRENZO (no Vercel deployment, no BigQuery/dbt, no MUI/AntD/Chakra, no bio/chem domain) |

---

## 3. Plugins & MCP Tools Inventory

| Plugin / Tool | Capabilities | Required Permissions | Used in FRENZO | Status / Limitations |
|---|---|---|---|---|
| `dak_dak-notebook` (MCP) | Jupyter/Dataproc notebook cell manipulation | Workspace | No | Data-engineering notebook server; irrelevant to FRENZO web/mobile/desktop runtime |
| `browser` (Subagent) | Chrome DevTools interactive web inspection | Browser | Optional | Local Chromium + Playwright CLI used directly for automated verification |
| `image-generator` (Subagent) | Generate/edit raster images | Filesystem | Not required | Reference logo `WhatsApp Image 2026-11-30 at 7.17.33 PM.jpeg` already supplied; Python Pillow preserves exact emblem without distortion |
| `research`, `code-reviewer`, `security-auditor`, `test-engineer` (Subagents) | Code analysis, review, security audit, test strategy | Workspace | Available | Architecture/security/test practices applied directly and verified with automated suites |

No external paid cloud plugins, Firebase billing accounts, or public deployments are provisioned without explicit user authorization.
