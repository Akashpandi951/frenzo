import React, { useEffect, useMemo, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { Flag, LogOut, Maximize2, Minimize2, RotateCcw, DoorOpen } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../../components/liquid-glass/LiquidGlass';
import { chooseChessAiMove, type ChessDifficulty } from '../../../services/offlineAi';
import { apiRequest } from '../../../services/api';
import { notifyNativeFullscreen } from '../../../utils/nativeBridge';

const PIECE_UNICODE: Record<string, string> = {
  wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕', wk: '♔',
  bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛', bk: '♚',
};

interface OnlineChessState {
  fen: string;
  turn: 'w' | 'b';
  whitePlayerId: string;
  blackPlayerId: string;
  whiteTimeMs: number;
  blackTimeMs: number;
  lastMoveAt: number;
  moves: Array<{ san: string; from: string; to: string; by: string }>;
  inCheck: boolean;
  result: null | { winnerId: string | null; reason: string; isDraw: boolean };
  rematchRequestedBy?: string[];
}

interface ChessViewProps {
  mode: 'online' | 'offline';
  currentUserId: string;
  members?: Array<{ user_id: string; username: string; display_name: string; connected: number }>;
  onlineState?: OnlineChessState;
  onOnlineAction?: (action: string, data?: Record<string, unknown>) => void;
  onExitGame: () => void;
  onExitRoom?: () => void;
  onBalanceUpdated?: () => void;
}

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ChessView({
  mode,
  currentUserId,
  members = [],
  onlineState,
  onOnlineAction,
  onExitGame,
  onExitRoom,
  onBalanceUpdated,
}: ChessViewProps) {
  const [difficulty, setDifficulty] = useState<ChessDifficulty>('intermediate');
  const [offlineChess, setOfflineChess] = useState(() => new Chess());
  const [offlineMoves, setOfflineMoves] = useState<string[]>([]);
  const [offlineResult, setOfflineResult] = useState<string | null>(null);
  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [promotionPick, setPromotionPick] = useState<'q' | 'r' | 'b' | 'n'>('q');
  const [nowTick, setNowTick] = useState(Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [optimisticFen, setOptimisticFen] = useState<string | null>(null);

  useEffect(() => {
    setOptimisticFen(null);
  }, [onlineState?.fen, onlineState?.moves.length, onlineState?.result]);

  useEffect(() => {
    notifyNativeFullscreen(isFullscreen);
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      notifyNativeFullscreen(false);
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (mode !== 'online' || onlineState?.result) return;
    const t = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(t);
  }, [mode, onlineState?.result]);

  const activeFen =
    mode === 'online' && onlineState ? optimisticFen || onlineState.fen : offlineChess.fen();
  const chessView = useMemo(() => new Chess(activeFen), [activeFen]);
  const myColor: 'w' | 'b' =
    mode === 'online' && onlineState
      ? onlineState.whitePlayerId === currentUserId
        ? 'w'
        : 'b'
      : 'w';

  const legalTargets = useMemo(() => {
    if (!selectedSq) return new Set<string>();
    return new Set(
      chessView
        .moves({ square: selectedSq, verbose: true })
        .map((m) => m.to),
    );
  }, [chessView, selectedSq]);

  const ranks = myColor === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const files = myColor === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const fileLetters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  const isMyTurn =
    mode === 'online' && onlineState
      ? onlineState.turn === myColor && !onlineState.result && !optimisticFen
      : chessView.turn() === 'w' && !offlineResult;

  // Offline AI response
  useEffect(() => {
    if (mode !== 'offline' || offlineResult || offlineChess.turn() !== 'b') return;
    const timer = setTimeout(() => {
      const move = chooseChessAiMove(offlineChess.fen(), difficulty);
      if (!move) return;
      const next = new Chess(offlineChess.fen());
      const played = next.move(move);
      setOfflineChess(next);
      setOfflineMoves((prev) => [...prev, played.san]);
      if (next.isGameOver()) {
        const outcome = next.isCheckmate() ? 'loss' : 'draw';
        setOfflineResult(next.isCheckmate() ? 'Checkmate — AI Wins' : 'Draw / Stalemate');
        void apiRequest('/api/v1/stats/offline-complete', {
          method: 'POST',
          body: JSON.stringify({ gameType: 'chess', outcome }),
        })
          .then(() => onBalanceUpdated?.())
          .catch(() => {});
      }
    }, 320);
    return () => clearTimeout(timer);
  }, [mode, offlineChess, difficulty, offlineResult, onBalanceUpdated]);

  function handleSquareClick(sq: Square) {
    if (!isMyTurn) return;
    const piece = chessView.get(sq);
    if (selectedSq && legalTargets.has(sq)) {
      if (mode === 'online') {
        try {
          const preview = new Chess(activeFen);
          preview.move({ from: selectedSq, to: sq, promotion: promotionPick });
          setOptimisticFen(preview.fen());
        } catch {
          // ignore
        }
        onOnlineAction?.('chess:move', { from: selectedSq, to: sq, promotion: promotionPick });
      } else {
        const next = new Chess(offlineChess.fen());
        const played = next.move({ from: selectedSq, to: sq, promotion: promotionPick });
        setOfflineChess(next);
        setOfflineMoves((prev) => [...prev, played.san]);
        if (next.isGameOver()) {
          const outcome = next.isCheckmate() ? 'win' : 'draw';
          setOfflineResult(next.isCheckmate() ? 'Checkmate — You Win!' : 'Draw / Stalemate');
          void apiRequest('/api/v1/stats/offline-complete', {
            method: 'POST',
            body: JSON.stringify({ gameType: 'chess', outcome }),
          })
            .then(() => onBalanceUpdated?.())
            .catch(() => {});
        }
      }
      setSelectedSq(null);
      return;
    }

    if (piece && piece.color === myColor) {
      setSelectedSq(sq);
    } else {
      setSelectedSq(null);
    }
  }

  function resetOffline() {
    setOfflineChess(new Chess());
    setOfflineMoves([]);
    setOfflineResult(null);
    setSelectedSq(null);
  }

  const whiteName =
    mode === 'online'
      ? members.find((m) => m.user_id === onlineState?.whitePlayerId)?.display_name || 'White'
      : 'You (White)';
  const blackName =
    mode === 'online'
      ? members.find((m) => m.user_id === onlineState?.blackPlayerId)?.display_name || 'Black'
      : `FRENZO AI (${difficulty})`;

  const whiteDisplayMs =
    mode === 'online' && onlineState
      ? onlineState.turn === 'w' && !onlineState.result
        ? Math.max(0, onlineState.whiteTimeMs - (nowTick - onlineState.lastMoveAt))
        : onlineState.whiteTimeMs
      : 600_000;

  const blackDisplayMs =
    mode === 'online' && onlineState
      ? onlineState.turn === 'b' && !onlineState.result
        ? Math.max(0, onlineState.blackTimeMs - (nowTick - onlineState.lastMoveAt))
        : onlineState.blackTimeMs
      : 600_000;

  const opponent = members.find((m) => m.user_id !== currentUserId);

  return (
    <div className="fz-game-split">
      <LiquidGlassCard className={`fz-card-pad fz-chess-stage ${isFullscreen ? 'is-fullscreen' : ''}`}>
        <div
          style={{
            width: isFullscreen ? 'min(86vmin, 720px)' : '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <span className="fz-pill">
              {chessView.turn() === 'w' ? 'White Turn' : 'Black Turn'}
              {chessView.inCheck() ? ' • CHECK' : ''}
            </span>
            {mode === 'online' && opponent && (
              <span className="fz-pill" style={{ marginLeft: 8 }}>
                Opponent: {opponent.connected ? 'Connected' : 'Reconnecting...'}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {mode === 'offline' && !isFullscreen && (
              <select
                aria-label="Chess AI Difficulty"
                className="fz-select"
                style={{ width: 'auto' }}
                value={difficulty}
                onChange={(e) => {
                  setDifficulty(e.target.value as ChessDifficulty);
                  resetOffline();
                }}
              >
                <option value="beginner">AI: Beginner</option>
                <option value="intermediate">AI: Intermediate</option>
                <option value="advanced">AI: Advanced</option>
              </select>
            )}
            {isFullscreen && (
              <button
                type="button"
                className="fz-icon-btn"
                data-testid="chess-exit-fullscreen"
                aria-label="Exit Chess Fullscreen"
                title="Exit Fullscreen (Esc)"
                onClick={() => setIsFullscreen(false)}
              >
                <Minimize2 size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="fz-chess-board" role="grid" aria-label="Chessboard">
          {ranks.map((r) =>
            files.map((f) => {
              const sq = `${fileLetters[f]}${8 - r}` as Square;
              const piece = chessView.get(sq);
              const isLight = (r + f) % 2 === 0;
              const isSelected = selectedSq === sq;
              const isTarget = legalTargets.has(sq);
              const isKingInCheck = chessView.inCheck() && piece?.type === 'k' && piece.color === chessView.turn();
              return (
                <button
                  key={sq}
                  type="button"
                  aria-label={`Square ${sq}${piece ? ` ${piece.color}${piece.type}` : ''}`}
                  className={`fz-chess-sq ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isKingInCheck ? 'in-check' : ''}`}
                  onClick={() => handleSquareClick(sq)}
                >
                  {piece ? (
                    <span
                      style={{
                        color: piece.color === 'w' ? '#fffdf7' : '#121520',
                        textShadow: piece.color === 'w' ? '0 2px 4px rgba(0,0,0,0.75)' : '0 1px 0 rgba(255,255,255,0.28)',
                      }}
                    >
                      {PIECE_UNICODE[`${piece.color}${piece.type}`]}
                    </span>
                  ) : isTarget ? (
                    <span className="fz-chess-dot" />
                  ) : null}
                </button>
              );
            }),
          )}
        </div>
      </LiquidGlassCard>

      {!isFullscreen && (
      <LiquidGlassCard className="fz-card-pad fz-control-panel" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h2 className="fz-display" style={{ margin: 0, fontSize: '1.5rem' }}>
            Chess Match Control
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
              Promote:
              <select
                className="fz-select"
                style={{ width: 'auto', padding: '6px 10px' }}
                value={promotionPick}
                onChange={(e) => setPromotionPick(e.target.value as 'q' | 'r' | 'b' | 'n')}
              >
                <option value="q">Queen</option>
                <option value="r">Rook</option>
                <option value="b">Bishop</option>
                <option value="n">Knight</option>
              </select>
            </label>
            <button
              type="button"
              className="fz-fs-toggle"
              data-testid="chess-fullscreen-toggle"
              aria-label="Toggle Chess Fullscreen"
              title="Fullscreen Board"
              onClick={() => setIsFullscreen((v) => !v)}
            >
              <Maximize2 size={15} />
            </button>
          </div>
        </div>

        <div className="fz-grid-2">
          <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)', background: 'var(--fz-surface)' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--fz-text-muted)' }}>WHITE</div>
            <div style={{ fontWeight: 700 }}>{whiteName}</div>
            {mode === 'online' && <div className="fz-mono" style={{ fontSize: '1.25rem', color: 'var(--fz-primary)' }}>{formatClock(whiteDisplayMs)}</div>}
          </div>
          <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)', background: 'var(--fz-surface)' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--fz-text-muted)' }}>BLACK</div>
            <div style={{ fontWeight: 700 }}>{blackName}</div>
            {mode === 'online' && <div className="fz-mono" style={{ fontSize: '1.25rem', color: 'var(--fz-secondary)' }}>{formatClock(blackDisplayMs)}</div>}
          </div>
        </div>

        {(onlineState?.result || offlineResult) && (
          <div
            style={{
              padding: 14,
              borderRadius: 14,
              border: '1px solid var(--fz-primary)',
              background: 'color-mix(in srgb, var(--fz-primary) 16%, transparent)',
            }}
          >
            <strong>
              {mode === 'online' && onlineState?.result
                ? onlineState.result.isDraw
                  ? `Game Drawn (${onlineState.result.reason})`
                  : onlineState.result.winnerId === currentUserId
                  ? `Victory! (${onlineState.result.reason})`
                  : `Defeat (${onlineState.result.reason})`
                : offlineResult}
            </strong>
          </div>
        )}

        <div>
          <div className="fz-label">Move History ({mode === 'online' ? onlineState?.moves.length || 0 : offlineMoves.length})</div>
          <div
            className="fz-mono"
            style={{
              maxHeight: 160,
              overflowY: 'auto',
              padding: 10,
              borderRadius: 12,
              border: '1px solid var(--fz-border)',
              background: 'var(--fz-surface-strong)',
              fontSize: '0.84rem',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px 12px',
            }}
          >
            {(mode === 'online' ? (onlineState?.moves || []).map((m) => m.san) : offlineMoves).map((san, idx) => (
              <span key={idx}>
                {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ''}
                {san}
              </span>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {mode === 'online' && !onlineState?.result && (
            <LiquidGlassButton variant="danger" onClick={() => onOnlineAction?.('chess:resign')}>
              <Flag size={16} /> Resign
            </LiquidGlassButton>
          )}
          {mode === 'online' && onlineState?.result && (
            <LiquidGlassButton variant="primary" onClick={() => onOnlineAction?.('chess:rematch')}>
              <RotateCcw size={16} />
              {(onlineState.rematchRequestedBy || []).includes(currentUserId) ? 'Waiting for Opponent...' : 'Rematch'}
            </LiquidGlassButton>
          )}
          {mode === 'offline' && (
            <LiquidGlassButton variant="primary" onClick={resetOffline}>
              <RotateCcw size={16} /> New Match
            </LiquidGlassButton>
          )}
          <LiquidGlassButton variant="glass" onClick={onExitGame}>
            <LogOut size={16} /> {mode === 'online' ? 'Exit Game (Stay in Room)' : 'Back to Offline Games'}
          </LiquidGlassButton>
          {mode === 'online' && onExitRoom && (
            <LiquidGlassButton variant="danger" onClick={onExitRoom}>
              <DoorOpen size={16} /> Exit Room
            </LiquidGlassButton>
          )}
        </div>
      </LiquidGlassCard>
      )}
    </div>
  );
}
