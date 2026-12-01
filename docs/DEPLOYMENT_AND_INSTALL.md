# FRENZO — Installation, Build & Deployment Guide

## 1. Local Development & Running the Three-Server Ecosystem

### Prerequisites
- Node.js 22+ (tested on Node `v26.12.1`)
- Optional for native builds: JDK 21 + Android SDK (APK), .NET 10 SDK (Windows EXE)

### Start Backend (Gateway + Server 1 + Server 2 + Server 3)
```bash
cd backend
npm install
npm run dev
```
This launches:
- **API Gateway / Load Balancer:** `http://127.0.0.1:4000` (serves built website, `/downloads/*`, and proxies `/api/v1/*`, `/api/game/*`, `/api/comm/*`, `/ws/game`, `/ws/comm`)
- **Server 1 (Application & Auth):** `http://127.0.0.1:4001`
- **Server 2 (Authoritative Gaming):** `http://127.0.0.1:4002`
- **Server 3 (Communication & WebRTC):** `http://127.0.0.1:4003`

### Start Frontend Development Server (Optional HMR)
```bash
cd web
npm install
npm run dev
```
Access Vite HMR at `http://localhost:5173` (automatically proxies API/WS to Gateway `:4000`), or build `npm run build` to serve directly from Gateway `http://127.0.0.1:4000`.

---

## 2. Building Native Platforms

### Windows Desktop Application (`frenzo-windows.exe`)
```powershell
cd windows-desktop
dotnet publish -c Release -r win-x64 --self-contained false -o .\publish
Copy-Item .\publish\frenzo-windows.exe ..\backend\data\downloads\frenzo-windows.exe -Force
```

### Android Application (`frenzo-android.apk`)
```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
gradle assembleDebug --no-daemon
Copy-Item .\app\build\outputs\apk\debug\app-debug.apk ..\backend\data\downloads\frenzo-android.apk -Force
```
*(Android emulator connects automatically to host machine via `http://10.0.2.2:4000`; on physical Android devices over LAN, press Back on the login screen to set your LAN server URL `http://<PC-IP>:4000`.)*

---

## 3. Enterprise Horizontal Deployment (Docker / Nginx)
Use `infra/docker-compose.yml` and `infra/nginx/nginx.conf` to scale Server 1, Server 2, and Server 3 across multiple containers/zones with least-connections load balancing, health checks, and Redis pub/sub coordination. Always set `JWT_SECRET`, `MEDIA_HMAC_SECRET`, and `INTERNAL_SERVICE_SECRET` via environment variables in production.
