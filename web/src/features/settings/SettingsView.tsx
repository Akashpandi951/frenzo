import React, { useEffect, useState } from 'react';
import {
  Accessibility,
  Bell,
  Gamepad2,
  HardDrive,
  HelpCircle,
  Lock,
  LogOut,
  MessageSquare,
  Palette,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  UserCog,
} from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard, LiquidGlassModal } from '../../components/liquid-glass/LiquidGlass';
import { apiRequest, saveTokens } from '../../services/api';
import {
  evaluateCandidatePalettes,
  type GeneratedThemePalette,
  type PaletteMood,
} from '../../presets/aiColourEngine';
import { liquidGlassEngine } from '../../engines/liquid-glass/LiquidGlassEngine';
import type { UserProfile, UserSettings } from '../../types/frenzo';

interface SettingsViewProps {
  user: UserProfile;
  activePalette: GeneratedThemePalette;
  onPaletteChange: (mood: PaletteMood, mode: 'dark' | 'light', adaptLogoHue?: boolean) => void;
  onUserUpdated: (user: UserProfile) => void;
  onLoggedOut: () => void;
}

type CategoryKey =
  | 'account'
  | 'privacy'
  | 'security'
  | 'notifications'
  | 'appearance'
  | 'chat'
  | 'game'
  | 'device'
  | 'accessibility'
  | 'help';

export function SettingsView({
  user,
  activePalette,
  onPaletteChange,
  onUserUpdated,
  onLoggedOut,
}: SettingsViewProps) {
  const [tab, setTab] = useState<CategoryKey>('appearance');
  const [settings, setSettings] = useState<UserSettings>(user.settings);
  const [statusMsg, setStatusMsg] = useState('');
  const [sessions, setSessions] = useState<Array<Record<string, any>>>([]);
  const [logoutModal, setLogoutModal] = useState(false);

  // Account edit + password change
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Permanent 5-step Account Deletion state
  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteAck, setDeleteAck] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deleteErr, setDeleteErr] = useState('');
  const [deletedNotice, setDeletedNotice] = useState('');

  useEffect(() => {
    void apiRequest<{ sessions: Array<Record<string, any>> }>('/api/v1/sessions')
      .then((res) => setSessions(res.sessions))
      .catch(() => {});
  }, [tab]);

  async function saveSettingsPatch(patch: Partial<UserSettings>) {
    try {
      const updated = await apiRequest<UserSettings>('/api/v1/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings(updated);
      onUserUpdated({ ...user, settings: updated });
      setStatusMsg('Settings saved across all platforms.');
      setTimeout(() => setStatusMsg(''), 2500);
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  }

  async function saveAccountIdentity(e: React.FormEvent) {
    e.preventDefault();
    try {
      const updated = await apiRequest<UserProfile>('/api/v1/profile/me', {
        method: 'PATCH',
        body: JSON.stringify({ username, email }),
      });
      onUserUpdated(updated);
      setStatusMsg('Account identity updated.');
    } catch (err) {
      setStatusMsg((err as Error).message);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setStatusMsg('Password updated securely.');
    } catch (err) {
      setStatusMsg((err as Error).message);
    }
  }

  async function handleLogout(allDevices: boolean) {
    try {
      await apiRequest(allDevices ? '/api/v1/auth/logout-all' : '/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // clear locally either way
    }
    saveTokens(null);
    onLoggedOut();
  }

  async function revokeSession(sid: string) {
    await apiRequest(`/api/v1/sessions/${sid}`, { method: 'DELETE' });
    setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, revoked_at: Date.now() } : s)));
  }

  async function handlePermanentDeletion(e: React.FormEvent) {
    e.preventDefault();
    setDeleteErr('');
    try {
      const res = await apiRequest<{ ok: boolean; message: string; retentionNotice: string }>('/api/v1/account/delete', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: deletePassword,
          confirmUnderstand: deleteAck,
          finalConfirmation: deletePhrase,
        }),
      });
      setDeletedNotice(`${res.message} ${res.retentionNotice}`);
      saveTokens(null);
      setTimeout(() => onLoggedOut(), 2400);
    } catch (err) {
      setDeleteErr((err as Error).message);
    }
  }

  const categories: Array<{ id: CategoryKey; label: string; icon: React.ReactNode }> = [
    { id: 'account', label: 'A. Account Settings', icon: <UserCog size={16} /> },
    { id: 'privacy', label: 'B. Privacy Settings', icon: <Lock size={16} /> },
    { id: 'security', label: 'C. Security & Devices', icon: <Shield size={16} /> },
    { id: 'notifications', label: 'D. Notifications', icon: <Bell size={16} /> },
    { id: 'appearance', label: 'E. Appearance & AI Colour', icon: <Palette size={16} /> },
    { id: 'chat', label: 'F. Chat Settings', icon: <MessageSquare size={16} /> },
    { id: 'game', label: 'G. Game Settings', icon: <Gamepad2 size={16} /> },
    { id: 'device', label: 'H. Device & Storage', icon: <HardDrive size={16} /> },
    { id: 'accessibility', label: 'I. Language & A11y', icon: <Accessibility size={16} /> },
    { id: 'help', label: 'J. Help & Support', icon: <HelpCircle size={16} /> },
  ];

  const candidates = evaluateCandidatePalettes(activePalette.mode);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="fz-display" style={{ margin: 0, fontSize: '2rem' }}>Settings & Account Center</h1>
          <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
            Synced in real time across Android, Website, and Windows Desktop.
          </p>
        </div>
        <LiquidGlassButton variant="danger" onClick={() => setLogoutModal(true)}>
          <LogOut size={16} /> Logout
        </LiquidGlassButton>
      </div>

      {statusMsg && (
        <div style={{ padding: 12, borderRadius: 12, border: '1px solid var(--fz-primary)', background: 'rgba(242,190,73,0.14)' }}>
          {statusMsg}
        </div>
      )}

      <div className="fz-settings-layout">
        <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 4, alignContent: 'start' }}>
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`fz-nav-item ${tab === c.id ? 'active' : ''}`}
              onClick={() => setTab(c.id)}
            >
              {c.icon} {c.label}
            </button>
          ))}
        </LiquidGlassCard>

        <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          {tab === 'account' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Account Information</h2>
              <div className="fz-mono" style={{ fontSize: '0.86rem', color: 'var(--fz-text-muted)' }}>
                Player ID: {user.playerId} • Created: {new Date(user.createdAt).toLocaleDateString()}
              </div>
              <form onSubmit={saveAccountIdentity} style={{ display: 'grid', gap: 12 }}>
                <div className="fz-grid-2">
                  <div>
                    <label className="fz-label">Username</label>
                    <input className="fz-input" value={username} onChange={(e) => setUsername(e.target.value)} />
                  </div>
                  <div>
                    <label className="fz-label">Email Address</label>
                    <input className="fz-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </div>
                </div>
                <LiquidGlassButton type="submit" variant="primary" style={{ width: 'fit-content' }}>
                  Update Account Details
                </LiquidGlassButton>
              </form>

              <hr style={{ borderColor: 'var(--fz-border)', width: '100%' }} />
              <div style={{ padding: 16, borderRadius: 16, border: '1px solid var(--fz-danger)', background: 'rgba(251,113,133,0.08)' }}>
                <h3 style={{ margin: '0 0 6px', color: 'var(--fz-danger)' }}>Permanent Account Deletion</h3>
                <p style={{ margin: '0 0 12px', fontSize: '0.9rem', color: 'var(--fz-text-muted)' }}>
                  Distinct from logging out: permanently deactivates your FRENZO account, revokes all sessions, and removes/anonymizes personal profile data.
                </p>
                <LiquidGlassButton variant="danger" onClick={() => setDeleteStep(1)}>
                  <Trash2 size={16} /> Delete Account Permanently
                </LiquidGlassButton>
              </div>
            </>
          )}

          {tab === 'privacy' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Privacy Preferences</h2>
              <div className="fz-grid-2">
                <label className="fz-label">
                  Profile Visibility
                  <select
                    className="fz-select"
                    value={settings.privacy.profileVisibility}
                    onChange={(e) =>
                      void saveSettingsPatch({
                        privacy: { ...settings.privacy, profileVisibility: e.target.value as 'public' | 'private' },
                      })
                    }
                  >
                    <option value="public">Public</option>
                    <option value="private">Private</option>
                  </select>
                </label>
                <label className="fz-label">
                  Who Can Message Me
                  <select
                    className="fz-select"
                    value={settings.privacy.messagesFrom}
                    onChange={(e) =>
                      void saveSettingsPatch({
                        privacy: { ...settings.privacy, messagesFrom: e.target.value as 'everyone' | 'friends' },
                      })
                    }
                  >
                    <option value="everyone">Everyone</option>
                    <option value="friends">Friends Only</option>
                  </select>
                </label>
              </div>
              {(['showOnlineStatus', 'showLastSeen', 'readReceipts', 'typingIndicators'] as const).map((k) => (
                <label key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                  <span>{k.replace(/([A-Z])/g, ' $1')}</span>
                  <input
                    type="checkbox"
                    checked={settings.privacy[k]}
                    onChange={(e) =>
                      void saveSettingsPatch({ privacy: { ...settings.privacy, [k]: e.target.checked } })
                    }
                  />
                </label>
              ))}
            </>
          )}

          {tab === 'security' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Security & Logged-In Devices</h2>
              <form onSubmit={handleChangePassword} style={{ display: 'grid', gap: 10 }}>
                <div className="fz-grid-2">
                  <input
                    className="fz-input"
                    type="password"
                    placeholder="Current Password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                  <input
                    className="fz-input"
                    type="password"
                    placeholder="New Password (8+ chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    minLength={8}
                    required
                  />
                </div>
                <LiquidGlassButton type="submit" variant="primary" style={{ width: 'fit-content' }}>
                  Update Password
                </LiquidGlassButton>
              </form>

              <div style={{ display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>Active & Recent Sessions</strong>
                  <LiquidGlassButton size="sm" variant="danger" onClick={() => handleLogout(true)}>
                    Logout All Devices
                  </LiquidGlassButton>
                </div>
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: 10,
                      borderRadius: 12,
                      border: '1px solid var(--fz-border)',
                    }}
                  >
                    <div>
                      <strong>{s.device_name}</strong> ({s.platform}) {s.current && <span className="fz-pill">Current</span>}
                      <div style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>
                        Last active: {new Date(s.last_active_at).toLocaleString()} {s.revoked_at ? '• REVOKED' : ''}
                      </div>
                    </div>
                    {!s.revoked_at && !s.current && (
                      <LiquidGlassButton size="sm" variant="glass" onClick={() => revokeSession(s.id)}>
                        Revoke
                      </LiquidGlassButton>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'notifications' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Notification Controls</h2>
              {(
                ['messages', 'friendRequests', 'gameInvitations', 'incomingAudioCalls', 'incomingVideoCalls', 'missedCalls', 'soundEnabled', 'doNotDisturb'] as const
              ).map((k) => (
                <label key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                  <span>{k.replace(/([A-Z])/g, ' $1')}</span>
                  <input
                    type="checkbox"
                    checked={settings.notifications[k]}
                    onChange={(e) =>
                      void saveSettingsPatch({ notifications: { ...settings.notifications, [k]: e.target.checked } })
                    }
                  />
                </label>
              ))}
            </>
          )}

          {tab === 'appearance' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h2 className="fz-display" style={{ margin: 0 }}>AI Auto-Intelligent OKLCH Colour Engine</h2>
                  <div style={{ fontSize: '0.84rem', color: 'var(--fz-text-muted)' }}>
                    {activePalette.harmonyRule} • Body Contrast {activePalette.wcagScore.bodyContrast}:1 (WCAG {activePalette.wcagScore.passesAAA ? 'AAA' : 'AA'})
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <LiquidGlassButton
                    size="sm"
                    variant={activePalette.mode === 'dark' ? 'primary' : 'glass'}
                    onClick={() => onPaletteChange(activePalette.mood, 'dark')}
                  >
                    Dark Theme
                  </LiquidGlassButton>
                  <LiquidGlassButton
                    size="sm"
                    variant={activePalette.mode === 'light' ? 'primary' : 'glass'}
                    onClick={() => onPaletteChange(activePalette.mood, 'light')}
                  >
                    Light Theme
                  </LiquidGlassButton>
                  <LiquidGlassButton
                    size="sm"
                    variant="secondary"
                    onClick={() => onPaletteChange(activePalette.mood, activePalette.mode, true)}
                  >
                    <Sparkles size={14} /> Adapt to FRENZO Logo
                  </LiquidGlassButton>
                </div>
              </div>

              <div className="fz-grid-2">
                {candidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => onPaletteChange(cand.mood, activePalette.mode)}
                    style={{
                      textAlign: 'left',
                      padding: 12,
                      borderRadius: 14,
                      border: cand.mood === activePalette.mood ? '2px solid var(--fz-primary)' : '1px solid var(--fz-border)',
                      background: cand.colors.bgElevated,
                      color: cand.colors.text,
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{cand.label}</strong>
                      <span className="fz-mono" style={{ fontSize: '0.75rem' }}>
                        {cand.wcagScore.bodyContrast}:1
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      {[cand.colors.bg, cand.colors.primary, cand.colors.secondary, cand.colors.accent].map((hex, idx) => (
                        <span
                          key={idx}
                          style={{ width: 22, height: 22, borderRadius: 6, background: hex, border: '1px solid rgba(255,255,255,0.25)' }}
                        />
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}

          {tab === 'chat' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Chat & Encryption Settings</h2>
              <label style={{ display: 'flex', justifyContent: 'space-between', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                <span>Prefer End-to-End Encryption (ECDH P-256 + AES-256-GCM)</span>
                <input
                  type="checkbox"
                  checked={settings.chat.e2eePreferred}
                  onChange={(e) => void saveSettingsPatch({ chat: { ...settings.chat, e2eePreferred: e.target.checked } })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                <span>Show Message Previews</span>
                <input
                  type="checkbox"
                  checked={settings.chat.messagePreview}
                  onChange={(e) => void saveSettingsPatch({ chat: { ...settings.chat, messagePreview: e.target.checked } })}
                />
              </label>
            </>
          )}

          {tab === 'game' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Gameplay Preferences</h2>
              {(['soundEffects', 'backgroundMusic', 'gameAnimations', 'matchNotifications'] as const).map((k) => (
                <label key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                  <span>{k.replace(/([A-Z])/g, ' $1')}</span>
                  <input
                    type="checkbox"
                    checked={settings.game[k]}
                    onChange={(e) => void saveSettingsPatch({ game: { ...settings.game, [k]: e.target.checked } })}
                  />
                </label>
              ))}
            </>
          )}

          {tab === 'device' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Device, Optical Glass Tier & Storage</h2>
              <label className="fz-label">
                Liquid Glass Rendering Quality Tier
                <select
                  className="fz-select"
                  value={settings.device.glassQualityTier}
                  onChange={(e) => {
                    const tier = e.target.value as 'auto' | 'ultra' | 'balanced' | 'fallback-css';
                    liquidGlassEngine.setQualityTier(tier);
                    void saveSettingsPatch({ device: { ...settings.device, glassQualityTier: tier } });
                  }}
                >
                  <option value="auto">Auto (Device Adaptive)</option>
                  <option value="ultra">Ultra (Full WebGL2 RGB Chromatic Dispersion)</option>
                  <option value="balanced">Balanced (Mobile GPU Optimized)</option>
                  <option value="fallback-css">CSS Fallback Mode (Explicitly Non-Optical)</option>
                </select>
              </label>
              <LiquidGlassButton
                variant="glass"
                onClick={() => {
                  sessionStorage.clear();
                  setStatusMsg('Local application cache cleared cleanly (account & E2EE keys preserved).');
                }}
              >
                <RefreshCw size={15} /> Clear Local Cache
              </LiquidGlassButton>
            </>
          )}

          {tab === 'accessibility' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>Language & Accessibility</h2>
              <label style={{ display: 'flex', justifyContent: 'space-between', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                <span>Reduced Motion & Simplified Glass Reflections</span>
                <input
                  type="checkbox"
                  checked={settings.accessibility.reducedAnimations}
                  onChange={(e) => {
                    liquidGlassEngine.setReducedMotion(e.target.checked);
                    void saveSettingsPatch({
                      accessibility: { ...settings.accessibility, reducedAnimations: e.target.checked },
                    });
                  }}
                />
              </label>
              <label className="fz-label">
                Text Scale ({Math.round(settings.accessibility.textScale * 100)}%)
                <input
                  type="range"
                  min={0.85}
                  max={1.25}
                  step={0.05}
                  value={settings.accessibility.textScale}
                  onChange={(e) => {
                    const s = Number(e.target.value);
                    document.documentElement.style.setProperty('--fz-text-scale', String(s));
                    void saveSettingsPatch({ accessibility: { ...settings.accessibility, textScale: s } });
                  }}
                />
              </label>
            </>
          )}

          {tab === 'help' && (
            <>
              <h2 className="fz-display" style={{ margin: 0 }}>About FRENZO & Support</h2>
              <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
                FRENZO v1.0.0 — PLAY • CONNECT • WIN. Cross-platform real-time multiplayer gaming and encrypted communication across Android, Website, and Windows Desktop.
              </p>
              <div style={{ display: 'grid', gap: 8, fontSize: '0.9rem' }}>
                <div><strong>Security Policy:</strong> Scrypt password hashing, JWT session rotation, server-authoritative game state, and ECDH P-256 + AES-256-GCM optional E2EE.</div>
                <div><strong>Truth or Dare Safety:</strong> Curated age-appropriate prompts with mandatory skip/decline support.</div>
              </div>
            </>
          )}
        </LiquidGlassCard>
      </div>

      {/* Logout Confirmation Modal */}
      <LiquidGlassModal open={logoutModal} onClose={() => setLogoutModal(false)} title="Confirm Logout">
        <p style={{ color: 'var(--fz-text-muted)' }}>
          Logging out revokes your active session token without deleting your FRENZO account or coins.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <LiquidGlassButton variant="primary" onClick={() => handleLogout(false)}>
            Logout Current Device
          </LiquidGlassButton>
          <LiquidGlassButton variant="danger" onClick={() => handleLogout(true)}>
            Logout All Devices
          </LiquidGlassButton>
        </div>
      </LiquidGlassModal>

      {/* 5-Step Permanent Account Deletion Modal */}
      <LiquidGlassModal
        open={deleteStep > 0}
        onClose={() => { setDeleteStep(0); setDeleteErr(''); }}
        title="Permanent Account Deletion"
      >
        {deletedNotice ? (
          <div style={{ color: 'var(--fz-danger)', fontWeight: 600 }}>{deletedNotice}</div>
        ) : deleteStep === 1 ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ padding: 12, borderRadius: 12, border: '1px solid var(--fz-danger)', color: 'var(--fz-danger)' }}>
              <strong>Warning: Permanent Action</strong>
              <p style={{ margin: '6px 0 0', fontSize: '0.9rem' }}>
                Permanently deleting your FRENZO account is irreversible. All active sessions across Android, Web, and Windows will be revoked immediately and your profile anonymized. Rolling database backups purge within 30 days.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <LiquidGlassButton variant="danger" onClick={() => setDeleteStep(2)}>
                Continue to Verification
              </LiquidGlassButton>
              <LiquidGlassButton variant="glass" onClick={() => setDeleteStep(0)}>
                Cancel
              </LiquidGlassButton>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePermanentDeletion} style={{ display: 'grid', gap: 12 }}>
            <div>
              <label className="fz-label">Step 3: Enter Current Password</label>
              <input
                className="fz-input"
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                required
              />
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={deleteAck}
                onChange={(e) => setDeleteAck(e.target.checked)}
                required
              />
              <span>
                I understand that permanently deleting my FRENZO account will remove my account and eligible associated personal data.
              </span>
            </label>
            <div>
              <label className="fz-label">Step 5: Type exactly DELETE FRENZO ACCOUNT</label>
              <input
                className="fz-input fz-mono"
                value={deletePhrase}
                onChange={(e) => setDeletePhrase(e.target.value)}
                placeholder="DELETE FRENZO ACCOUNT"
                required
              />
            </div>
            {deleteErr && <div style={{ color: 'var(--fz-danger)', fontSize: '0.86rem' }}>{deleteErr}</div>}
            <LiquidGlassButton type="submit" variant="danger">
              Confirm Permanent Deletion
            </LiquidGlassButton>
          </form>
        )}
      </LiquidGlassModal>
    </div>
  );
}
