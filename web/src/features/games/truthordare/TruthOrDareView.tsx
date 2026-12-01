import React, { useEffect, useRef, useState } from 'react';
import { Dices, DoorOpen, LogOut, RotateCcw, Send, ShieldAlert, ShieldCheck, SkipForward, Sparkles } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../../components/liquid-glass/LiquidGlass';

interface TodState {
  playerA: { userId: string; name: string; avatarUrl: string | null };
  playerB: { userId: string; name: string; avatarUrl: string | null };
  round: number;
  phase?: 'idle' | 'victim_selected' | 'prompt_assigned';
  selectionMode: 'bottle' | 'dice' | 'dice_bottle';
  bottleAngleDeg: number;
  diceValues: [number, number];
  victimId?: string | null;
  selectorId?: string | null;
  selectedPlayerId: string | null;
  chosenType: 'truth' | 'dare' | null;
  chosenById?: string | null;
  currentPrompt: string | null;
  spinTimestamp?: number;
  history: Array<{ round: number; victimId?: string; playerId?: string; selectorId?: string; type: string; prompt: string; outcome: string }>;
  chat: Array<{ id: string; senderId: string; senderName: string; text: string; createdAt: number }>;
}

interface TruthOrDareViewProps {
  currentUserId: string;
  state: TodState;
  onAction: (action: string, data?: Record<string, unknown>) => void;
  onExitGame: () => void;
  onExitRoom: () => void;
}

export function TruthOrDareView({
  currentUserId,
  state,
  onAction,
  onExitGame,
  onExitRoom,
}: TruthOrDareViewProps) {
  const [nameA, setNameA] = useState(state.playerA.name);
  const [nameB, setNameB] = useState(state.playerB.name);
  const [chatText, setChatText] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setNameA(state.playerA.name);
    setNameB(state.playerB.name);
  }, [state.playerA.name, state.playerB.name]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.chat.length]);

  const victimId = state.victimId ?? state.selectedPlayerId;
  const selectorId =
    state.selectorId ??
    (victimId ? (victimId === state.playerA.userId ? state.playerB.userId : state.playerA.userId) : null);

  const isVictim = Boolean(victimId && victimId === currentUserId);
  const isOpponentSelector = Boolean(selectorId && selectorId === currentUserId);

  const getName = (uid: string | null) => {
    if (!uid) return '';
    if (uid === state.playerA.userId) return state.playerA.name;
    if (uid === state.playerB.userId) return state.playerB.name;
    return 'Player';
  };

  const victimName = getName(victimId);
  const selectorName = getName(selectorId);

  function submitChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatText.trim()) return;
    onAction('tod:chat', { text: chatText.trim() });
    setChatText('');
  }

  return (
    <div className="fz-tod-layout">
      <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 16, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span className="fz-pill">Round {state.round}</span>
          <span className="fz-pill">
            <ShieldCheck size={14} /> Safe & Optional Prompts
          </span>
        </div>

        {/* Editable player names */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            aria-label="Player A Name"
            className="fz-input"
            style={{ flex: 1, minWidth: 120 }}
            value={nameA}
            onChange={(e) => setNameA(e.target.value)}
          />
          <input
            aria-label="Player B Name"
            className="fz-input"
            style={{ flex: 1, minWidth: 120 }}
            value={nameB}
            onChange={(e) => setNameB(e.target.value)}
          />
          <LiquidGlassButton
            size="sm"
            variant="glass"
            onClick={() => onAction('tod:set_names', { nameA, nameB })}
          >
            Update Names
          </LiquidGlassButton>
        </div>

        {/* Opposite seating stage + Center Dice & Spinning Bottle */}
        <div className="fz-bottle-stage" style={{ borderRadius: 18, border: '1px solid var(--fz-border)', background: 'var(--fz-surface)' }}>
          {/* Player A (Left) */}
          <div
            data-testid="tod-seat-a"
            className="fz-tod-seat"
            style={{
              textAlign: 'center',
              padding: 12,
              borderRadius: 16,
              border: victimId === state.playerA.userId ? '2px solid var(--fz-danger)' : selectorId === state.playerA.userId ? '2px solid var(--fz-primary)' : '1px solid var(--fz-border)',
              background: victimId === state.playerA.userId ? 'rgba(251,113,133,0.18)' : selectorId === state.playerA.userId ? 'rgba(242,190,73,0.12)' : 'transparent',
              boxShadow: victimId === state.playerA.userId ? '0 0 24px rgba(251,113,133,0.28)' : 'none',
              transition: 'all 240ms ease',
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                margin: '0 auto 6px',
                borderRadius: '50%',
                background: 'var(--fz-secondary)',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 700,
              }}
            >
              {state.playerA.name.slice(0, 2).toUpperCase()}
            </div>
            <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.playerA.name}</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--fz-text-muted)' }}>Left Seat</div>
            {victimId === state.playerA.userId && (
              <div className="fz-pill" style={{ marginTop: 6, borderColor: 'var(--fz-danger)', color: 'var(--fz-danger)', fontSize: '0.7rem' }}>
                VICTIM
              </div>
            )}
            {selectorId === state.playerA.userId && (
              <div className="fz-pill" style={{ marginTop: 6, borderColor: 'var(--fz-primary)', color: 'var(--fz-primary)', fontSize: '0.7rem' }}>
                CHOOSER
              </div>
            )}
          </div>

          {/* Center Dice + Realistic 3D Spinning Bottle */}
          <div style={{ textAlign: 'center', display: 'grid', gap: 10, justifyItems: 'center' }}>
            <div
              className="fz-bottle-spinner"
              style={{ transform: `rotate(${state.bottleAngleDeg}deg)` }}
              aria-label="Spinning Truth or Dare Bottle"
              data-testid="tod-bottle-spinner"
            >
              <RealisticBottleSvg />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              {state.diceValues.map((d, i) => (
                <div
                  key={i}
                  className="fz-mono"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    border: '1px solid var(--fz-primary)',
                    background: 'var(--fz-surface-strong)',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: '1.1rem',
                    fontWeight: 700,
                  }}
                >
                  {d}
                </div>
              ))}
            </div>
          </div>

          {/* Player B (Right) */}
          <div
            data-testid="tod-seat-b"
            className="fz-tod-seat"
            style={{
              textAlign: 'center',
              padding: 12,
              borderRadius: 16,
              border: victimId === state.playerB.userId ? '2px solid var(--fz-danger)' : selectorId === state.playerB.userId ? '2px solid var(--fz-primary)' : '1px solid var(--fz-border)',
              background: victimId === state.playerB.userId ? 'rgba(251,113,133,0.18)' : selectorId === state.playerB.userId ? 'rgba(242,190,73,0.12)' : 'transparent',
              boxShadow: victimId === state.playerB.userId ? '0 0 24px rgba(251,113,133,0.28)' : 'none',
              transition: 'all 240ms ease',
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                margin: '0 auto 6px',
                borderRadius: '50%',
                background: 'var(--fz-accent)',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 700,
              }}
            >
              {state.playerB.name.slice(0, 2).toUpperCase()}
            </div>
            <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.playerB.name}</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--fz-text-muted)' }}>Right Seat</div>
            {victimId === state.playerB.userId && (
              <div className="fz-pill" style={{ marginTop: 6, borderColor: 'var(--fz-danger)', color: 'var(--fz-danger)', fontSize: '0.7rem' }}>
                VICTIM
              </div>
            )}
            {selectorId === state.playerB.userId && (
              <div className="fz-pill" style={{ marginTop: 6, borderColor: 'var(--fz-primary)', color: 'var(--fz-primary)', fontSize: '0.7rem' }}>
                CHOOSER
              </div>
            )}
          </div>
        </div>

        {/* Phase 1: Idle -> Roll Dice & Spin Bottle */}
        {!victimId && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <LiquidGlassButton
              variant="primary"
              style={{ flex: 1 }}
              data-testid="tod-roll-spin"
              onClick={() => onAction('tod:spin', { mode: 'dice_bottle' })}
            >
              <Dices size={16} /> Roll Dice &amp; Spin Bottle
            </LiquidGlassButton>
            <LiquidGlassButton
              variant="secondary"
              style={{ flex: 1 }}
              onClick={() => onAction('tod:spin', { mode: 'bottle' })}
            >
              <Sparkles size={16} /> Spin Bottle
            </LiquidGlassButton>
          </div>
        )}

        {/* Phase 2: Victim selected -> ONLY Opponent chooses Truth or Dare */}
        {victimId && !state.chosenType && (
          <div
            style={{
              padding: 16,
              borderRadius: 16,
              border: `1px solid ${isOpponentSelector ? 'var(--fz-primary)' : 'var(--fz-danger)'}`,
              background: isOpponentSelector ? 'rgba(242,190,73,0.10)' : 'rgba(251,113,133,0.10)',
              textAlign: 'center',
              display: 'grid',
              gap: 12,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>
              <ShieldAlert size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Victim: <span style={{ color: 'var(--fz-danger)' }}>{victimName}</span>
            </div>

            {isOpponentSelector ? (
              <>
                <div style={{ fontWeight: 700, color: 'var(--fz-primary)' }}>
                  Choose Truth or Dare for your opponent!
                </div>
                <div style={{ display: 'flex', gap: 12 }}>
                  <LiquidGlassButton
                    variant="secondary"
                    style={{ flex: 1 }}
                    data-testid="tod-choose-truth"
                    onClick={() => onAction('tod:choose', { choice: 'truth' })}
                  >
                    TRUTH
                  </LiquidGlassButton>
                  <LiquidGlassButton
                    variant="primary"
                    style={{ flex: 1 }}
                    data-testid="tod-choose-dare"
                    onClick={() => onAction('tod:choose', { choice: 'dare' })}
                  >
                    DARE
                  </LiquidGlassButton>
                </div>
              </>
            ) : (
              <div style={{ color: 'var(--fz-text-muted)', fontWeight: 600 }}>
                You are the Victim! Waiting for <strong>{selectorName}</strong> to choose Truth or Dare for you...
              </div>
            )}
          </div>
        )}

        {/* Phase 3: Opponent selected Truth or Dare -> Display Result & Prompt */}
        {victimId && state.chosenType && state.currentPrompt && (
          <div
            style={{
              padding: 16,
              borderRadius: 16,
              border: '1px solid var(--fz-primary)',
              background: 'rgba(242,190,73,0.12)',
              display: 'grid',
              gap: 10,
            }}
          >
            {isVictim ? (
              <>
                <div
                  className="fz-display"
                  style={{ fontSize: '1.3rem', fontWeight: 700, color: 'var(--fz-primary)' }}
                >
                  {state.chosenType === 'truth'
                    ? 'YOUR OPPONENT SELECTED TRUTH FOR YOU!'
                    : 'YOUR OPPONENT SELECTED DARE FOR YOU!'}
                </div>
                <div style={{ fontWeight: 600 }}>
                  {state.chosenType === 'truth'
                    ? 'You must answer a Truth question.'
                    : 'You must complete a Dare challenge.'}
                </div>
              </>
            ) : (
              <div className="fz-display" style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--fz-primary)' }}>
                You selected {state.chosenType.toUpperCase()} for {victimName}!
              </div>
            )}

            <div style={{ fontSize: '0.82rem', color: 'var(--fz-text-muted)' }}>
              Selected by <strong>{selectorName}</strong> • Victim: <strong>{victimName}</strong>
            </div>

            <div style={{ fontSize: '1.08rem', fontWeight: 600, padding: '10px 12px', borderRadius: 12, background: 'var(--fz-surface-strong)' }}>
              {state.currentPrompt}
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <LiquidGlassButton variant="primary" size="sm" onClick={() => onAction('tod:complete_round', { outcome: 'completed' })}>
                Mark Completed (Next Round)
              </LiquidGlassButton>
              <LiquidGlassButton variant="glass" size="sm" onClick={() => onAction('tod:complete_round', { outcome: 'skipped' })}>
                <SkipForward size={14} /> Skip / Decline
              </LiquidGlassButton>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <LiquidGlassButton variant="glass" size="sm" onClick={() => onAction('tod:restart')}>
            <RotateCcw size={14} /> Restart
          </LiquidGlassButton>
          <LiquidGlassButton variant="glass" size="sm" onClick={onExitGame}>
            <LogOut size={14} /> Exit Game (Stay in Room)
          </LiquidGlassButton>
          <LiquidGlassButton variant="danger" size="sm" onClick={onExitRoom}>
            <DoorOpen size={14} /> Exit Room
          </LiquidGlassButton>
        </div>
      </LiquidGlassCard>

      {/* Dedicated Real-Time Private In-Game Chat Panel */}
      <LiquidGlassCard className="fz-card-pad fz-tod-chat">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 className="fz-display" style={{ margin: 0, fontSize: '1.3rem' }}>
            In-Game Private Chat
          </h3>
          <span className="fz-pill">Room Members Only</span>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
          {state.chat.length === 0 && (
            <p style={{ color: 'var(--fz-text-muted)', fontSize: '0.9rem' }}>
              Send a message to coordinate your Truth or Dare round in real time.
            </p>
          )}
          {state.chat.map((m) => {
            const mine = m.senderId === currentUserId;
            return (
              <div key={m.id} className={`fz-msg-bubble ${mine ? 'mine' : 'theirs'}`}>
                <div style={{ fontSize: '0.75rem', color: 'var(--fz-text-muted)', marginBottom: 2 }}>
                  {m.senderName} • {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
                <div>{m.text}</div>
              </div>
            );
          })}
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={submitChat} style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <input
            className="fz-input"
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            placeholder="Message your opponent..."
          />
          <LiquidGlassButton type="submit" variant="primary" aria-label="Send in-game message">
            <Send size={16} />
          </LiquidGlassButton>
        </form>
      </LiquidGlassCard>
    </div>
  );
}

/**
 * Physically proportioned 3D-shaded glass bottle SVG centered on its rotation axis.
 * Cap points strictly UP at 0deg so 270deg points Left (Player A) and 90deg points Right (Player B).
 */
function RealisticBottleSvg() {
  return (
    <svg
      viewBox="0 0 80 144"
      role="img"
      aria-label="3D Glass Bottle"
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        maxHeight: '100%',
        filter: 'drop-shadow(0 10px 16px rgba(0, 0, 0, 0.58))',
      }}
    >
      <defs>
        <linearGradient id="fz-bottle-glass" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#1e2a48" stopOpacity="0.95" />
          <stop offset="22%" stopColor="#5b8cff" stopOpacity="0.62" />
          <stop offset="48%" stopColor="#141e38" stopOpacity="0.88" />
          <stop offset="78%" stopColor="#8f4dff" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#0f1528" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id="fz-bottle-liquid" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#3b9eff" stopOpacity="0.82" />
          <stop offset="55%" stopColor="#7c3aed" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#4c1d95" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id="fz-bottle-cap" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#8a6116" />
          <stop offset="30%" stopColor="#ffd76a" />
          <stop offset="60%" stopColor="#d99d2b" />
          <stop offset="85%" stopColor="#ffea9c" />
          <stop offset="100%" stopColor="#734f10" />
        </linearGradient>
        <linearGradient id="fz-bottle-spec" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
          <stop offset="50%" stopColor="#ffffff" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.45" />
        </linearGradient>
      </defs>

      {/* Outer glass silhouette */}
      <path
        d="M33 16 L47 16 L47 26 C47 36, 48 45, 55 54 C61 62, 62 69, 62 80 L62 124 C62 132, 56 137, 48 137 L32 137 C24 137, 18 132, 18 124 L18 80 C18 69, 19 62, 25 54 C32 45, 33 36, 33 26 Z"
        fill="url(#fz-bottle-glass)"
        stroke="rgba(255,255,255,0.42)"
        strokeWidth="1.2"
      />

      {/* Inner liquid fill */}
      <path
        d="M21 82 C27 79, 53 85, 59 82 L59 123 C59 129, 54 133, 47 133 L33 133 C26 133, 21 129, 21 123 Z"
        fill="url(#fz-bottle-liquid)"
      />
      {/* Liquid surface meniscus */}
      <ellipse cx="40" cy="82" rx="19" ry="3.2" fill="rgba(165, 216, 255, 0.55)" />

      {/* Center gold emblem label band */}
      <rect
        x="21.5"
        y="92"
        width="37"
        height="22"
        rx="4"
        fill="rgba(10, 14, 24, 0.72)"
        stroke="rgba(242, 190, 73, 0.72)"
        strokeWidth="0.9"
      />
      <circle cx="40" cy="103" r="4.5" fill="none" stroke="#f2be49" strokeWidth="1.3" />
      <polygon points="39,100.5 43,103 39,105.5" fill="#f2be49" />

      {/* Specular 3D cylindrical glass reflections */}
      <path
        d="M24 62 C22 68, 22 76, 22 86 L22 124 C22 127, 23 129, 25 130"
        fill="none"
        stroke="url(#fz-bottle-spec)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M55 64 C57 70, 57 77, 57 86 L57 122"
        fill="none"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M35 28 L35 44 C35 49, 31 54, 28 58"
        fill="none"
        stroke="rgba(255,255,255,0.52)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* Base punt shadow */}
      <ellipse cx="40" cy="133.5" rx="14" ry="2.2" fill="rgba(5, 8, 16, 0.65)" />

      {/* Metallic gold lip collar & cap pointer */}
      <rect x="30.5" y="18" width="19" height="4.5" rx="2" fill="url(#fz-bottle-cap)" />
      <rect
        x="32"
        y="5"
        width="16"
        height="13.5"
        rx="3"
        fill="url(#fz-bottle-cap)"
        stroke="rgba(255,248,215,0.65)"
        strokeWidth="0.8"
      />
      <line x1="35" y1="7" x2="35" y2="17" stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
