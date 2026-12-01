import React, { useEffect, useState } from 'react';
import { DoorOpen, LogOut, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../../components/liquid-glass/LiquidGlass';
import { chooseTttAiMove, detectTttWinner, type TttDifficulty } from '../../../services/offlineAi';
import { apiRequest } from '../../../services/api';
import { notifyNativeFullscreen } from '../../../utils/nativeBridge';

interface OnlineTttState {
  board: Array<string | null>;
  xPlayerId: string;
  oPlayerId: string;
  turnSymbol: 'X' | 'O';
  scores: Record<string, number>;
  winningLine: number[] | null;
  result: null | { winnerId: string | null; reason: string; isDraw: boolean };
  history: Array<{ round: number; winnerId: string | null; isDraw: boolean }>;
  round: number;
  rematchRequestedBy?: string[];
}

interface TicTacToeViewProps {
  mode: 'online' | 'offline';
  currentUserId: string;
  members?: Array<{ user_id: string; display_name: string; username: string }>;
  onlineState?: OnlineTttState;
  onOnlineAction?: (action: string, data?: Record<string, unknown>) => void;
  onExitGame: () => void;
  onExitRoom?: () => void;
  onBalanceUpdated?: () => void;
}

export function TicTacToeView({
  mode,
  currentUserId,
  members = [],
  onlineState,
  onOnlineAction,
  onExitGame,
  onExitRoom,
  onBalanceUpdated,
}: TicTacToeViewProps) {
  const [difficulty, setDifficulty] = useState<TttDifficulty>('medium');
  const [board, setBoard] = useState<Array<string | null>>(Array(9).fill(null));
  const [turn, setTurn] = useState<'X' | 'O'>('X');
  const [winLine, setWinLine] = useState<number[] | null>(null);
  const [offlineResult, setOfflineResult] = useState<string | null>(null);
  const [offlineScores, setOfflineScores] = useState({ you: 0, ai: 0, draws: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pendingCell, setPendingCell] = useState<number | null>(null);

  useEffect(() => {
    setPendingCell(null);
  }, [onlineState?.board, onlineState?.turnSymbol, onlineState?.round]);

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

  const mySym = mode === 'online' && onlineState ? (onlineState.xPlayerId === currentUserId ? 'X' : 'O') : 'X';
  const activeBoard =
    mode === 'online' && onlineState
      ? pendingCell !== null && onlineState.board[pendingCell] === null
        ? onlineState.board.map((c, i) => (i === pendingCell ? mySym : c))
        : onlineState.board
      : board;
  const activeWinLine = mode === 'online' && onlineState ? onlineState.winningLine : winLine;
  const isMyTurn =
    mode === 'online' && onlineState
      ? onlineState.turnSymbol === mySym && !onlineState.result && pendingCell === null
      : turn === 'X' && !offlineResult;

  useEffect(() => {
    if (mode !== 'offline' || offlineResult || turn !== 'O') return;
    const t = setTimeout(() => {
      const idx = chooseTttAiMove(board, 'O', difficulty);
      if (idx < 0) return;
      const next = [...board];
      next[idx] = 'O';
      setBoard(next);
      const win = detectTttWinner(next);
      if (win) {
        setWinLine(win.line);
        setOfflineResult('AI Wins this round!');
        setOfflineScores((s) => ({ ...s, ai: s.ai + 1 }));
        void apiRequest('/api/v1/stats/offline-complete', {
          method: 'POST',
          body: JSON.stringify({ gameType: 'tictactoe', outcome: 'loss' }),
        })
          .then(() => onBalanceUpdated?.())
          .catch(() => {});
      } else if (next.every((c) => c !== null)) {
        setOfflineResult('Draw!');
        setOfflineScores((s) => ({ ...s, draws: s.draws + 1 }));
        void apiRequest('/api/v1/stats/offline-complete', {
          method: 'POST',
          body: JSON.stringify({ gameType: 'tictactoe', outcome: 'draw' }),
        })
          .then(() => onBalanceUpdated?.())
          .catch(() => {});
      } else {
        setTurn('X');
      }
    }, 280);
    return () => clearTimeout(t);
  }, [mode, board, turn, difficulty, offlineResult, onBalanceUpdated]);

  function handleCell(idx: number) {
    if (!isMyTurn || activeBoard[idx] !== null) return;
    if (mode === 'online') {
      setPendingCell(idx);
      onOnlineAction?.('ttt:move', { index: idx });
      return;
    }
    const next = [...board];
    next[idx] = 'X';
    setBoard(next);
    const win = detectTttWinner(next);
    if (win) {
      setWinLine(win.line);
      setOfflineResult('You Win!');
      setOfflineScores((s) => ({ ...s, you: s.you + 1 }));
      void apiRequest('/api/v1/stats/offline-complete', {
        method: 'POST',
        body: JSON.stringify({ gameType: 'tictactoe', outcome: 'win' }),
      })
        .then(() => onBalanceUpdated?.())
        .catch(() => {});
    } else if (next.every((c) => c !== null)) {
      setOfflineResult('Draw!');
      setOfflineScores((s) => ({ ...s, draws: s.draws + 1 }));
      void apiRequest('/api/v1/stats/offline-complete', {
        method: 'POST',
        body: JSON.stringify({ gameType: 'tictactoe', outcome: 'draw' }),
      })
        .then(() => onBalanceUpdated?.())
        .catch(() => {});
    } else {
      setTurn('O');
    }
  }

  function resetOffline() {
    setBoard(Array(9).fill(null));
    setTurn('X');
    setWinLine(null);
    setOfflineResult(null);
  }

  return (
    <div className="fz-game-split">
      <LiquidGlassCard className={`fz-card-pad fz-ttt-stage ${isFullscreen ? 'is-fullscreen' : ''}`}>
        <div
          style={{
            width: isFullscreen ? 'min(78vmin, 540px)' : '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <span className="fz-pill">
            {mode === 'online' && onlineState
              ? `Round ${onlineState.round} • You are ${mySym} • Turn: ${onlineState.turnSymbol}`
              : `You (X) vs AI (O)`}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {mode === 'offline' && !isFullscreen && (
              <select
                className="fz-select"
                style={{ width: 'auto' }}
                value={difficulty}
                onChange={(e) => {
                  setDifficulty(e.target.value as TttDifficulty);
                  resetOffline();
                }}
              >
                <option value="easy">AI: Easy</option>
                <option value="medium">AI: Medium</option>
                <option value="hard">AI: Hard (Unbeatable)</option>
              </select>
            )}
            {isFullscreen && (
              <button
                type="button"
                className="fz-icon-btn"
                data-testid="ttt-exit-fullscreen"
                aria-label="Exit Tic-Tac-Toe Fullscreen"
                title="Exit Fullscreen (Esc)"
                onClick={() => setIsFullscreen(false)}
              >
                <Minimize2 size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="fz-ttt-grid" role="grid" aria-label="Tic Tac Toe Board">
          {activeBoard.map((val, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`Cell ${idx + 1}: ${val || 'empty'}`}
              disabled={!isMyTurn || val !== null}
              className={`fz-ttt-cell ${activeWinLine?.includes(idx) ? 'win' : ''}`}
              style={{ color: val === 'X' ? 'var(--fz-secondary)' : 'var(--fz-accent)' }}
              onClick={() => handleCell(idx)}
            >
              {val}
            </button>
          ))}
        </div>
      </LiquidGlassCard>

      {!isFullscreen && (
      <LiquidGlassCard className="fz-card-pad fz-control-panel" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h2 className="fz-display" style={{ margin: 0, fontSize: '1.5rem' }}>
            Scoreboard & Controls
          </h2>
          <button
            type="button"
            className="fz-fs-toggle"
            data-testid="ttt-fullscreen-toggle"
            aria-label="Toggle Tic-Tac-Toe Fullscreen"
            title="Fullscreen Board"
            onClick={() => setIsFullscreen((v) => !v)}
          >
            <Maximize2 size={15} />
          </button>
        </div>

        {mode === 'online' && onlineState ? (
          <div className="fz-grid-3">
            {members.map((m) => (
              <div key={m.user_id} style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)', background: 'var(--fz-surface)' }}>
                <div style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>
                  {onlineState.xPlayerId === m.user_id ? 'Player X' : 'Player O'}
                </div>
                <div style={{ fontWeight: 700 }}>{m.display_name}</div>
                <div className="fz-mono" style={{ fontSize: '1.4rem', color: 'var(--fz-primary)' }}>
                  {onlineState.scores[m.user_id] || 0}
                </div>
              </div>
            ))}
            <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)', background: 'var(--fz-surface)' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>DRAWS</div>
              <div className="fz-mono" style={{ fontSize: '1.4rem' }}>{onlineState.scores.draws || 0}</div>
            </div>
          </div>
        ) : (
          <div className="fz-grid-3">
            <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)' }}>
              <div className="fz-label">You</div>
              <div className="fz-mono" style={{ fontSize: '1.4rem', color: 'var(--fz-primary)' }}>{offlineScores.you}</div>
            </div>
            <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)' }}>
              <div className="fz-label">AI</div>
              <div className="fz-mono" style={{ fontSize: '1.4rem', color: 'var(--fz-accent)' }}>{offlineScores.ai}</div>
            </div>
            <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--fz-border)' }}>
              <div className="fz-label">Draws</div>
              <div className="fz-mono" style={{ fontSize: '1.4rem' }}>{offlineScores.draws}</div>
            </div>
          </div>
        )}

        {(onlineState?.result || offlineResult) && (
          <div style={{ padding: 12, borderRadius: 12, border: '1px solid var(--fz-primary)', background: 'rgba(242,190,73,0.14)' }}>
            <strong>
              {mode === 'online' && onlineState?.result
                ? onlineState.result.isDraw
                  ? 'Round Drawn!'
                  : onlineState.result.winnerId === currentUserId
                  ? 'You Won this Round!'
                  : 'Opponent Won this Round!'
                : offlineResult}
            </strong>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {mode === 'online' && onlineState?.result && (
            <LiquidGlassButton variant="primary" onClick={() => onOnlineAction?.('ttt:rematch')}>
              <RotateCcw size={16} />
              {(onlineState.rematchRequestedBy || []).includes(currentUserId) ? 'Waiting for Opponent...' : 'Rematch'}
            </LiquidGlassButton>
          )}
          {mode === 'offline' && (
            <LiquidGlassButton variant="primary" onClick={resetOffline}>
              <RotateCcw size={16} /> Play Again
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
