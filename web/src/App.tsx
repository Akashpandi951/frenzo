import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Coins,
  Download,
  Gamepad2,
  Menu,
  MessageSquare,
  Settings,
  User,
  Users,
} from 'lucide-react';
import {
  LiquidGlassButton,
  LiquidGlassCanvas,
  LiquidGlassCard,
  LiquidGlassDashboard,
  LiquidGlassModal,
  LiquidGlassNavbar,
  LiquidGlassNavigation,
  LiquidGlassSidebar,
} from './components/liquid-glass/LiquidGlass';
import {
  analyzeBrandImageHue,
  applyPaletteToDocument,
  generateOptimalPalette,
  type GeneratedThemePalette,
  type PaletteMood,
} from './presets/aiColourEngine';
import { liquidGlassEngine } from './engines/liquid-glass/LiquidGlassEngine';
import { apiRequest, loadTokens, saveTokens } from './services/api';
import type { UserProfile } from './types/frenzo';
import { AuthScreen } from './features/auth/AuthScreen';

const OnlineRoomArena = lazy(() => import('./features/rooms/OnlineRoomArena').then((m) => ({ default: m.OnlineRoomArena })));
const ChessView = lazy(() => import('./features/games/chess/ChessView').then((m) => ({ default: m.ChessView })));
const TicTacToeView = lazy(() => import('./features/games/tictactoe/TicTacToeView').then((m) => ({ default: m.TicTacToeView })));
const MessagingCenter = lazy(() => import('./features/messaging/MessagingCenter').then((m) => ({ default: m.MessagingCenter })));
const ProfileView = lazy(() => import('./features/profile/ProfileView').then((m) => ({ default: m.ProfileView })));
const SettingsView = lazy(() => import('./features/settings/SettingsView').then((m) => ({ default: m.SettingsView })));
const DownloadCenterView = lazy(() => import('./features/downloads/DownloadCenterView').then((m) => ({ default: m.DownloadCenterView })));
const MonitoringView = lazy(() => import('./features/monitoring/MonitoringView').then((m) => ({ default: m.MonitoringView })));

type Section = 'online' | 'offline' | 'messages' | 'friends' | 'profile' | 'settings' | 'downloads' | 'monitoring';

const PALETTE_STORAGE_KEY = 'frenzo_ai_palette_pref';

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [section, setSection] = useState<Section>('online');
  const [guestDownloads, setGuestDownloads] = useState(false);
  const [guestOffline, setGuestOffline] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [offlineGame, setOfflineGame] = useState<'none' | 'chess' | 'tictactoe'>('none');
  const [friendsData, setFriendsData] = useState<Array<Record<string, any>>>([]);
  const [onlineDirectory, setOnlineDirectory] = useState<Array<Record<string, any>>>([]);

  const [palette, setPalette] = useState<GeneratedThemePalette>(() => {
    try {
      const saved = localStorage.getItem(PALETTE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { mood: PaletteMood; mode: 'dark' | 'light'; hue?: number };
        return generateOptimalPalette(parsed.mood, parsed.mode, parsed.hue);
      }
    } catch {
      // ignore
    }
    return generateOptimalPalette('luxury-obsidian', 'dark', 82);
  });

  // Apply AI OKLCH Palette to DOM + WebGL2 Liquid Glass shader uniforms
  useEffect(() => {
    applyPaletteToDocument(palette);
    liquidGlassEngine.applyPalette(palette);
  }, [palette]);

  // On initial boot, run AI Logo Colour Analysis once if no custom mood saved
  useEffect(() => {
    if (!localStorage.getItem(PALETTE_STORAGE_KEY)) {
      void analyzeBrandImageHue('/assets/frenzo/frenzo-emblem.png').then((hue) => {
        const next = generateOptimalPalette('luxury-obsidian', 'dark', hue);
        setPalette(next);
      });
    }
  }, []);

  // Restore session
  useEffect(() => {
    const tokens = loadTokens();
    if (!tokens?.accessToken) {
      setBooting(false);
      return;
    }
    void apiRequest<UserProfile>('/api/v1/profile/me')
      .then((profile) => {
        setUser(profile);
        const appSet = profile.settings.appearance;
        if (appSet?.aiPaletteMood) {
          const mode =
            appSet.themeMode === 'system'
              ? window.matchMedia('(prefers-color-scheme: light)').matches
                ? 'light'
                : 'dark'
              : appSet.themeMode;
          setPalette(generateOptimalPalette(appSet.aiPaletteMood as PaletteMood, mode));
        }
        liquidGlassEngine.setQualityTier(profile.settings.device.glassQualityTier);
        liquidGlassEngine.setReducedMotion(profile.settings.accessibility.reducedAnimations);
      })
      .catch(() => saveTokens(null))
      .finally(() => setBooting(false));
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const profile = await apiRequest<UserProfile>('/api/v1/profile/me');
      setUser(profile);
    } catch {
      // ignore
    }
  }, []);

  async function loadFriendsAndDirectory() {
    try {
      const [f, u] = await Promise.all([
        apiRequest<{ friends: Array<Record<string, any>> }>('/api/v1/friends'),
        apiRequest<{ users: Array<Record<string, any>> }>('/api/v1/users/search?q='),
      ]);
      setFriendsData(f.friends);
      setOnlineDirectory(u.users);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (user && section === 'friends') {
      void loadFriendsAndDirectory();
    }
  }, [user, section]);

  async function handlePaletteChange(mood: PaletteMood, mode: 'dark' | 'light', adaptLogoHue = false) {
    let hue: number | undefined;
    if (adaptLogoHue) {
      hue = await analyzeBrandImageHue('/assets/frenzo/frenzo-emblem.png');
    }
    const next = generateOptimalPalette(mood, mode, hue);
    setPalette(next);
    localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify({ mood, mode, hue }));
    if (user) {
      void apiRequest('/api/v1/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          appearance: { ...user.settings.appearance, aiPaletteMood: mood, themeMode: mode },
        }),
      }).catch(() => {});
    }
  }

  const navItems: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
    { id: 'online', label: 'Online', icon: <Gamepad2 size={18} /> },
    { id: 'offline', label: 'Offline', icon: <Bot size={18} /> },
    { id: 'messages', label: 'Messages', icon: <MessageSquare size={18} /> },
    { id: 'friends', label: 'Friends', icon: <Users size={18} /> },
    { id: 'profile', label: 'Profile', icon: <User size={18} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={18} /> },
    { id: 'downloads', label: 'Download Apps', icon: <Download size={18} /> },
    { id: 'monitoring', label: 'Servers', icon: <Activity size={18} /> },
  ];

  const renderOfflineArena = (playerId: string, withRewards: boolean) => (
    <Suspense fallback={<LiquidGlassCard className="fz-card-pad">Loading offline AI game engine...</LiquidGlassCard>}>
      {offlineGame === 'chess' ? (
        <ChessView
          mode="offline"
          currentUserId={playerId}
          onExitGame={() => setOfflineGame('none')}
          onBalanceUpdated={withRewards ? () => void refreshUser() : undefined}
        />
      ) : offlineGame === 'tictactoe' ? (
        <TicTacToeView
          mode="offline"
          currentUserId={playerId}
          onExitGame={() => setOfflineGame('none')}
          onBalanceUpdated={withRewards ? () => void refreshUser() : undefined}
        />
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div>
            <h1 className="fz-display" style={{ margin: 0, fontSize: '2rem' }}>Offline AI Arena</h1>
            <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
              Practice Chess and Tic-Tac-Toe immediately against built-in multi-difficulty AI engines.
            </p>
          </div>
          <div className="fz-grid-2">
            <LiquidGlassCard className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 12 }}>
              <img src="/assets/frenzo/symbol-chess.png" alt="Offline Chess" style={{ width: 64, height: 64 }} />
              <h2 className="fz-display" style={{ margin: 0 }}>Chess vs AI</h2>
              <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
                Beginner, Intermediate, and Advanced (3-ply Alpha-Beta Minimax) AI levels.
              </p>
              <LiquidGlassButton variant="primary" onClick={() => setOfflineGame('chess')}>
                Play Chess Offline
              </LiquidGlassButton>
            </LiquidGlassCard>

            <LiquidGlassCard className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 12 }}>
              <img src="/assets/frenzo/symbol-tictactoe.png" alt="Offline Tic Tac Toe" style={{ width: 64, height: 64 }} />
              <h2 className="fz-display" style={{ margin: 0 }}>Tic-Tac-Toe vs AI</h2>
              <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
                Easy, Medium, and unbeatable Hard Minimax AI opponent.
              </p>
              <LiquidGlassButton variant="secondary" onClick={() => setOfflineGame('tictactoe')}>
                Play Tic-Tac-Toe Offline
              </LiquidGlassButton>
            </LiquidGlassCard>
          </div>
        </div>
      )}
    </Suspense>
  );

  return (
    <>
      <LiquidGlassCanvas />
      <div className="fz-app-layer">
        {booting ? (
          <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
            <img src="/assets/frenzo/frenzo-emblem.png" alt="FRENZO Loading" style={{ width: 220 }} />
          </div>
        ) : !user ? (
          guestDownloads ? (
            <div style={{ maxWidth: 1120, margin: '0 auto', padding: 24, display: 'grid', gap: 18 }}>
              <LiquidGlassButton variant="glass" style={{ width: 'fit-content' }} onClick={() => setGuestDownloads(false)}>
                ← Back to Login
              </LiquidGlassButton>
              <Suspense fallback={<LiquidGlassCard className="fz-card-pad">Loading Download Center...</LiquidGlassCard>}>
                <DownloadCenterView />
              </Suspense>
            </div>
          ) : guestOffline ? (
            <div style={{ maxWidth: 1120, margin: '0 auto', padding: 24, display: 'grid', gap: 18 }}>
              <LiquidGlassButton
                variant="glass"
                style={{ width: 'fit-content' }}
                onClick={() => {
                  setGuestOffline(false);
                  setOfflineGame('none');
                }}
              >
                ← Back to Login
              </LiquidGlassButton>
              {renderOfflineArena('guest-offline', false)}
            </div>
          ) : (
            <AuthScreen
              onAuthenticated={(u) => {
                setGuestOffline(false);
                setGuestDownloads(false);
                setUser(u);
              }}
              onOpenDownloads={() => setGuestDownloads(true)}
              onOpenOffline={() => {
                setOfflineGame('none');
                setGuestOffline(true);
              }}
            />
          )
        ) : (
          <LiquidGlassDashboard>
            {/* Desktop Sidebar */}
            <LiquidGlassSidebar className="fz-sidebar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
                <img src="/assets/frenzo/icon-192.png" alt="FRENZO" style={{ width: 42, height: 42, borderRadius: 12 }} />
                <div>
                  <div className="fz-display" style={{ fontSize: '1.45rem', fontWeight: 700, lineHeight: 1 }}>FRENZO</div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--fz-primary)', letterSpacing: '0.12em' }}>PLAY • CONNECT • WIN</div>
                </div>
              </div>

              <div style={{ display: 'grid', gap: 6, flex: 1, alignContent: 'start' }}>
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`fz-nav-item ${section === item.id ? 'active' : ''}`}
                    onClick={() => { setSection(item.id); setOfflineGame('none'); }}
                  >
                    {item.icon} {item.label}
                  </button>
                ))}
              </div>

              <div style={{ paddingTop: 12, borderTop: '1px solid var(--fz-border)', fontSize: '0.82rem' }}>
                <div style={{ fontWeight: 700 }}>{user.displayName}</div>
                <div className="fz-mono" style={{ color: 'var(--fz-text-muted)', fontSize: '0.75rem' }}>{user.playerId}</div>
                <div className="fz-mono" style={{ color: 'var(--fz-primary)', fontWeight: 700, marginTop: 4 }}>
                  <Coins size={13} style={{ verticalAlign: 'middle' }} /> {user.coins} Coins
                </div>
              </div>
            </LiquidGlassSidebar>

            {/* Main Content Area */}
            <main style={{ display: 'grid', gap: 16, alignContent: 'start', minWidth: 0 }}>
              <LiquidGlassNavbar style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 18px', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <img src="/assets/frenzo/icon-192.png" alt="" style={{ width: 32, height: 32, borderRadius: 8 }} />
                  <strong className="fz-display" style={{ fontSize: '1.25rem' }}>
                    {navItems.find((n) => n.id === section)?.label}
                  </strong>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span className="fz-pill fz-mono">
                    <Coins size={13} color="var(--fz-primary)" /> {user.coins}
                  </span>
                  <span className="fz-pill fz-mono">{user.playerId}</span>
                </div>
              </LiquidGlassNavbar>

              <Suspense fallback={<LiquidGlassCard className="fz-card-pad">Loading view...</LiquidGlassCard>}>
                {section === 'online' && <OnlineRoomArena user={user} onBalanceUpdated={() => void refreshUser()} />}

                {section === 'offline' && renderOfflineArena(user.id, true)}

                {section === 'messages' && <MessagingCenter user={user} />}

                {section === 'friends' && (
                  <div style={{ display: 'grid', gap: 18 }}>
                    <h1 className="fz-display" style={{ margin: 0, fontSize: '2rem' }}>Friends & Online Players</h1>
                    <div className="fz-grid-2">
                      <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 10 }}>
                        <h2 className="fz-display" style={{ margin: 0 }}>Your Friends & Requests</h2>
                        {friendsData.length === 0 && <p style={{ color: 'var(--fz-text-muted)' }}>No friends added yet.</p>}
                        {friendsData.map((f) => (
                          <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                            <div>
                              <strong>{f.display_name}</strong>
                              <div className="fz-mono" style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>
                                @{f.username} • {f.online_status}
                              </div>
                            </div>
                            {f.status === 'pending' && f.addressee_id === user.id ? (
                              <div style={{ display: 'flex', gap: 6 }}>
                                <LiquidGlassButton size="sm" variant="primary" onClick={() => void apiRequest(`/api/v1/friends/${f.id}/respond`, { method: 'POST', body: JSON.stringify({ action: 'accept' }) }).then(loadFriendsAndDirectory)}>Accept</LiquidGlassButton>
                                <LiquidGlassButton size="sm" variant="danger" onClick={() => void apiRequest(`/api/v1/friends/${f.id}/respond`, { method: 'POST', body: JSON.stringify({ action: 'decline' }) }).then(loadFriendsAndDirectory)}>Decline</LiquidGlassButton>
                              </div>
                            ) : (
                              <span className="fz-pill">{f.status}</span>
                            )}
                          </div>
                        ))}
                      </LiquidGlassCard>

                      <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 10 }}>
                        <h2 className="fz-display" style={{ margin: 0 }}>Active FRENZO Players</h2>
                        {onlineDirectory.map((p) => (
                          <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                            <div>
                              <strong>{p.display_name}</strong>
                              <div className="fz-mono" style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>
                                {p.player_id} • {p.online_status}
                              </div>
                            </div>
                            <LiquidGlassButton
                              size="sm"
                              variant="glass"
                              onClick={() =>
                                void apiRequest('/api/v1/friends/request', {
                                  method: 'POST',
                                  body: JSON.stringify({ userId: p.id }),
                                }).then(loadFriendsAndDirectory)
                              }
                            >
                              Add Friend
                            </LiquidGlassButton>
                          </div>
                        ))}
                      </LiquidGlassCard>
                    </div>
                  </div>
                )}

                {section === 'profile' && <ProfileView user={user} onUserUpdated={setUser} />}
                {section === 'settings' && (
                  <SettingsView
                    user={user}
                    activePalette={palette}
                    onPaletteChange={(m, mode, adapt) => void handlePaletteChange(m, mode, adapt)}
                    onUserUpdated={setUser}
                    onLoggedOut={() => {
                      setUser(null);
                      setSection('online');
                      setOfflineGame('none');
                    }}
                  />
                )}
                {section === 'downloads' && <DownloadCenterView />}
                {section === 'monitoring' && <MonitoringView />}
              </Suspense>
            </main>

            {/* Mobile Bottom Navigation (Primary 5 tabs + More Drawer for Profile, Settings, Downloads, Servers) */}
            <LiquidGlassNavigation className="fz-mobile-nav">
              {navItems.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  onClick={() => { setSection(item.id); setOfflineGame('none'); }}
                  style={{
                    background: section === item.id ? 'var(--fz-primary)' : 'transparent',
                    color: section === item.id ? 'var(--fz-primary-ink)' : 'var(--fz-text)',
                    border: 'none',
                    borderRadius: 12,
                    padding: '9px 10px',
                    cursor: 'pointer',
                    display: 'grid',
                    placeItems: 'center',
                    minWidth: 42,
                    minHeight: 42,
                  }}
                >
                  {item.icon}
                </button>
              ))}
              <button
                type="button"
                aria-label="More Navigation Options"
                onClick={() => setMobileMoreOpen(true)}
                style={{
                  background: ['settings', 'downloads', 'monitoring'].includes(section) ? 'var(--fz-primary)' : 'transparent',
                  color: ['settings', 'downloads', 'monitoring'].includes(section) ? 'var(--fz-primary-ink)' : 'var(--fz-text)',
                  border: 'none',
                  borderRadius: 12,
                  padding: '9px 10px',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  minWidth: 42,
                  minHeight: 42,
                }}
              >
                <Menu size={18} />
              </button>
            </LiquidGlassNavigation>

            <LiquidGlassModal open={mobileMoreOpen} onClose={() => setMobileMoreOpen(false)} title="FRENZO Menu">
              <div style={{ display: 'grid', gap: 8 }}>
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`fz-nav-item ${section === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setSection(item.id);
                      setOfflineGame('none');
                      setMobileMoreOpen(false);
                    }}
                  >
                    {item.icon} {item.label}
                  </button>
                ))}
              </div>
            </LiquidGlassModal>
          </LiquidGlassDashboard>
        )}
      </div>
    </>
  );
}

export default App;
