import { Chess } from 'chess.js';

export type ChessDifficulty = 'beginner' | 'intermediate' | 'advanced';
export type TttDifficulty = 'easy' | 'medium' | 'hard';

const PIECE_VALUES: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

function evaluateChessBoard(chess: Chess, aiColor: 'w' | 'b'): number {
  if (chess.isCheckmate()) {
    return chess.turn() === aiColor ? -99999 : 99999;
  }
  if (chess.isDraw()) return 0;

  let score = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (!piece) continue;
      const centerBonus = (3.5 - Math.abs(3.5 - r)) * 4 + (3.5 - Math.abs(3.5 - c)) * 4;
      const val = (PIECE_VALUES[piece.type] || 0) + (piece.type !== 'k' ? centerBonus : 0);
      score += piece.color === aiColor ? val : -val;
    }
  }
  return score;
}

function minimaxChess(
  chess: Chess,
  depth: number,
  alpha: number,
  beta: number,
  maximizing: boolean,
  aiColor: 'w' | 'b',
): number {
  if (depth === 0 || chess.isGameOver()) {
    return evaluateChessBoard(chess, aiColor);
  }
  const moves = chess.moves({ verbose: true });
  // Order captures first for faster alpha-beta pruning
  moves.sort((a, b) => (b.captured ? 1 : 0) - (a.captured ? 1 : 0));

  if (maximizing) {
    let best = -Infinity;
    for (const m of moves) {
      chess.move(m);
      best = Math.max(best, minimaxChess(chess, depth - 1, alpha, beta, false, aiColor));
      chess.undo();
      alpha = Math.max(alpha, best);
      if (beta <= alpha) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of moves) {
      chess.move(m);
      best = Math.min(best, minimaxChess(chess, depth - 1, alpha, beta, true, aiColor));
      chess.undo();
      beta = Math.min(beta, best);
      if (beta <= alpha) break;
    }
    return best;
  }
}

export function chooseChessAiMove(fen: string, difficulty: ChessDifficulty) {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;

  if (difficulty === 'beginner') {
    const captures = moves.filter((m) => m.captured);
    if (captures.length && Math.random() < 0.45) {
      return captures[Math.floor(Math.random() * captures.length)];
    }
    return moves[Math.floor(Math.random() * moves.length)];
  }

  const aiColor = chess.turn();
  const depth = difficulty === 'intermediate' ? 2 : 3;
  let bestScore = -Infinity;
  let bestMove = moves[0];

  for (const m of moves) {
    chess.move(m);
    const sc = minimaxChess(chess, depth - 1, -Infinity, Infinity, false, aiColor) + (Math.random() * 2 - 1);
    chess.undo();
    if (sc > bestScore) {
      bestScore = sc;
      bestMove = m;
    }
  }
  return bestMove;
}

// --- TIC TAC TOE AI ---
const TTT_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function detectTttWinner(board: Array<string | null>): { winner: string; line: number[] } | null {
  for (const line of TTT_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a]!, line };
    }
  }
  return null;
}

function minimaxTtt(board: Array<string | null>, isMax: boolean, aiSym: string, humanSym: string, depth: number): number {
  const win = detectTttWinner(board);
  if (win) return win.winner === aiSym ? 10 - depth : depth - 10;
  if (board.every((c) => c !== null)) return 0;

  let best = isMax ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) {
    if (board[i] !== null) continue;
    board[i] = isMax ? aiSym : humanSym;
    const sc = minimaxTtt(board, !isMax, aiSym, humanSym, depth + 1);
    board[i] = null;
    best = isMax ? Math.max(best, sc) : Math.min(best, sc);
  }
  return best;
}

export function chooseTttAiMove(board: Array<string | null>, aiSym: 'X' | 'O', difficulty: TttDifficulty): number {
  const empty = board.map((v, i) => (v === null ? i : -1)).filter((i) => i !== -1);
  if (empty.length === 0) return -1;

  if (difficulty === 'easy') {
    return empty[Math.floor(Math.random() * empty.length)];
  }

  const humanSym = aiSym === 'X' ? 'O' : 'X';
  if (difficulty === 'medium') {
    // Win if possible, else block, else random
    for (const sym of [aiSym, humanSym]) {
      for (const idx of empty) {
        const copy = [...board];
        copy[idx] = sym;
        if (detectTttWinner(copy)) return idx;
      }
    }
    return empty[Math.floor(Math.random() * empty.length)];
  }

  // Hard: full optimal minimax
  let bestScore = -Infinity;
  let bestIdx = empty[0];
  const copy = [...board];
  for (const idx of empty) {
    copy[idx] = aiSym;
    const sc = minimaxTtt(copy, false, aiSym, humanSym, 0);
    copy[idx] = null;
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = idx;
    }
  }
  return bestIdx;
}
