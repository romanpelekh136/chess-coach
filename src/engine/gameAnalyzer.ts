import { Chess } from 'chess.js';
import type {
  AnalyzedMove,
  ClassificationCounts,
  GameReview,
  MoveClassification,
  PositionEval,
  Repertoire,
  RepertoireLine,
  Side,
} from '../types';
import { classifyMove, formatEval, moveAccuracyPercent } from './accuracy';
import { normalizeFen, START_FEN, stripNag } from './fen';

export interface PositionEvaluator {
  analyze(
    fen: string,
    options?: { depth?: number; multipv?: number; timeoutMs?: number }
  ): Promise<PositionEval>;
}

export interface ParsedGameMove {
  ply: number;
  moveNumber: number;
  mover: 'w' | 'b';
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
}

export interface ParsedGame {
  startFen: string;
  pgn: string;
  white: string;
  black: string;
  whiteRating: number;
  blackRating: number;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  opening: string;
  timeControl: string;
  playedAt: string;
  sourceUrl: string;
  detectedSide: Side | null;
  moves: ParsedGameMove[];
}

export interface GameAnalysisProgress {
  completed: number;
  total: number;
  currentPly: number;
  partialMoves: AnalyzedMove[];
}

export interface GameAnalysisResult {
  moves: AnalyzedMove[];
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteCounts: ClassificationCounts;
  blackCounts: ClassificationCounts;
  startEvalCp: number;
  startMateIn: number | null;
}

export const SAMPLE_REVIEW_PGN = `[Event "Sample Colle-Zukertort Rapid"]
[Site "Chess Coach Sample"]
[UTCDate "2026.12.18"]
[UTCTime "18:30:00"]
[White "WhitePlayer"]
[Black "BlackPlayer"]
[Result "1-0"]
[WhiteElo "1500"]
[BlackElo "1480"]
[Opening "Colle-Zukertort System"]
[TimeControl "600"]

1. d4 d5 2. Nf3 Nf6 3. e3 e6 4. Bd3 c5 5. b3 Nc6 6. O-O Bd6 7. Bb2 O-O 8. Nbd2 b6 9. Ne5 Bb7 10. f4 cxd4 11. exd4 Nb4 12. Be2 Ne4 13. Nxe4 dxe4 14. a3 Nd5 15. Qd2 f6 16. Nc4 Bc7 17. g3 b5 18. Ne3 a6 19. c4 Nxe3 20. Qxe3 bxc4 21. bxc4 1-0`;

const CLASSIC_OPENING_LINES: string[][] = [
  // Colle-Zukertort & Colle System
  ['d4', 'd5', 'Nf3', 'Nf6', 'e3', 'e6', 'Bd3', 'c5', 'b3', 'Nc6', 'Bb2', 'Bd6'],
  ['d4', 'd5', 'Nf3', 'Nf6', 'e3', 'e6', 'Bd3', 'c5', 'O-O', 'Nc6', 'b3', 'Bd6'],
  ['d4', 'd5', 'Nf3', 'Nf6', 'e3', 'c5', 'c3', 'Nc6', 'Bd3', 'e6', 'Nbd2', 'Bd6'],
  // London System
  ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'c5', 'c3', 'Nc6', 'Nd2', 'e6', 'Ngf3', 'Bd6'],
  ['d4', 'Nf6', 'Bf4', 'd5', 'e3', 'e6', 'Nf3', 'c5', 'c3', 'Nc6', 'Nbd2', 'Bd6'],
  // Queen's Gambit Declined / Accepted / Slav
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7'],
  ['d4', 'd5', 'c4', 'e6', 'Nf3', 'Nf6', 'Nc3', 'Be7', 'Bf4', 'O-O', 'e3', 'c5'],
  ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4', 'a4', 'Bf5', 'e3', 'e6'],
  ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'Nf6', 'e3', 'e6', 'Bxc4', 'c5', 'O-O', 'a6'],
  // King's Indian & Nimzo-Indian
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'O-O', 'Bd3', 'd5', 'Nf3', 'c5'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'd5', 'Nc3', 'Bb4', 'Bg5', 'h6', 'Bh4'],
  // French Defense (Advance, Classical, Winawer, Tarrasch, Exchange)
  ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'a3', 'c4'],
  ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e5', 'Nfd7', 'Bxe7', 'Qxe7'],
  ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4', 'e5', 'c5', 'a3', 'Bxc3+', 'bxc3', 'Ne7'],
  ['e4', 'e6', 'd4', 'd5', 'Nd2', 'Nf6', 'e5', 'Nfd7', 'Bd3', 'c5', 'c3', 'Nc6'],
  ['e4', 'e6', 'd4', 'd5', 'exd5', 'exd5', 'Nf3', 'Nf6', 'Bd3', 'Bd6', 'O-O', 'O-O'],
  // Caro-Kann Defense
  ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'Be3', 'Qb6'],
  ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6', 'Bf4', 'Bg4'],
  // Sicilian Defense
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5'],
  ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5', 'Ndb5', 'd6'],
  ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'a6', 'Bd3', 'Nf6', 'O-O', 'd6'],
  ['e4', 'c5', 'c3', 'd5', 'exd5', 'Qxd5', 'd4', 'Nf6', 'Nf3', 'e6', 'Be2'],
  // Ruy Lopez & Italian Game
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'a6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Be7', 'O-O', 'O-O', 'c3', 'd6'],
  // Petrov, Scotch, Vienna, Scandinavian
  ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4', 'd5', 'Bd3', 'Bd6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nxc6', 'bxc6', 'e5', 'Qe7'],
  ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Nxe4', 'Qh5', 'Nd6', 'Bb3', 'Nc6', 'Nb5', 'g6'],
  ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6', 'Nf3', 'c6', 'Bc4', 'Bf5'],
  // English & Reti
  ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6', 'g3', 'd5', 'cxd5', 'Nxd5', 'Bg2', 'Nb6'],
  ['Nf3', 'd5', 'd4', 'Nf6', 'c4', 'e6', 'g3', 'Be7', 'Bg2', 'O-O', 'O-O', 'dxc4'],
];

let cachedBaseBook: Map<string, Set<string>> | null = null;

function addBookMove(map: Map<string, Set<string>>, fenKey: string, uci: string): void {
  let set = map.get(fenKey);
  if (!set) {
    set = new Set<string>();
    map.set(fenKey, set);
  }
  set.add(uci);
}

function playRawMoveSafe(chess: Chess, raw: string) {
  const cleaned = stripNag(raw).replace(/^\d+\.+/, '').trim();
  if (!cleaned) return null;
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(cleaned)) {
    try {
      return chess.move({
        from: cleaned.slice(0, 2),
        to: cleaned.slice(2, 4),
        promotion: cleaned.length === 5 ? cleaned[4] : undefined,
      });
    } catch {
      return null;
    }
  }
  try {
    return chess.move(cleaned, { strict: false });
  } catch {
    return null;
  }
}

export function buildOpeningBookMap(repertoires?: Repertoire[]): Map<string, Set<string>> {
  if (!cachedBaseBook) {
    const base = new Map<string, Set<string>>();
    for (const line of CLASSIC_OPENING_LINES) {
      const chess = new Chess(START_FEN);
      for (const san of line) {
        const fenKey = normalizeFen(chess.fen());
        const m = playRawMoveSafe(chess, san);
        if (!m) break;
        addBookMove(base, fenKey, `${m.from}${m.to}${m.promotion || ''}`);
      }
    }
    cachedBaseBook = base;
  }

  const out = new Map<string, Set<string>>();
  for (const [k, v] of cachedBaseBook.entries()) {
    out.set(k, new Set(v));
  }

  if (repertoires && repertoires.length > 0) {
    for (const rep of repertoires) {
      for (const line of rep.lines) {
        const chess = new Chess(START_FEN);
        for (const s of line.setupMoves) {
          const fenKey = normalizeFen(chess.fen());
          const m = playRawMoveSafe(chess, s);
          if (!m) break;
          addBookMove(out, fenKey, `${m.from}${m.to}${m.promotion || ''}`);
        }
        for (const step of line.steps) {
          const fenKey = normalizeFen(chess.fen());
          const m = playRawMoveSafe(chess, step.uci || step.san);
          if (!m) break;
          addBookMove(out, fenKey, `${m.from}${m.to}${m.promotion || ''}`);
        }
      }
      for (const [fenKey, alts] of Object.entries(rep.alternatives || {})) {
        for (const alt of alts) {
          if (alt.uci) addBookMove(out, fenKey, alt.uci);
        }
      }
    }
  }

  return out;
}

function cleanOpeningFromUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const parts = rawUrl.split('/').filter(Boolean);
    const slug = parts[parts.length - 1] || '';
    return slug
      .replace(/-\d.*$/, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
  } catch {
    return '';
  }
}

function parseIsoPlayedAt(headers: Record<string, string>): string {
  const dateRaw = (headers.UTCDate || headers.Date || '').trim();
  if (!dateRaw) return '';
  const dateNorm = dateRaw.replace(/\./g, '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateNorm)) return '';
  const timeRaw = (headers.UTCTime || '').trim();
  const timeNorm = /^\d{2}:\d{2}:\d{2}$/.test(timeRaw) ? timeRaw : '12:00:00';
  const iso = `${dateNorm}T${timeNorm}Z`;
  return Number.isNaN(Date.parse(iso)) ? '' : iso;
}

function parseRatingHeader(val?: string): number {
  if (!val) return 0;
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(4000, n);
}

function parsePgnHeadersAndBody(pgnText: string): {
  headers: Record<string, string>;
  movetext: string;
} {
  const headers: Record<string, string> = {};
  const lines = pgnText.replace(/\r\n/g, '\n').split('\n');
  const bodyLines: string[] = [];
  let inHeaders = true;

  for (const line of lines) {
    const trimmed = line.trim();
    if (inHeaders) {
      const m = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"(.*)"\]$/);
      if (m) {
        headers[m[1]] = m[2].replace(/\\"/g, '"').trim();
        continue;
      }
      if (trimmed === '') continue;
      inHeaders = false;
    }
    bodyLines.push(line);
  }

  return { headers, movetext: bodyLines.join('\n').trim() };
}

function extractMainlineSanTokens(movetext: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  let parenDepth = 0;
  const len = movetext.length;

  while (i < len) {
    const ch = movetext[i];
    if (ch === '{') {
      const end = movetext.indexOf('}', i + 1);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = movetext.indexOf('\n', i + 1);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth -= 1;
      i += 1;
      continue;
    }
    if (parenDepth > 0 || /\s/.test(ch)) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < len && !/[\s{}();]/.test(movetext[j])) {
      j += 1;
    }
    const word = movetext.slice(i, j).trim();
    i = j;
    if (!word) continue;
    if (/^\d+\.+$/.test(word)) continue;
    if (/^\$\d+$/.test(word)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) break;

    const cleaned = stripNag(word.replace(/^\d+\.+/, '').trim());
    if (cleaned) tokens.push(cleaned);
  }

  return tokens;
}

export function parsePgnGame(
  pgnText: string,
  options?: { preferredUsernames?: string[]; maxPlies?: number }
): ParsedGame {
  const trimmed = pgnText.trim();
  if (!trimmed) {
    throw new Error('Paste a PGN or select a game to analyze.');
  }

  const maxPlies = options?.maxPlies ?? 300;
  const { headers, movetext } = parsePgnHeadersAndBody(trimmed);
  if (!movetext) {
    throw new Error('No chess moves were found in the PGN.');
  }

  let startFen = START_FEN;
  if (headers.FEN && headers.FEN.trim()) {
    try {
      const check = new Chess(headers.FEN.trim());
      startFen = check.fen();
    } catch {
      throw new Error('Invalid [FEN] header in PGN.');
    }
  }

  const chess = new Chess(startFen);
  const rawTokens = extractMainlineSanTokens(movetext);
  const moves: ParsedGameMove[] = [];

  for (let idx = 0; idx < rawTokens.length && moves.length < maxPlies; idx++) {
    const token = rawTokens[idx];
    const fenBefore = chess.fen();
    const moveNumber = Number.parseInt(fenBefore.split(/\s+/)[5] || '1', 10) || 1;
    const mover = chess.turn();
    let played = null;
    try {
      played = chess.move(token, { strict: false });
    } catch {
      played = null;
    }
    if (!played) break;
    moves.push({
      ply: moves.length + 1,
      moveNumber,
      mover,
      san: played.san,
      uci: `${played.from}${played.to}${played.promotion || ''}`,
      from: played.from,
      to: played.to,
      fenBefore,
      fenAfter: chess.fen(),
    });
  }

  if (moves.length === 0) {
    throw new Error('Could not replay any legal moves from this PGN.');
  }

  const white = (headers.White || 'White').slice(0, 60);
  const black = (headers.Black || 'Black').slice(0, 60);
  const rawRes = (headers.Result || '').trim();
  const result: ParsedGame['result'] =
    rawRes === '1-0' || rawRes === '0-1' || rawRes === '1/2-1/2' ? rawRes : '*';
  const opening = (
    headers.Opening ||
    cleanOpeningFromUrl(headers.ECOUrl || '') ||
    headers.ECO ||
    ''
  ).slice(0, 120);
  const timeControl = (headers.TimeControl || '').slice(0, 40);
  const playedAt = parseIsoPlayedAt(headers);

  let sourceUrl = '';
  const candidateUrl = (headers.Link || headers.Site || '').trim();
  if (candidateUrl.startsWith('https://') || candidateUrl.startsWith('http://')) {
    sourceUrl = candidateUrl.slice(0, 500);
  }

  let detectedSide: Side | null = null;
  const preferred = (options?.preferredUsernames || [])
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
  if (preferred.length > 0) {
    if (preferred.includes(white.toLowerCase())) detectedSide = 'white';
    else if (preferred.includes(black.toLowerCase())) detectedSide = 'black';
  }

  return {
    startFen,
    pgn: trimmed.slice(0, 30_000),
    white,
    black,
    whiteRating: parseRatingHeader(headers.WhiteElo),
    blackRating: parseRatingHeader(headers.BlackElo),
    result,
    opening,
    timeControl,
    playedAt,
    sourceUrl,
    detectedSide,
    moves,
  };
}

export function createEmptyClassificationCounts(): ClassificationCounts {
  return {
    book: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
}

export function summarizeClassifications(moves: AnalyzedMove[]): {
  white: ClassificationCounts;
  black: ClassificationCounts;
} {
  const white = createEmptyClassificationCounts();
  const black = createEmptyClassificationCounts();
  for (const m of moves) {
    const bucket = m.mover === 'w' ? white : black;
    const key = m.classification as MoveClassification;
    if (key in bucket) {
      bucket[key] += 1;
    }
  }
  return { white, black };
}

export function computeSideAccuracy(moves: AnalyzedMove[], color: 'w' | 'b'): number {
  const sideMoves = moves.filter((m) => m.mover === color);
  if (sideMoves.length === 0) return 0;
  const total = sideMoves.reduce((sum, m) => {
    const score = m.classification === 'book' ? 100 : moveAccuracyPercent(m.winDiff);
    return sum + score;
  }, 0);
  const avg = total / sideMoves.length;
  return Math.max(0, Math.min(100, Math.round(avg * 10) / 10));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Analysis cancelled', 'AbortError');
  }
}

export async function analyzeFullGame(
  parsed: ParsedGame,
  engine: PositionEvaluator,
  options?: {
    depth?: number;
    repertoires?: Repertoire[];
    signal?: AbortSignal;
    onProgress?: (progress: GameAnalysisProgress) => void;
  }
): Promise<GameAnalysisResult> {
  const depth = options?.depth ?? 12;
  const signal = options?.signal;
  const bookMap = buildOpeningBookMap(options?.repertoires);

  const fens = [parsed.startFen, ...parsed.moves.map((m) => m.fenAfter)];
  const total = fens.length;
  const evals: PositionEval[] = [];
  const analyzedMoves: AnalyzedMove[] = [];
  let stillInBook = normalizeFen(parsed.startFen) === normalizeFen(START_FEN);

  for (let i = 0; i < total; i++) {
    throwIfAborted(signal);
    const multipv = i < total - 1 ? 2 : 1;
    const ev = await engine.analyze(fens[i], { depth, multipv });
    throwIfAborted(signal);
    evals.push(ev);

    if (i === 0) {
      options?.onProgress?.({
        completed: 1,
        total,
        currentPly: 0,
        partialMoves: [],
      });
      continue;
    }

    const move = parsed.moves[i - 1];
    const beforeEval = evals[i - 1];
    const afterEval = evals[i];
    const bestLine = beforeEval.lines[0];
    const secondLine = beforeEval.lines[1];
    const oppLine = afterEval.lines[0];

    const bestUci = bestLine?.bestUci || move.uci;
    const bestSan = bestLine?.bestSan || move.san;
    const bestEvalStr = bestLine ? bestLine.evalStr : formatEval(beforeEval.evalCp, beforeEval.mateIn);

    let isBook = false;
    if (stillInBook && move.ply <= 16) {
      const fenKey = normalizeFen(move.fenBefore);
      if (bookMap.get(fenKey)?.has(move.uci)) {
        isBook = true;
      } else {
        stillInBook = false;
      }
    } else {
      stillInBook = false;
    }

    const cls = classifyMove({
      beforeWhiteCp: beforeEval.evalCp,
      afterWhiteCp: afterEval.evalCp,
      playedUci: move.uci,
      bestUci,
      secondBestWhiteCp: secondLine?.evalCp,
      isBook,
      moverColor: move.mover,
    });

    const accuracy = isBook
      ? 100
      : Math.max(0, Math.min(100, Math.round(moveAccuracyPercent(cls.winDiff) * 10) / 10));

    analyzedMoves.push({
      ply: move.ply,
      moveNumber: move.moveNumber,
      mover: move.mover,
      san: move.san,
      uci: move.uci,
      from: move.from,
      to: move.to,
      fenBefore: move.fenBefore,
      fenAfter: move.fenAfter,
      evalBeforeCp: beforeEval.evalCp,
      evalAfterCp: afterEval.evalCp,
      mateBefore: beforeEval.mateIn,
      mateAfter: afterEval.mateIn,
      evalStr: formatEval(afterEval.evalCp, afterEval.mateIn),
      bestUci,
      bestSan,
      bestEvalStr,
      bestLineSan: (bestLine?.pvSan || []).slice(0, 6),
      bestLineUci: (bestLine?.pvUci || []).slice(0, 6),
      oppThreatUci: oppLine?.bestUci || null,
      oppThreatSan: oppLine?.bestSan || null,
      refutationLineSan: (oppLine?.pvSan || []).slice(0, 6),
      refutationLineUci: (oppLine?.pvUci || []).slice(0, 6),
      cpLoss: cls.cpLoss,
      winDiff: cls.winDiff,
      accuracy,
      classification: cls.classification,
    });

    options?.onProgress?.({
      completed: i + 1,
      total,
      currentPly: i,
      partialMoves: [...analyzedMoves],
    });
  }

  const counts = summarizeClassifications(analyzedMoves);
  return {
    moves: analyzedMoves,
    whiteAccuracy: computeSideAccuracy(analyzedMoves, 'w'),
    blackAccuracy: computeSideAccuracy(analyzedMoves, 'b'),
    whiteCounts: counts.white,
    blackCounts: counts.black,
    startEvalCp: evals[0]?.evalCp ?? 0,
    startMateIn: evals[0]?.mateIn ?? null,
  };
}

export function buildAnkiLineFromGameMove(
  review: Pick<GameReview, 'title' | 'startFen' | 'moves'>,
  plyIndex: number,
  options: {
    targetSide: Side;
    targetPlyMode: 'played_turn' | 'after_position';
    note?: string;
  }
): { line: RepertoireLine; fenKey: string } {
  if (normalizeFen(review.startFen) !== normalizeFen(START_FEN)) {
    throw new Error('Only games starting from the standard opening position can be added to Anki.');
  }
  const move = review.moves[plyIndex - 1];
  if (!move) {
    throw new Error('Select a valid game move to add to your repertoire.');
  }

  const customNote = (options.note || '').trim();
  const isPlayedTurn = options.targetPlyMode === 'played_turn';
  const lineId = `gr_${Date.now().toString(36)}_${move.ply}_${Math.random().toString(36).slice(2, 6)}`;

  if (isPlayedTurn) {
    const setupMoves = review.moves.slice(0, plyIndex - 1).map((m) => m.uci);
    const bestFrom = move.bestUci.slice(0, 2);
    const bestTo = move.bestUci.slice(2, 4);
    const hasMistake = move.uci !== move.bestUci && move.cpLoss >= 50;

    const line: RepertoireLine = {
      id: lineId,
      title: `${review.title} (Move ${move.moveNumber}${move.mover === 'b' ? '...' : '.'} ${move.bestSan})`.slice(0, 120),
      goal: `Find the stronger move instead of ${move.san} (eval ${move.bestEvalStr}).`.slice(0, 240),
      takeaway: (customNote || `Played ${move.san} (${move.cpLoss} cp loss); best was ${move.bestSan}.`).slice(0, 240),
      tags: ['game-review', move.classification],
      setupMoves,
      steps: [
        {
          actor: 'player',
          uci: move.bestUci,
          san: move.bestSan,
          hint: `Stronger than ${move.san}. Look at piece activity and tactical threats.`,
          why: (customNote || `Best move from game review (${move.bestEvalStr} vs ${move.evalStr} after ${move.san}).`).slice(0, 400),
          arrows:
            bestFrom.length === 2 && bestTo.length === 2
              ? [{ from: bestFrom, to: bestTo, color: 'green' }]
              : [],
          ...(hasMistake
            ? {
                commonMistakes: [
                  {
                    uci: move.uci,
                    san: move.san,
                    whyWrong: `Played in your game (${move.cpLoss} cp loss, ${move.classification}).`,
                    punishUci: move.oppThreatUci || '',
                    punishSan: move.oppThreatSan || '',
                    isInaccuracyOnly: move.classification === 'inaccuracy',
                  },
                ],
              }
            : {}),
        },
      ],
    };

    return { line, fenKey: normalizeFen(move.fenBefore) };
  }

  if (!move.oppThreatUci || !move.oppThreatSan) {
    throw new Error('No follow-up move was found for this position.');
  }

  const setupMoves = review.moves.slice(0, plyIndex).map((m) => m.uci);
  const thrFrom = move.oppThreatUci.slice(0, 2);
  const thrTo = move.oppThreatUci.slice(2, 4);

  const line: RepertoireLine = {
    id: lineId,
    title: `${review.title} (After ${move.moveNumber}${move.mover === 'b' ? '...' : '.'} ${move.san})`.slice(0, 120),
    goal: `Punish ${move.san} with ${move.oppThreatSan}.`.slice(0, 240),
    takeaway: (customNote || `After ${move.san}, ${move.oppThreatSan} keeps the advantage (${move.evalStr}).`).slice(0, 240),
    tags: ['game-review', 'punishment'],
    setupMoves,
    steps: [
      {
        actor: 'player',
        uci: move.oppThreatUci,
        san: move.oppThreatSan,
        hint: `Look for the strongest reply after ${move.san}.`,
        why: (customNote || `Best response after ${move.san} (${move.evalStr}).`).slice(0, 400),
        arrows:
          thrFrom.length === 2 && thrTo.length === 2
            ? [{ from: thrFrom, to: thrTo, color: 'green' }]
            : [],
      },
    ],
  };

  return { line, fenKey: normalizeFen(move.fenAfter) };
}
