import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';

const ROOT = path.resolve('d:/Desktop/game 3');
const WEB_DIR = path.join(ROOT, 'web');
const WEB_DIST = path.join(WEB_DIR, 'dist');
const ANDROID_DIR = path.join(ROOT, 'android');
const ANDROID_ASSETS = path.join(ANDROID_DIR, 'app/src/main/assets');
const WINDOWS_DIR = path.join(ROOT, 'windows-desktop');
const WINDOWS_WWW = path.join(WINDOWS_DIR, 'www');
const DOWNLOADS_DIR = path.join(ROOT, 'backend/data/downloads');

const GRADLE_BAT =
  'C:\\Users\\Akash\\.gradle\\wrapper\\dists\\gradle-8.10.2-bin\\a04bxjujx95o3nb99gddekhwo\\gradle-8.10.2\\bin\\gradle.bat';
const JAVA_HOME = 'C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.13.10002-hotspot';
const ANDROID_HOME = path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk');

function run(cmd, cwd, extraEnv = {}) {
  console.log(`\n> [${path.basename(cwd)}] ${cmd}`);
  execSync(cmd, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

function mirrorDir(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true });
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function listRelativeFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listRelativeFiles(full, base));
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

// 1. Build Website (Primary Source of Truth)
run('npm.cmd run build', WEB_DIR);

// 2. Mirror web/dist -> android/app/src/main/assets & windows-desktop/www (clean mirror)
mirrorDir(WEB_DIST, ANDROID_ASSETS);
mirrorDir(WEB_DIST, WINDOWS_WWW);

// Verify exact file parity across Website, Android assets, and Windows www
const webFiles = listRelativeFiles(WEB_DIST);
const androidFiles = listRelativeFiles(ANDROID_ASSETS);
const windowsFiles = listRelativeFiles(WINDOWS_WWW);

if (JSON.stringify(webFiles) !== JSON.stringify(androidFiles)) {
  throw new Error('Android asset parity mismatch after mirror!');
}
if (JSON.stringify(webFiles) !== JSON.stringify(windowsFiles)) {
  throw new Error('Windows www parity mismatch after mirror!');
}
for (const rel of webFiles) {
  const hWeb = sha256File(path.join(WEB_DIST, rel));
  const hAnd = sha256File(path.join(ANDROID_ASSETS, rel));
  const hWin = sha256File(path.join(WINDOWS_WWW, rel));
  if (hWeb !== hAnd || hWeb !== hWin) {
    throw new Error(`Checksum mismatch for ${rel}`);
  }
}
console.log(`\nVerified 100% SHA-256 parity across ${webFiles.length} bundled files on Web, Android, and Windows.`);

// 3. Build Android APK
fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
run(`"${GRADLE_BAT}" assembleDebug --no-daemon`, ANDROID_DIR, {
  JAVA_HOME,
  ANDROID_HOME,
});
const apkSrc = path.join(ANDROID_DIR, 'app/build/outputs/apk/debug/app-debug.apk');
const apkDest = path.join(DOWNLOADS_DIR, 'frenzo-android.apk');
fs.copyFileSync(apkSrc, apkDest);

// 4. Publish Windows Desktop EXE
run('dotnet publish -c Release -r win-x64 -o .\\publish', WINDOWS_DIR);
const exeSrc = path.join(WINDOWS_DIR, 'publish/frenzo-windows.exe');
const exeDest = path.join(DOWNLOADS_DIR, 'frenzo-windows.exe');
fs.copyFileSync(exeSrc, exeDest);

console.log('\nSynchronization complete:');
console.log(`- Android APK: ${apkDest} (${fs.statSync(apkDest).size} bytes, sha256=${sha256File(apkDest).slice(0, 12)}...)`);
console.log(`- Windows EXE: ${exeDest} (${fs.statSync(exeDest).size} bytes, sha256=${sha256File(exeDest).slice(0, 12)}...)`);
