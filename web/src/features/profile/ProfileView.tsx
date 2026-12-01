import React, { useEffect, useState } from 'react';
import { Award, Coins, Copy, Gamepad2, Save, Trophy } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../components/liquid-glass/LiquidGlass';
import { apiRequest } from '../../services/api';
import type { UserProfile } from '../../types/frenzo';

interface CoinTx {
  id: string;
  amount: number;
  balance_after: number;
  reason: string;
  created_at: number;
}

interface ProfileViewProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
}

export function ProfileView({ user, onUserUpdated }: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [history, setHistory] = useState<CoinTx[]>([]);

  useEffect(() => {
    void apiRequest<{ balance: number; history: CoinTx[] }>('/api/v1/coins')
      .then((res) => setHistory(res.history))
      .catch(() => {});
  }, [user.coins]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    try {
      const updated = await apiRequest<UserProfile>('/api/v1/profile/me', {
        method: 'PATCH',
        body: JSON.stringify({ displayName, bio }),
      });
      onUserUpdated(updated);
      setMsg('Profile updated.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <LiquidGlassCard className="fz-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: '22px',
              background: 'linear-gradient(135deg, var(--fz-primary), var(--fz-accent))',
              color: 'var(--fz-primary-ink)',
              display: 'grid',
              placeItems: 'center',
              fontSize: '1.8rem',
              fontWeight: 800,
            }}
          >
            {user.displayName.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <h1 className="fz-display" style={{ margin: 0, fontSize: '1.9rem' }}>{user.displayName}</h1>
            <div className="fz-mono" style={{ color: 'var(--fz-text-muted)', fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              @{user.username} • {user.playerId}
              <button
                type="button"
                className="fz-icon-btn"
                style={{ width: 28, height: 28 }}
                aria-label="Copy Player ID"
                onClick={() => void navigator.clipboard?.writeText(user.playerId)}
              >
                <Copy size={13} />
              </button>
            </div>
            <div style={{ marginTop: 6, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="fz-pill" style={{ color: 'var(--fz-success)' }}>Status: Online</span>
              {user.e2eeKeyFingerprint && (
                <span className="fz-pill fz-mono">E2EE Key: {user.e2eeKeyFingerprint.slice(0, 9)}...</span>
              )}
            </div>
          </div>
        </div>

        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--fz-text-muted)' }}>VIRTUAL FRENZO COINS</div>
          <div className="fz-display fz-mono" style={{ fontSize: '2.2rem', fontWeight: 700, color: 'var(--fz-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Coins size={26} /> {user.coins}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--fz-text-muted)' }}>Server-validated points (no real money)</div>
        </div>
      </LiquidGlassCard>

      <div className="fz-grid-4">
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label"><Gamepad2 size={14} /> Total Games</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700 }}>{user.stats.totalGames}</div>
        </LiquidGlassCard>
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label"><Trophy size={14} /> Wins</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--fz-success)' }}>{user.stats.wins}</div>
        </LiquidGlassCard>
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label">Losses</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--fz-danger)' }}>{user.stats.losses}</div>
        </LiquidGlassCard>
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label"><Award size={14} /> Draws</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--fz-secondary)' }}>{user.stats.draws}</div>
        </LiquidGlassCard>
      </div>

      <div className="fz-grid-2">
        <LiquidGlassCard className="fz-card-pad">
          <h2 className="fz-display" style={{ marginTop: 0 }}>Edit Profile</h2>
          <form onSubmit={saveProfile} style={{ display: 'grid', gap: 12 }}>
            <div>
              <label className="fz-label">Display Name</label>
              <input className="fz-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
            </div>
            <div>
              <label className="fz-label">Bio</label>
              <textarea className="fz-textarea" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
            </div>
            {msg && <div style={{ color: 'var(--fz-primary)', fontSize: '0.88rem' }}>{msg}</div>}
            <LiquidGlassButton type="submit" variant="primary" disabled={saving}>
              <Save size={16} /> {saving ? 'Saving...' : 'Save Profile'}
            </LiquidGlassButton>
          </form>
        </LiquidGlassCard>

        <LiquidGlassCard className="fz-card-pad">
          <h2 className="fz-display" style={{ marginTop: 0 }}>Coin Ledger History</h2>
          <div style={{ display: 'grid', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
            {history.map((tx) => (
              <div
                key={tx.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  borderRadius: 12,
                  border: '1px solid var(--fz-border)',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>{tx.reason}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--fz-text-muted)' }}>
                    {new Date(tx.created_at).toLocaleString()}
                  </div>
                </div>
                <div className="fz-mono" style={{ fontWeight: 700, color: tx.amount >= 0 ? 'var(--fz-success)' : 'var(--fz-danger)' }}>
                  {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                </div>
              </div>
            ))}
          </div>
        </LiquidGlassCard>
      </div>
    </div>
  );
}
