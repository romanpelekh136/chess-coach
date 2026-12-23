import { Chess } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * Normalizes a FEN to its first 4 fields (board placement, side to move,
 * castling rights, en passant square) so different move orders leading to
 * the exact same position share the same graph key (transposition support).
 */
export function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return fen.trim();
  return parts.slice(0, 4).join(' ');
}

export function sideToMove(fen: string): 'w' | 'b' {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

export function parseMoveNumber(fen: string): number {
  const parts = fen.trim().split(/\s+/);
  const n = Number.parseInt(parts[5] || '1', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function formatMoveLabel(fen: string, san: string): string {
  const num = parseMoveNumber(fen);
  return sideToMove(fen) === 'w' ? `${num}. ${san}` : `${num}... ${san}`;
}

export function uciToSanList(startFen: string, uciMoves: string[], maxPlies = 10): string[] {
  const chess = new Chess(startFen);
  const out: string[] = [];
  for (const uci of uciMoves.slice(0, maxPlies)) {
    if (!uci || uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length >= 5 ? uci[4] : undefined;
    try {
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      out.push(move.san);
    } catch {
      break;
    }
  }
  return out;
}

export function uciToSingleSan(fen: string, uci: string): string {
  const list = uciToSanList(fen, [uci], 1);
  return list[0] || uci;
}

/**
 * Replays a sequence of SAN moves from a starting FEN and returns an array
 * of snapshots suitable for interactive arrow-based line playback on the board.
 */
export function buildPlaybackSteps(startFen: string, movesSan: string[]) {
  const chess = new Chess(startFen);
  const steps: Array<{
    fen: string;
    san: string;
    uci: string;
    from: string;
    to: string;
    label: string;
  }> = [];

  for (const raw of movesSan) {
    const cleaned = raw
      .replace(/^\d+\.+/, '')
      .replace(/[!?]+$/g, '')
      .trim();
    if (!cleaned) continue;
    const beforeFen = chess.fen();
    try {
      const move = chess.move(cleaned, { strict: false });
      if (!move) break;
      steps.push({
        fen: chess.fen(),
        san: move.san,
        uci: `${move.from}${move.to}${move.promotion || ''}`,
        from: move.from,
        to: move.to,
        label: formatMoveLabel(beforeFen, move.san),
      });
    } catch {
      break;
    }
  }
  return steps;
}

export function stripNag(san: string): string {
  return san.replace(/[!?]+$/g, '').trim();
}
