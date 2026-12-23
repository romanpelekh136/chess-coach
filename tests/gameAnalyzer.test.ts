import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  analyzeFullGame,
  buildAnkiLineFromGameMove,
  parsePgnGame,
  SAMPLE_REVIEW_PGN,
  type PositionEvaluator,
} from '../src/engine/gameAnalyzer';
import { normalizeFen } from '../src/engine/fen';
import { compileRepertoirePositions, makeCardId } from '../src/srs/repertoireGraph';
import type { PositionEval, Repertoire } from '../src/types';

function makeMockEval(
  fen: string,
  evalCp: number,
  bestUci: string,
  bestSan: string,
  secondCp?: number,
  pvUci?: string[],
  pvSan?: string[]
): PositionEval {
  const lines = [
    {
      rank: 1,
      depth: 12,
      evalCp,
      mateIn: null,
      evalStr: `${evalCp >= 0 ? '+' : ''}${(evalCp / 100).toFixed(1)}`,
      bestUci,
      bestSan,
      pvUci: pvUci || [bestUci],
      pvSan: pvSan || [bestSan],
    },
  ];
  if (secondCp !== undefined) {
    lines.push({
      rank: 2,
      depth: 12,
      evalCp: secondCp,
      mateIn: null,
      evalStr: `${secondCp >= 0 ? '+' : ''}${(secondCp / 100).toFixed(1)}`,
      bestUci: 'a2a3',
      bestSan: 'a3',
      pvUci: ['a2a3'],
      pvSan: ['a3'],
    });
  }
  return {
    fen,
    depth: 12,
    evalCp,
    mateIn: null,
    evalStr: `${evalCp >= 0 ? '+' : ''}${(evalCp / 100).toFixed(1)}`,
    lines,
  };
}

describe('parsePgnGame', () => {
  it('parses Chess.com PGN with clock annotations and ECOUrl', () => {
    const pgn = `[Event "Live Chess"]
[Site "Chess.com"]
[UTCDate "2026.12.20"]
[UTCTime "14:22:05"]
[White "SampleWhite"]
[Black "RivalPlayer"]
[Result "1-0"]
[WhiteElo "1355"]
[BlackElo "1340"]
[ECOUrl "https://www.chess.com/openings/Queens-Pawn-Opening-Zukertort-Variation-2.Nf3-Nf6"]
[TimeControl "600"]
[Link "https://www.chess.com/game/live/123456"]

1. d4 {[%clk 0:09:58]} 1... d5 {[%clk 0:09:57]} 2. Nf3 {[%clk 0:09:55]} 2... Nf6 {[%clk 0:09:54]} 1-0`;

    const parsed = parsePgnGame(pgn, { preferredUsernames: ['SampleWhite'] });
    expect(parsed.white).toBe('SampleWhite');
    expect(parsed.black).toBe('RivalPlayer');
    expect(parsed.whiteRating).toBe(1355);
    expect(parsed.blackRating).toBe(1340);
    expect(parsed.result).toBe('1-0');
    expect(parsed.detectedSide).toBe('white');
    expect(parsed.playedAt).toBe('2026-12-20T14:22:05Z');
    expect(parsed.sourceUrl).toBe('https://www.chess.com/game/live/123456');
    expect(parsed.opening).toBe('Queens Pawn Opening Zukertort Variation');
    expect(parsed.moves.map((m) => m.san)).toEqual(['d4', 'd5', 'Nf3', 'Nf6']);
  });

  it('parses Lichess PGN with nested variations, comments, and NAGs', () => {
    const pgn = `[Event "Rated Rapid game"]
[White "Alice"]
[Black "Bob"]
[Opening "French Defense: Advance Variation"]
[Result "*"]

1. e4 $1 {Great opening!} e6 (1... c5 2. Nf3 (2. c3 d5)) 2. d4 d5 3. e5 c5 *`;

    const parsed = parsePgnGame(pgn, { preferredUsernames: ['bob'] });
    expect(parsed.opening).toBe('French Defense: Advance Variation');
    expect(parsed.detectedSide).toBe('black');
    expect(parsed.moves.map((m) => m.san)).toEqual(['e4', 'e6', 'd4', 'd5', 'e5', 'c5']);
  });

  it('parses bare movetext without headers and validates SAMPLE_REVIEW_PGN', () => {
    const bare = parsePgnGame('1. d4 d5 2. Nf3 Nf6 3. e3 e6 4. Bd3 c5 5. b3');
    expect(bare.white).toBe('White');
    expect(bare.moves).toHaveLength(9);
    expect(bare.moves[8].san).toBe('b3');

    const sample = parsePgnGame(SAMPLE_REVIEW_PGN);
    expect(sample.moves.length).toBeGreaterThanOrEqual(40);
  });

  it('throws on empty or invalid PGN', () => {
    expect(() => parsePgnGame('   ')).toThrow();
    expect(() => parsePgnGame('[Event "Empty"]\n\n*')).toThrow();
    expect(() => parsePgnGame('1. Zzz Qqq')).toThrow();
  });
});

describe('analyzeFullGame', () => {
  it('evaluates N+1 positions, classifies moves, extracts threats, and computes accuracy', async () => {
    const parsed = parsePgnGame('1. d4 d5 2. Nf3 Nf6 3. e3 e6 4. Bd3 c5 5. c3 Nc6');
    const calls: string[] = [];

    // Custom script across 11 FENs (indices 0..10):
    // Move 1 (W d4): book
    // Move 2 (B d5): book
    // Move 3 (W Nf3): great? Wait: book takes precedence for first 2 book lines, so let's make ply 3 leave book?
    // Actually 1. d4 d5 2. Nf3 Nf6 3. e3 e6 4. Bd3 c5 IS in our classic opening book.
    // Let's test a 6-ply non-book tactical game directly so every classification is exercised.
    const tactical = parsePgnGame('1. f3 e5 2. g4 Qh4#');
    expect(tactical.moves).toHaveLength(4);

    // Build a 6-move game for book + great + best + inaccuracy + mistake + blunder
    const game = parsePgnGame('1. d4 d5 2. h4 e6 3. Qd3 Nc6 4. Nh3 Bb4+');
    const byFen = new Map<string, PositionEval>();
    const fens = [game.startFen, ...game.moves.map((m) => m.fenAfter)];

    // 0: before 1. d4 (book)
    byFen.set(fens[0], makeMockEval(fens[0], 30, 'd2d4', 'd4', 20));
    // 1: before 1... d5 (book)
    byFen.set(fens[1], makeMockEval(fens[1], 30, 'd7d5', 'd5', 40));
    // 2: before 2. h4 (leaves book -> inaccuracy, loses 85 cp)
    byFen.set(fens[2], makeMockEval(fens[2], 35, 'c2c4', 'c4', 20));
    // 3: before 2... e6 (best)
    byFen.set(fens[3], makeMockEval(fens[3], -50, 'e7e6', 'e6', -40));
    // 4: before 3. Qd3 (mistake, drops 160 cp)
    byFen.set(fens[4], makeMockEval(fens[4], -50, 'g1f3', 'Nf3', -60));
    // 5: before 3... Nc6 (great: unique move, gap >= 140 cp, beforeStmCp >= -50)
    byFen.set(fens[5], makeMockEval(fens[5], -210, 'b8c6', 'Nc6', 0));
    // 6: before 4. Nh3 (blunder, drops 690 cp, >22% win drop)
    byFen.set(fens[6], makeMockEval(fens[6], -210, 'c2c3', 'c3', -230));
    // 7: before 4... Bb4+ (best)
    byFen.set(
      fens[7],
      makeMockEval(fens[7], -900, 'f8b4', 'Bb4+', -880, ['f8b4', 'c2c3'], ['Bb4+', 'c3'])
    );
    // 8: after 4... Bb4+ (check)
    byFen.set(fens[8], makeMockEval(fens[8], -900, 'c2c3', 'c3', undefined, ['c2c3'], ['c3']));

    const mockEngine: PositionEvaluator = {
      async analyze(fen) {
        calls.push(fen);
        const found = byFen.get(fen);
        if (!found) throw new Error(`Unexpected FEN: ${fen}`);
        return found;
      },
    };

    const result = await analyzeFullGame(game, mockEngine, { depth: 12 });
    expect(calls).toHaveLength(game.moves.length + 1);
    expect(parsed.moves.length).toBe(10);

    expect(result.moves[0].classification).toBe('book');
    expect(result.moves[1].classification).toBe('book');
    expect(result.moves[2].classification).toBe('inaccuracy');
    expect(result.moves[3].classification).toBe('best');
    expect(result.moves[4].classification).toBe('mistake');
    expect(result.moves[5].classification).toBe('great');
    expect(result.moves[6].classification).toBe('blunder');
    expect(result.moves[7].classification).toBe('best');

    // Verify oppThreat / refutation come from fenAfter
    expect(result.moves[6].oppThreatUci).toBe('f8b4');
    expect(result.moves[6].oppThreatSan).toBe('Bb4+');
    expect(result.moves[6].refutationLineSan).toEqual(['Bb4+', 'c3']);

    // Counts and accuracy bounds
    expect(result.whiteCounts.book).toBe(1);
    expect(result.whiteCounts.inaccuracy).toBe(1);
    expect(result.whiteCounts.mistake).toBe(1);
    expect(result.whiteCounts.blunder).toBe(1);
    expect(result.blackCounts.great).toBe(1);
    expect(result.blackCounts.best).toBe(2);
    expect(result.blackAccuracy).toBeGreaterThan(result.whiteAccuracy);
    expect(result.whiteAccuracy).toBeGreaterThanOrEqual(0);
    expect(result.blackAccuracy).toBeLessThanOrEqual(100);
  });

  it('aborts cleanly when AbortSignal triggers mid-analysis', async () => {
    const game = parsePgnGame('1. d4 d5 2. Nf3 Nf6');
    const controller = new AbortController();
    let count = 0;

    const mockEngine: PositionEvaluator = {
      async analyze(fen) {
        count += 1;
        if (count === 2) controller.abort();
        return makeMockEval(fen, 0, 'd2d4', 'd4');
      },
    };

    await expect(
      analyzeFullGame(game, mockEngine, { signal: controller.signal })
    ).rejects.toThrow();
    expect(count).toBeLessThan(game.moves.length + 1);
  });
});

describe('buildAnkiLineFromGameMove', () => {
  it('compiles a game mistake into a valid repertoire line and deterministic card ID', async () => {
    const game = parsePgnGame('1. d4 d5 2. h4 e6');
    const chess = new Chess();
    chess.move('d4');
    const f1 = chess.fen();
    chess.move('d5');
    const f2 = chess.fen();
    chess.move('h4');
    const f3 = chess.fen();
    chess.move('e6');
    const f4 = chess.fen();

    const byFen = new Map<string, PositionEval>([
      [game.startFen, makeMockEval(game.startFen, 30, 'd2d4', 'd4', 20)],
      [f1, makeMockEval(f1, 30, 'd7d5', 'd5', 40)],
      [f2, makeMockEval(f2, 35, 'c2c4', 'c4', 20)],
      [f3, makeMockEval(f3, -90, 'e7e6', 'e6', -80)],
      [f4, makeMockEval(f4, -90, 'g1f3', 'Nf3')],
    ]);

    const res = await analyzeFullGame(game, {
      async analyze(fen) {
        return byFen.get(fen)!;
      },
    });

    const { line, fenKey } = buildAnkiLineFromGameMove(
      { title: 'Test Game', startFen: game.startFen, moves: res.moves },
      3,
      { targetSide: 'white', targetPlyMode: 'played_turn', note: 'Play c4 to fight for center.' }
    );

    expect(fenKey).toBe(normalizeFen(f2));
    expect(line.steps[0].commonMistakes?.[0].uci).toBe('h2h4');

    const rep: Repertoire = {
      id: 'u1_game_mistakes_white',
      uid: 'u1',
      name: 'Game Mistakes (White)',
      side: 'white',
      description: '',
      sourceKey: 'game_mistakes',
      lines: [line],
      alternatives: {},
      createdAt: '2026-12-23T00:00:00Z',
      updatedAt: '2026-12-23T00:00:00Z',
    };

    const compiled = compileRepertoirePositions(rep);
    expect(compiled).toHaveLength(1);
    expect(compiled[0].fenKey).toBe(fenKey);
    expect(compiled[0].cardKey).toBe(makeCardId(rep.id, fenKey));
    expect(compiled[0].expectedMoves[0].uci).toBe('c2c4');
  });
});
