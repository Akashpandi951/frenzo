import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Server, ShieldCheck, Sparkles, UserPlus } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../components/liquid-glass/LiquidGlass';
import { apiRequest, detectPlatform, getApiBase, saveTokens } from '../../services/api';
import type { UserProfile } from '../../types/frenzo';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile) => void;
  onOpenDownloads?: () => void;
  onOpenOffline?: () => void;
}

export function AuthScreen({ onAuthenticated, onOpenDownloads, onOpenOffline }: AuthScreenProps) {
  const [showSplash, setShowSplash] = useState(true);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Register fields
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Forgot password fields
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPass, setResetNewPass] = useState('');
  const [resetStep, setResetStep] = useState<1 | 2>(1);

  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getApiBase() || window.location.origin);

  useEffect(() => {
    const t = setTimeout(() => setShowSplash(false), 250);
    return () => clearTimeout(t);
  }, []);

  if (showSplash) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          textAlign: 'center',
        }}
      >
        <img
          src="/assets/frenzo/frenzo-emblem.png"
          alt="FRENZO — Play, Connect, Win"
          style={{ width: 'min(360px, 82vw)', height: 'auto', filter: 'drop-shadow(0 18px 40px rgba(242,190,73,0.28))' }}
        />
        <div
          style={{
            marginTop: 18,
            width: 220,
            height: 4,
            borderRadius: 999,
            background: 'rgba(255,255,255,0.12)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: '70%',
              height: '100%',
              background: 'linear-gradient(90deg, var(--fz-secondary), var(--fz-primary), var(--fz-accent))',
              borderRadius: 999,
            }}
          />
        </div>
        <p style={{ marginTop: 12, color: 'var(--fz-text-muted)', fontSize: '0.9rem' }}>
          Initializing Unified Cross-Platform Arena...
        </p>
      </div>
    );
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        sessionId: string;
        user: UserProfile;
      }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          password,
          platform: detectPlatform(),
          deviceName: `${detectPlatform().toUpperCase()} (${navigator.platform || 'Client'})`,
        }),
      });
      saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken, sessionId: res.sessionId });
      onAuthenticated(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (regPassword !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        sessionId: string;
        user: UserProfile;
      }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          username,
          email,
          displayName: displayName || username,
          password: regPassword,
          confirmPassword,
          platform: detectPlatform(),
          deviceName: `${detectPlatform().toUpperCase()} (${navigator.platform || 'Client'})`,
        }),
      });
      saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken, sessionId: res.sessionId });
      onAuthenticated(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotStep(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      if (resetStep === 1) {
        const res = await apiRequest<{ ok: boolean; message: string; devPreviewCode?: string }>(
          '/api/v1/auth/forgot-password',
          { method: 'POST', body: JSON.stringify({ identifier: resetIdentifier }) },
        );
        setInfo(
          res.devPreviewCode
            ? `${res.message} Dev recovery code: ${res.devPreviewCode}`
            : res.message,
        );
        setResetStep(2);
      } else {
        const res = await apiRequest<{ ok: boolean; message: string }>('/api/v1/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ identifier: resetIdentifier, code: resetCode, newPassword: resetNewPass }),
        });
        setInfo(res.message);
        setMode('login');
        setResetStep(1);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fz-auth-shell">
      <div className="fz-auth-grid">
        <div className="fz-auth-hero" style={{ textAlign: 'center' }}>
          <img
            src="/assets/frenzo/frenzo-banner.webp"
            alt="FRENZO Gaming Ecosystem"
            className="fz-auth-banner"
          />
          <h1 className="fz-display fz-auth-title">
            One Account. Three Platforms. Real-Time Play.
          </h1>
          <p style={{ color: 'var(--fz-text-muted)', margin: '0 auto 16px', maxWidth: 440 }}>
            Play Chess, Tic-Tac-Toe, and Truth or Dare across Website, Android APK, and Windows Desktop with E2EE chat and WebRTC voice & video calls.
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <span className="fz-pill">
              <ShieldCheck size={14} /> Scrypt + JWT Auth
            </span>
            <span className="fz-pill">
              <Sparkles size={14} /> Optical WebGL2 Glass
            </span>
            <LiquidGlassButton variant="glass" size="sm" onClick={() => setShowServerConfig((v) => !v)}>
              <Server size={14} /> Server ({detectPlatform().toUpperCase()})
            </LiquidGlassButton>
            {onOpenOffline && (
              <LiquidGlassButton variant="secondary" size="sm" onClick={onOpenOffline}>
                Play Offline AI (Chess / TTT)
              </LiquidGlassButton>
            )}
            {onOpenDownloads && (
              <LiquidGlassButton variant="glass" size="sm" onClick={onOpenDownloads}>
                Download Android APK / Windows EXE
              </LiquidGlassButton>
            )}
          </div>
          {showServerConfig && (
            <div style={{ marginTop: 12, display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <input
                aria-label="FRENZO Backend URL"
                className="fz-input fz-mono"
                style={{ maxWidth: 280 }}
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="http://192.168.1.10:4000"
              />
              <LiquidGlassButton
                size="sm"
                variant="primary"
                onClick={async () => {
                  const clean = serverUrlInput.trim().replace(/\/$/, '');
                  localStorage.setItem('frenzo_server_url', clean);
                  setError('');
                  try {
                    const r = await fetch(`${clean}/health`);
                    setInfo(r.ok ? `Connected to ${clean}` : `Server responded ${r.status}`);
                  } catch {
                    setError(`Could not reach ${clean}. Verify server is running.`);
                  }
                }}
              >
                Save &amp; Test
              </LiquidGlassButton>
            </div>
          )}
        </div>

        <LiquidGlassCard preset="elevated-modal" radiusPx={24} className="fz-card-pad fz-auth-card">
          <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
            <LiquidGlassButton
              type="button"
              variant={mode === 'login' ? 'primary' : 'glass'}
              style={{ flex: 1 }}
              onClick={() => { setMode('login'); setError(''); }}
            >
              Sign In
            </LiquidGlassButton>
            <LiquidGlassButton
              type="button"
              variant={mode === 'register' ? 'primary' : 'glass'}
              style={{ flex: 1 }}
              onClick={() => { setMode('register'); setError(''); }}
            >
              <UserPlus size={16} /> Register
            </LiquidGlassButton>
          </div>

          {error && (
            <div
              role="alert"
              style={{
                padding: '10px 14px',
                borderRadius: 12,
                background: 'rgba(251, 113, 133, 0.16)',
                border: '1px solid var(--fz-danger)',
                color: 'var(--fz-danger)',
                marginBottom: 14,
                fontSize: '0.88rem',
              }}
            >
              {error}
            </div>
          )}
          {info && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 12,
                background: 'rgba(52, 211, 153, 0.16)',
                border: '1px solid var(--fz-success)',
                color: 'var(--fz-success)',
                marginBottom: 14,
                fontSize: '0.88rem',
              }}
            >
              {info}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} style={{ display: 'grid', gap: 14 }}>
              <div>
                <label className="fz-label" htmlFor="login-id">Username, Email, or Player ID</label>
                <input
                  id="login-id"
                  className="fz-input"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="player_one or FRZ-..."
                  required
                  autoComplete="username"
                />
              </div>
              <div>
                <label className="fz-label" htmlFor="login-pw">Password</label>
                <div className="fz-pw-wrap">
                  <input
                    id="login-pw"
                    className="fz-input"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="fz-pw-eye"
                    aria-label="Toggle password visibility"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
              <LiquidGlassButton type="submit" variant="primary" size="lg" disabled={loading}>
                {loading ? 'Signing in...' : 'Enter FRENZO Arena'}
              </LiquidGlassButton>
              <button
                type="button"
                onClick={() => { setMode('forgot'); setError(''); setInfo(''); }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--fz-secondary)',
                  cursor: 'pointer',
                  fontSize: '0.88rem',
                  textAlign: 'center',
                }}
              >
                <KeyRound size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                Forgot Password?
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} style={{ display: 'grid', gap: 12 }}>
              <div className="fz-grid-2">
                <div>
                  <label className="fz-label" htmlFor="reg-user">Username</label>
                  <input
                    id="reg-user"
                    className="fz-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="unique_handle"
                    required
                    minLength={3}
                  />
                </div>
                <div>
                  <label className="fz-label" htmlFor="reg-display">Display Name</label>
                  <input
                    id="reg-display"
                    className="fz-input"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Pro Player"
                  />
                </div>
              </div>
              <div>
                <label className="fz-label" htmlFor="reg-email">Email</label>
                <input
                  id="reg-email"
                  className="fz-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </div>
              <div className="fz-grid-2">
                <div>
                  <label className="fz-label" htmlFor="reg-pw">Password (8+ chars)</label>
                  <div className="fz-pw-wrap">
                    <input
                      id="reg-pw"
                      className="fz-input"
                      type={showRegPassword ? 'text' : 'password'}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      className="fz-pw-eye"
                      aria-label="Toggle registration password visibility"
                      onClick={() => setShowRegPassword((v) => !v)}
                    >
                      {showRegPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="fz-label" htmlFor="reg-cpw">Confirm Password</label>
                  <div className="fz-pw-wrap">
                    <input
                      id="reg-cpw"
                      className="fz-input"
                      type={showRegPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                  </div>
                </div>
              </div>
              <LiquidGlassButton type="submit" variant="primary" size="lg" disabled={loading}>
                {loading ? 'Creating Account...' : 'Create FRENZO Account & Player ID'}
              </LiquidGlassButton>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgotStep} style={{ display: 'grid', gap: 12 }}>
              <div>
                <label className="fz-label">Username or Email</label>
                <input
                  className="fz-input"
                  value={resetIdentifier}
                  onChange={(e) => setResetIdentifier(e.target.value)}
                  required
                />
              </div>
              {resetStep === 2 && (
                <>
                  <div>
                    <label className="fz-label">6-Digit Recovery Code</label>
                    <input
                      className="fz-input fz-mono"
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="fz-label" htmlFor="reset-new-pw">New Password</label>
                    <div className="fz-pw-wrap">
                      <input
                        id="reset-new-pw"
                        className="fz-input"
                        type={showResetPassword ? 'text' : 'password'}
                        value={resetNewPass}
                        onChange={(e) => setResetNewPass(e.target.value)}
                        minLength={8}
                        required
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        className="fz-pw-eye"
                        aria-label="Toggle new password visibility"
                        onClick={() => setShowResetPassword((v) => !v)}
                      >
                        {showResetPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                  </div>
                </>
              )}
              <LiquidGlassButton type="submit" variant="primary" disabled={loading}>
                {resetStep === 1 ? 'Request Recovery Code' : 'Reset Password'}
              </LiquidGlassButton>
              <LiquidGlassButton type="button" variant="ghost" onClick={() => { setMode('login'); setResetStep(1); }}>
                Back to Sign In
              </LiquidGlassButton>
            </form>
          )}
        </LiquidGlassCard>
      </div>
    </div>
  );
}
