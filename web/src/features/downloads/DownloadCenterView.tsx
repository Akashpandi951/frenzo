import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, Monitor, ShieldCheck, Smartphone } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../components/liquid-glass/LiquidGlass';
import { apiRequest, detectPlatform, getApiBase } from '../../services/api';

interface PlatformPkg {
  appName: string;
  fileName: string;
  downloadUrl: string | null;
  available: boolean;
  sizeBytes: number;
  sha256: string | null;
  releaseNotes: string[];
  instructions: string[];
}

interface DownloadManifest {
  version: string;
  android: PlatformPkg;
  windows: PlatformPkg;
}

function formatMb(bytes: number): string {
  if (!bytes) return 'Pending build';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DownloadCenterView() {
  const [manifest, setManifest] = useState<DownloadManifest | null>(null);
  const [loadError, setLoadError] = useState('');
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const currentPlatform = detectPlatform();

  function loadManifest() {
    setLoadError('');
    void apiRequest<DownloadManifest>('/api/v1/downloads/manifest')
      .then(setManifest)
      .catch((e) => setLoadError((e as Error).message || 'Could not load release manifest.'));
  }

  useEffect(() => {
    loadManifest();
  }, []);

  async function downloadVerifiedBinary(pkg: PlatformPkg, key: string) {
    if (!pkg.downloadUrl) return;
    setDownloadingKey(key);
    setProgress(0);
    try {
      // External CDN / GitHub Release asset URLs download directly via browser without CORS fetch overhead
      if (/^https?:\/\//i.test(pkg.downloadUrl)) {
        const a = document.createElement('a');
        a.href = pkg.downloadUrl;
        a.download = pkg.fileName;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setProgress(100);
        return;
      }

      const res = await fetch(`${getApiBase()}${pkg.downloadUrl}`);
      if (!res.ok) throw new Error('Download failed');
      const total = Number(res.headers.get('content-length')) || pkg.sizeBytes;
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.length;
            if (total > 0) setProgress(Math.min(100, Math.round((received / total) * 100)));
          }
        }
      }
      const blob = new Blob(chunks as BlobPart[]);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = pkg.fileName;
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setTimeout(() => {
        setDownloadingKey(null);
        setProgress(0);
      }, 900);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div>
        <h1 className="fz-display" style={{ margin: 0, fontSize: '2rem' }}>DOWNLOAD APPS</h1>
        <p style={{ margin: '4px 0 0', color: 'var(--fz-text-muted)' }}>
          Install native FRENZO builds for Android and Windows Desktop. All apps connect to your exact same FRENZO account, rooms, games, coins, and messages.
        </p>
      </div>

      {!manifest ? (
        loadError ? (
          <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 12 }}>
            <strong style={{ color: 'var(--fz-warning)' }}>Backend Server Not Connected</strong>
            <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
              {loadError} Configure your live FRENZO backend URL from the login screen under Server Settings to fetch native APK &amp; EXE builds.
            </p>
            <LiquidGlassButton size="sm" variant="glass" style={{ width: 'fit-content' }} onClick={loadManifest}>
              Retry Manifest
            </LiquidGlassButton>
          </LiquidGlassCard>
        ) : (
          <LiquidGlassCard className="fz-card-pad">Loading verified release manifest...</LiquidGlassCard>
        )
      ) : (
        <div className="fz-grid-2">
          {/* Android APK Card */}
          <LiquidGlassCard className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <img src="/assets/frenzo/icon-192.png" alt="FRENZO Android Logo" style={{ width: 62, height: 62, borderRadius: 16 }} />
              <div>
                <div className="fz-pill">
                  <Smartphone size={13} /> Android Application (APK)
                  {currentPlatform === 'android' && ' • Active Device'}
                </div>
                <h2 className="fz-display" style={{ margin: '4px 0 0', fontSize: '1.6rem' }}>{manifest.android.appName}</h2>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span className="fz-pill fz-mono">v{manifest.version}</span>
              <span className="fz-pill fz-mono">Size: {formatMb(manifest.android.sizeBytes)}</span>
              {manifest.android.sha256 && (
                <span className="fz-pill fz-mono" title={manifest.android.sha256}>
                  <ShieldCheck size={13} /> SHA-256: {manifest.android.sha256.slice(0, 10)}...
                </span>
              )}
            </div>

            <div>
              <div className="fz-label">Release Notes</div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.88rem', color: 'var(--fz-text-muted)' }}>
                {manifest.android.releaseNotes.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </div>

            <div>
              <div className="fz-label">Installation Instructions</div>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: '0.88rem', color: 'var(--fz-text-muted)' }}>
                {manifest.android.instructions.map((n, i) => <li key={i}>{n}</li>)}
              </ol>
            </div>

            <LiquidGlassButton
              variant="primary"
              size="lg"
              disabled={!manifest.android.available || downloadingKey === 'android'}
              onClick={() => void downloadVerifiedBinary(manifest.android, 'android')}
            >
              <Download size={18} />
              {downloadingKey === 'android'
                ? `Downloading APK... ${progress}%`
                : manifest.android.available
                ? 'Download Android APK'
                : 'APK Build Pending'}
            </LiquidGlassButton>
          </LiquidGlassCard>

          {/* Windows EXE Card */}
          <LiquidGlassCard className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <img src="/assets/frenzo/icon-192.png" alt="FRENZO Windows Logo" style={{ width: 62, height: 62, borderRadius: 16 }} />
              <div>
                <div className="fz-pill">
                  <Monitor size={13} /> Windows Desktop Application (EXE)
                  {currentPlatform === 'windows' && ' • Active Device'}
                </div>
                <h2 className="fz-display" style={{ margin: '4px 0 0', fontSize: '1.6rem' }}>{manifest.windows.appName}</h2>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span className="fz-pill fz-mono">v{manifest.version}</span>
              <span className="fz-pill fz-mono">Size: {formatMb(manifest.windows.sizeBytes)}</span>
              {manifest.windows.sha256 && (
                <span className="fz-pill fz-mono" title={manifest.windows.sha256}>
                  <CheckCircle2 size={13} /> SHA-256: {manifest.windows.sha256.slice(0, 10)}...
                </span>
              )}
            </div>

            <div>
              <div className="fz-label">Release Notes</div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.88rem', color: 'var(--fz-text-muted)' }}>
                {manifest.windows.releaseNotes.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </div>

            <div>
              <div className="fz-label">Installation Instructions</div>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: '0.88rem', color: 'var(--fz-text-muted)' }}>
                {manifest.windows.instructions.map((n, i) => <li key={i}>{n}</li>)}
              </ol>
            </div>

            <LiquidGlassButton
              variant="secondary"
              size="lg"
              disabled={!manifest.windows.available || downloadingKey === 'windows'}
              onClick={() => void downloadVerifiedBinary(manifest.windows, 'windows')}
            >
              <Download size={18} />
              {downloadingKey === 'windows'
                ? `Downloading EXE... ${progress}%`
                : manifest.windows.available
                ? 'Download Windows EXE'
                : 'EXE Build Pending'}
            </LiquidGlassButton>
          </LiquidGlassCard>
        </div>
      )}
    </div>
  );
}
