import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { instantiateStarterRepertoire, STARTER_REPERTOIRES } from '../src/data/starterRepertoires';
import { normalizeFen, START_FEN, stripNag } from '../src/engine/fen';
import {
  compileRepertoirePositions,
  exportRepertoireToPgn,
  hashFenKey,
  importPgnToLines,
  makeCardId,
} from '../src/srs/repertoireGraph';

describe('starter repertoires legality & graph compilation', () => {
  it('verifies every single move across all 4 starter repertoires is legal', () => {
    expect(STARTER_REPERTOIRES.map((s) => s.sourceKey)).toEqual([
      'colle_zukertort',
      'french_defense',
      'london_system',
      'caro_kann',
    ]);

    for (const tpl of STARTER_REPERTOIRES) {
      const targetColor = tpl.side === 'white' ? 'w' : 'b';
      for (const line of tpl.lines) {
        const chess = new Chess(START_FEN);
        for (const uci of line.setupMoves) {
          const moved = chess.move({
            from: uci.slice(0, 2),
            to: uci.slice(2, 4),
            promotion: uci.length === 5 ? uci[4] : undefined,
          });
          expect(moved, `${tpl.sourceKey}/${line.id} setup ${uci}`).not.toBeNull();
        }
        for (const step of line.steps) {
          const expectedTurn = step.actor === 'player' ? targetColor : targetColor === 'w' ? 'b' : 'w';
          expect(chess.turn(), `${tpl.sourceKey}/${line.id} turn before ${step.san}`).toBe(expectedTurn);

          // Check curated common mistakes are legal from this exact position
          for (const mistake of step.commonMistakes || []) {
            const branch = new Chess(chess.fen());
            const m = branch.move({
              from: mistake.uci.slice(0, 2),
              to: mistake.uci.slice(2, 4),
              promotion: mistake.uci.length === 5 ? mistake.uci[4] : undefined,
            });
            expect(m, `${tpl.sourceKey}/${line.id} mistake ${mistake.uci}`).not.toBeNull();
            if (mistake.punishUci) {
              const p = branch.move({
                from: mistake.punishUci.slice(0, 2),
                to: mistake.punishUci.slice(2, 4),
                promotion: mistake.punishUci.length === 5 ? mistake.punishUci[4] : undefined,
              });
              expect(p, `${tpl.sourceKey}/${line.id} punish ${mistake.punishUci}`).not.toBeNull();
            }
          }

          const played = chess.move({
            from: step.uci.slice(0, 2),
            to: step.uci.slice(2, 4),
            promotion: step.uci.length === 5 ? step.uci[4] : undefined,
          });
          expect(played, `${tpl.sourceKey}/${line.id} step ${step.uci}`).not.toBeNull();
          expect(stripNag(step.san)).toBe(played.san);
        }
      }
    }
  });

  it('merges transposed positions across cz_01_setup and cz_06_move_order_transposition', () => {
    const cz = instantiateStarterRepertoire('colle_zukertort', 'user123')!;
    const compiled = compileRepertoirePositions(cz);
    expect(compiled.length).toBeGreaterThan(0);

    // Position right after d4 d5 Nf3 Nf6 e3 e6 Bd3 c5 (White to play 5. b3)
    const chess = new Chess(START_FEN);
    for (const uci of ['d2d4', 'd7d5', 'g1f3', 'g8f6', 'e2e3', 'e7e6', 'f1d3', 'c7c5']) {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
    }
    const targetFenKey = normalizeFen(chess.fen());
    const matches = compiled.filter((p) => p.fenKey === targetFenKey);
    expect(matches).toHaveLength(1);
    expect(matches[0].lineIds).toContain('cz_01_setup');
    expect(matches[0].lineIds).toContain('cz_06_move_order_transposition');
  });

  it('generates Firestore-safe deterministic card IDs and injects accepted alternatives', () => {
    const cz = instantiateStarterRepertoire('colle_zukertort', 'user123')!;
    const chess = new Chess(START_FEN);
    for (const uci of ['d2d4', 'd7d5', 'g1f3', 'g8f6', 'e2e3', 'e7e6', 'f1d3', 'c7c5']) {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
    }
    const fenKey = normalizeFen(chess.fen());
    expect(hashFenKey(fenKey)).toMatch(/^[0-9a-f]{16}$/);
    const cardId = makeCardId(cz.id, fenKey);
    expect(cardId).not.toContain('/');
    expect(cardId.length).toBeLessThanOrEqual(200);

    cz.alternatives[fenKey] = [
      {
        uci: 'c2c3',
        san: 'c3',
        note: 'Classic Colle accepted',
        cpLoss: 18,
        addedAt: '2026-12-23T10:00:00.000Z',
      },
    ];
    const compiled = compileRepertoirePositions(cz);
    const pos = compiled.find((p) => p.fenKey === fenKey)!;
    const alt = pos.expectedMoves.find((m) => m.uci === 'c2c3');
    expect(alt).toBeDefined();
    expect(alt?.isAlternative).toBe(true);
  });

  it('imports multi-game PGNs with comments, NAGs, and variations cleanly', () => {
    const pgn = `
[Event "Study 1"]
[Opening "Colle System"]
[Variation "Core"]

1. d4 d5 2. Nf3! Nf6 3. e3 e6 4. Bd3 c5 5. b3 {Main Zukertort break} (5. c3 {Solid classic Colle} Nc6) 5... Nc6 6. Bb2 *

[Event "Study 2"]
[Opening "London System"]

1. d4 d5 2. Bf4 Nf6 3. e3 c5 4. c3 {Triangle} *
`;
    const parsed = importPgnToLines(pgn, 'white');
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.lines.length).toBe(3); // 2 mainlines + 1 variation
    expect(parsed.positionCount).toBeGreaterThan(5);
    const mainColle = parsed.lines.find((l) => l.title.includes('Colle System: Core') && !l.title.includes('Var'));
    expect(mainColle).toBeDefined();
    expect(mainColle?.steps.some((s) => s.why?.includes('Main Zukertort break'))).toBe(true);
    const varLine = parsed.lines.find((l) => l.title.includes('Var'));
    expect(varLine?.steps.some((s) => s.san === 'c3')).toBe(true);
  });

  it('exports valid PGN that round-trips cleanly through the importer', () => {
    const french = instantiateStarterRepertoire('french_defense', 'user123')!;
    const pgn = exportRepertoireToPgn(french);
    expect(pgn).toContain('[Event "French Defense"]');
    expect(pgn).toContain('c5');

    const reimported = importPgnToLines(pgn, 'black');
    expect(reimported.warnings).toHaveLength(0);
    expect(reimported.lines.length).toBe(french.lines.length);
    expect(reimported.positionCount).toBeGreaterThan(0);
  });
});
