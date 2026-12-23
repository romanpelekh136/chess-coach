import { Chess } from 'chess.js';
import { normalizeFen, sideToMove, START_FEN, stripNag } from '../engine/fen';
import type {
  CompiledPosition,
  CuratedMistake,
  ExpectedRepertoireMove,
  Repertoire,
  RepertoireLine,
  RepertoireStep,
  Side,
} from '../types';

/**
 * Deterministic dual 32-bit hash (FNV-1a + DJB2 variant) formatted as
 * 16 lowercase hex characters. Safe for Firestore document IDs (no '/').
 */
export function hashFenKey(fenKey: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < fenKey.length; i++) {
    const ch = fenKey.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 33) ^ ch) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * Produces a deterministic, collision-resistant card document ID scoped to a
 * repertoire (<= 200 characters).
 */
export function makeCardId(repertoireId: string, fenKey: string): string {
  const safeRep = repertoireId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 175);
  return `${safeRep}__${hashFenKey(fenKey)}`;
}

function playUciOrSan(chess: Chess, moveStr: string) {
  const cleaned = stripNag(moveStr).replace(/^\d+\.+/, '').trim();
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

/**
 * Compiles all lines of a repertoire into deduplicated, transposition-aware
 * drillable player positions keyed by normalized 4-field FEN.
 */
export function compileRepertoirePositions(repertoire: Repertoire): CompiledPosition[] {
  const byFenKey = new Map<string, CompiledPosition>();
  const order: string[] = [];

  const targetSideChar = repertoire.side === 'white' ? 'w' : 'b';

  for (const line of repertoire.lines) {
    const chess = new Chess(START_FEN);
    const setupUci: string[] = [];
    const setupSan: string[] = [];
    let lastMove: CompiledPosition['lastMove'] = null;
    let prevFen: string | null = null;
    let aborted = false;

    for (const raw of line.setupMoves) {
      const before = chess.fen();
      const move = playUciOrSan(chess, raw);
      if (!move) {
        aborted = true;
        break;
      }
      const uci = `${move.from}${move.to}${move.promotion || ''}`;
      prevFen = before;
      setupUci.push(uci);
      setupSan.push(move.san);
      lastMove = { from: move.from, to: move.to, san: move.san, uci };
    }

    if (aborted) continue;

    for (let i = 0; i < line.steps.length; i++) {
      const step = line.steps[i];
      const fenBefore = chess.fen();
      const moveSide = sideToMove(fenBefore);
      const isPlayerTurn = step.actor === 'player' && moveSide === targetSideChar;

      const played = playUciOrSan(chess, step.uci || step.san);
      if (!played) break;
      const playedUci = `${played.from}${played.to}${played.promotion || ''}`;

      if (isPlayerTurn) {
        const fenKey = normalizeFen(fenBefore);
        const expected: ExpectedRepertoireMove = {
          uci: playedUci,
          san: stripNag(step.san || played.san) || played.san,
          why: (step.why || '').trim(),
          hint: (step.hint || '').trim(),
          arrows: step.arrows ? [...step.arrows] : [],
          highlights: step.highlights ? [...step.highlights] : [],
          isAlternative: false,
          lineTitle: line.title,
        };

        const nextStep = line.steps[i + 1];
        const nextOpp =
          nextStep && nextStep.actor === 'opponent'
            ? {
                uci: nextStep.uci,
                san: stripNag(nextStep.san) || nextStep.san,
                why: (nextStep.why || '').trim(),
              }
            : null;

        let entry = byFenKey.get(fenKey);
        if (!entry) {
          entry = {
            cardKey: makeCardId(repertoire.id, fenKey),
            fenKey,
            fen: fenBefore,
            side: repertoire.side,
            setupUci: [...setupUci],
            setupSan: [...setupSan],
            lastMove: lastMove ? { ...lastMove } : null,
            prevFen,
            expectedMoves: [expected],
            commonMistakes: step.commonMistakes ? step.commonMistakes.map((m) => ({ ...m })) : [],
            lineIds: [line.id],
            lineTitles: [line.title],
            goal: line.goal || '',
            takeaway: line.takeaway || '',
            nextOpponentMove: nextOpp,
          };
          byFenKey.set(fenKey, entry);
          order.push(fenKey);
        } else {
          if (!entry.lineIds.includes(line.id)) {
            entry.lineIds.push(line.id);
          }
          if (!entry.lineTitles.includes(line.title)) {
            entry.lineTitles.push(line.title);
          }
          if (!entry.expectedMoves.some((m) => m.uci === expected.uci)) {
            entry.expectedMoves.push(expected);
          } else {
            const existingMove = entry.expectedMoves.find((m) => m.uci === expected.uci);
            if (existingMove) {
              if (!existingMove.why && expected.why) existingMove.why = expected.why;
              if (!existingMove.hint && expected.hint) existingMove.hint = expected.hint;
              if (existingMove.arrows.length === 0 && expected.arrows.length > 0) {
                existingMove.arrows = expected.arrows;
              }
              if (existingMove.highlights.length === 0 && expected.highlights.length > 0) {
                existingMove.highlights = expected.highlights;
              }
            }
          }
          if (step.commonMistakes) {
            const existingMistakes = new Set<string>(entry.commonMistakes.map((m: CuratedMistake) => m.uci));
            for (const cm of step.commonMistakes) {
              if (!existingMistakes.has(cm.uci)) {
                entry.commonMistakes.push({ ...cm });
                existingMistakes.add(cm.uci);
              }
            }
          }
          if (!entry.nextOpponentMove && nextOpp) {
            entry.nextOpponentMove = nextOpp;
          }
          if (!entry.goal && line.goal) entry.goal = line.goal;
          if (!entry.takeaway && line.takeaway) entry.takeaway = line.takeaway;
        }
      }

      prevFen = fenBefore;
      setupUci.push(playedUci);
      setupSan.push(played.san);
      lastMove = { from: played.from, to: played.to, san: played.san, uci: playedUci };
    }
  }

  // Merge user-accepted alternatives keyed by normalized 4-field FEN
  for (const fenKey of order) {
    const entry = byFenKey.get(fenKey)!;
    const alts = repertoire.alternatives[fenKey];
    if (!alts || alts.length === 0) continue;
    for (const alt of alts) {
      if (entry.expectedMoves.some((m) => m.uci === alt.uci)) continue;
      entry.expectedMoves.push({
        uci: alt.uci,
        san: alt.san,
        why: alt.note || `Accepted alternative (${alt.cpLoss} cp loss vs main line).`,
        hint: '',
        arrows:
          alt.uci.length >= 4
            ? [{ from: alt.uci.slice(0, 2), to: alt.uci.slice(2, 4), color: 'green' }]
            : [],
        highlights: [],
        isAlternative: true,
        lineTitle: 'Accepted Alternative',
      });
    }
  }

  return order.map((key) => byFenKey.get(key)!);
}

type PgnToken =
  | { type: 'comment'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'san'; value: string };

function tokenizePgnMovetext(movetext: string): PgnToken[] {
  const tokens: PgnToken[] = [];
  let i = 0;
  const len = movetext.length;

  while (i < len) {
    const ch = movetext[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '{') {
      const end = movetext.indexOf('}', i + 1);
      const val = end === -1 ? movetext.slice(i + 1) : movetext.slice(i + 1, end);
      tokens.push({ type: 'comment', value: val.replace(/\s+/g, ' ').trim() });
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = movetext.indexOf('\n', i + 1);
      const val = end === -1 ? movetext.slice(i + 1) : movetext.slice(i + 1, end);
      tokens.push({ type: 'comment', value: val.trim() });
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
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
    // Skip move numbers, NAG codes, and result tokens
    if (/^\d+\.+$/.test(word)) continue;
    if (/^\$\d+$/.test(word)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) continue;

    // Strip embedded move number prefix like "1.e4" or "3...c5"
    const stripped = word.replace(/^\d+\.+/, '').trim();
    if (stripped) {
      tokens.push({ type: 'san', value: stripped });
    }
  }

  return tokens;
}

interface ParsedBranch {
  titleSuffix: string;
  steps: RepertoireStep[];
}

function splitPgnGames(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const parts = normalized.split(/(?=^\[Event\s+")/m).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [normalized];
}

function parsePgnHeaders(gameText: string): { headers: Record<string, string>; movetext: string } {
  const headers: Record<string, string> = {};
  const lines = gameText.split('\n');
  const bodyLines: string[] = [];
  let inHeaders = true;

  for (const line of lines) {
    const trimmed = line.trim();
    if (inHeaders && /^\[([A-Za-z0-9_]+)\s+"(.*)"\]$/.test(trimmed)) {
      const m = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"(.*)"\]$/);
      if (m) {
        headers[m[1]] = m[2].replace(/\\"/g, '"');
      }
      continue;
    }
    if (inHeaders && trimmed === '') {
      continue;
    }
    inHeaders = false;
    bodyLines.push(line);
  }

  return { headers, movetext: bodyLines.join('\n').trim() };
}

function buildLineTitle(headers: Record<string, string>, fallback: string): string {
  const opening = headers.Opening?.trim();
  const variation = headers.Variation?.trim();
  const event = headers.Event?.trim();
  const white = headers.White?.trim();
  const black = headers.Black?.trim();

  if (opening && variation) return `${opening}: ${variation}`.slice(0, 100);
  if (opening) return opening.slice(0, 100);
  if (event && event !== '?' && event.toLowerCase() !== 'casual game') {
    return event.slice(0, 100);
  }
  if (white && black && white !== '?' && black !== '?') {
    return `${white} vs ${black}`.slice(0, 100);
  }
  return fallback.slice(0, 100);
}

/**
 * Parses single- or multi-game PGN text (with headers, comments, NAGs, and
 * nested variations) into repertoire lines with transposition-aware stats.
 */
export function importPgnToLines(
  pgnText: string,
  side: Side,
  options?: { maxPlies?: number; defaultTitle?: string }
): { lines: RepertoireLine[]; positionCount: number; warnings: string[] } {
  const maxPlies = options?.maxPlies ?? 24;
  const defaultTitle = options?.defaultTitle ?? 'Imported Line';
  const warnings: string[] = [];
  const games = splitPgnGames(pgnText);
  const allLines: RepertoireLine[] = [];
  const targetColor = side === 'white' ? 'w' : 'b';

  const makeStep = (fenBefore: string, san: string, uci: string, why = ''): RepertoireStep => ({
    actor: sideToMove(fenBefore) === targetColor ? 'player' : 'opponent',
    uci,
    san,
    ...(why ? { why } : {}),
  });

  for (let gIdx = 0; gIdx < games.length; gIdx++) {
    const { headers, movetext } = parsePgnHeaders(games[gIdx]);
    if (!movetext) {
      warnings.push(`Game ${gIdx + 1}: no movetext found.`);
      continue;
    }

    const baseTitle = buildLineTitle(
      headers,
      games.length > 1 ? `${defaultTitle} ${gIdx + 1}` : defaultTitle
    );
    const tokens = tokenizePgnMovetext(movetext);
    const branches: ParsedBranch[] = [];
    let cursor = 0;

    const parseSequence = (
      startFen: string,
      prefixSteps: RepertoireStep[],
      titleSuffix: string,
      isSubVariation: boolean
    ) => {
      const chess = new Chess(startFen);
      const localSteps: RepertoireStep[] = [...prefixSteps];
      let lastBranchPrevFen: string | null = null;
      let lastBranchPrefix: RepertoireStep[] | null = null;

      while (cursor < tokens.length) {
        const tok = tokens[cursor];
        if (tok.type === 'rparen') {
          if (isSubVariation) {
            cursor += 1;
            break;
          }
          warnings.push(`${baseTitle}: unmatched ')'.`);
          cursor += 1;
          continue;
        }
        if (tok.type === 'lparen') {
          cursor += 1;
          if (lastBranchPrevFen && lastBranchPrefix) {
            const branchIdx = branches.length + 1;
            parseSequence(lastBranchPrevFen, lastBranchPrefix, `Var ${branchIdx}`, true);
          } else {
            // Skip orphan variation safely
            let depth = 1;
            while (cursor < tokens.length && depth > 0) {
              if (tokens[cursor].type === 'lparen') depth += 1;
              else if (tokens[cursor].type === 'rparen') depth -= 1;
              cursor += 1;
            }
          }
          continue;
        }
        if (tok.type === 'comment') {
          if (localSteps.length > 0) {
            const prev = localSteps[localSteps.length - 1];
            prev.why = prev.why ? `${prev.why} ${tok.value}` : tok.value;
          }
          cursor += 1;
          continue;
        }

        // SAN move
        cursor += 1;
        if (localSteps.length >= maxPlies) {
          continue;
        }
        const cleanedSan = stripNag(tok.value);
        const fenBefore = chess.fen();
        const prefixSnapshot = localSteps.map((s) => ({ ...s }));
        let move = null;
        try {
          move = chess.move(cleanedSan, { strict: false });
        } catch {
          move = null;
        }
        if (!move) {
          warnings.push(`${baseTitle}: skipped invalid move "${tok.value}".`);
          continue;
        }
        lastBranchPrevFen = fenBefore;
        lastBranchPrefix = prefixSnapshot;
        const uci = `${move.from}${move.to}${move.promotion || ''}`;
        localSteps.push(makeStep(fenBefore, move.san, uci));
      }

      if (localSteps.length > 0) {
        branches.push({ titleSuffix, steps: localSteps });
      }
    };

    const startFenHeader = headers.FEN?.trim();
    if (startFenHeader && startFenHeader !== START_FEN) {
      warnings.push(`${baseTitle}: custom FEN header ignored; lines start from initial position.`);
    }

    parseSequence(START_FEN, [], '', false);

    // Put mainline first (parseSequence pushes sub-variations before mainline finishes)
    const ordered = branches.reverse();
    ordered.forEach((branch, bIdx) => {
      const title =
        branch.titleSuffix && bIdx > 0
          ? `${baseTitle} (${branch.titleSuffix})`
          : baseTitle;
      const lineId = `pgn_${Date.now().toString(36)}_${gIdx}_${bIdx}_${Math.random().toString(36).slice(2, 6)}`;
      allLines.push({
        id: lineId,
        title: title.slice(0, 120),
        goal: headers.Event && headers.Event !== '?' ? `Imported from ${headers.Event}` : 'Imported PGN line',
        takeaway: '',
        tags: ['imported'],
        setupMoves: [],
        steps: branch.steps,
      });
    });
  }

  const dummyRep: Repertoire = {
    id: 'preview',
    uid: 'preview',
    name: 'Preview',
    side,
    description: '',
    sourceKey: 'custom',
    lines: allLines,
    alternatives: {},
    createdAt: '',
    updatedAt: '',
  };

  return {
    lines: allLines,
    positionCount: compileRepertoirePositions(dummyRep).length,
    warnings,
  };
}

function sanitizePgnHeaderValue(value: string): string {
  return value.replace(/"/g, "'").replace(/\r?\n/g, ' ').trim();
}

function sanitizePgnComment(value: string): string {
  return value.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Exports all lines in a repertoire into a multi-game PGN string with comments.
 */
export function exportRepertoireToPgn(repertoire: Repertoire): string {
  return repertoire.lines
    .map((line) => {
      const chess = new Chess(START_FEN);
      const chunks: string[] = [];

      const appendMove = (rawMove: string, comment?: string) => {
        const moveNum = Number.parseInt(chess.fen().split(/\s+/)[5] || '1', 10) || 1;
        const turn = chess.turn();
        const move = playUciOrSan(chess, rawMove);
        if (!move) return false;
        if (turn === 'w') {
          chunks.push(`${moveNum}. ${move.san}`);
        } else if (chunks.length === 0) {
          chunks.push(`${moveNum}... ${move.san}`);
        } else {
          chunks.push(move.san);
        }
        const safeComment = comment ? sanitizePgnComment(comment) : '';
        if (safeComment) {
          chunks.push(`{${safeComment}}`);
        }
        return true;
      };

      for (const setup of line.setupMoves) {
        if (!appendMove(setup)) break;
      }
      for (const step of line.steps) {
        if (!appendMove(step.uci || step.san, step.why)) break;
      }

      const headers = [
        `[Event "${sanitizePgnHeaderValue(repertoire.name)}"]`,
        `[Opening "${sanitizePgnHeaderValue(repertoire.name)}"]`,
        `[Variation "${sanitizePgnHeaderValue(line.title)}"]`,
        `[Side "${repertoire.side}"]`,
        `[Result "*"]`,
      ];

      return `${headers.join('\n')}\n\n${chunks.join(' ')} *`;
    })
    .join('\n\n');
}
