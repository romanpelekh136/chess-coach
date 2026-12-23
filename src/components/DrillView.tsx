import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  Lightbulb,
  Loader2,
  Microscope,
  Plus,
  RotateCcw,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { ChessBoard } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { buildPlaybackSteps, START_FEN } from '../engine/fen';
import { getSharedEngine } from '../engine/stockfishWorker';
import { compileRepertoirePositions } from '../srs/repertoireGraph';
import {
  computeDeckStats,
  createInitialSm2State,
  formatIntervalDays,
  previewIntervals,
  sortDueCards,
} from '../srs/sm2';
import type {
  AcceptedAlternative,
  BoardArrow,
  BoardTheme,
  CompiledPosition,
  CuratedMistake,
  ExpectedRepertoireMove,
  MoveClassification,
  MoveComparison,
  Repertoire,
  ReviewCard,
  ReviewRating,
  Side,
  Sm2State,
  SquareHighlight,
} from '../types';

interface DrillItem {
  id: string;
  repertoire: Repertoire;
  position: CompiledPosition;
  sm2: Sm2State;
}

type DrillPhase = 'awaiting' | 'correct' | 'wrong' | 'revealed';

export interface DrillViewProps {
  repertoires: Repertoire[];
  reviewCardsById: Record<string, ReviewCard>;
  boardTheme: BoardTheme;
  signedIn: boolean;
  focusCardId?: string | null;
  onClearFocus?: () => void;
  onRecordReview: (
    repertoire: Repertoire,
    position: CompiledPosition,
    rating: ReviewRating,
    mistakeNote?: string
  ) => Promise<void>;
  onAcceptAlternative: (
    repertoire: Repertoire,
    fenKey: string,
    alt: AcceptedAlternative
  ) => Promise<void>;
  onLogMistake: (
    repertoire: Repertoire,
    position: CompiledPosition,
    data: {
      playedSan: string;
      playedUci: string;
      cpLoss: number;
      verdict: MoveComparison['verdict'];
      refutationSan: string;
      note: string;
    }
  ) => Promise<void>;
  onInstallStarter: (sourceKey: string) => Promise<void>;
  onOpenInAnalysis: (fen: string, orientation: Side) => void;
  onSignIn: () => Promise<void>;
  onGoToRepertoire: () => void;
}

function formatBreadcrumb(setupSan: string[]): string {
  const parts: string[] = [];
  for (let i = 0; i < setupSan.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const white = setupSan[i];
    const black = setupSan[i + 1];
    parts.push(black ? `${moveNum}. ${white} ${black}` : `${moveNum}. ${white}`);
  }
  return parts.join(' ');
}

function cardToSm2(card?: ReviewCard): Sm2State {
  if (!card) return createInitialSm2State();
  return {
    reps: card.reps,
    intervalDays: card.intervalDays,
    ease: card.ease,
    lapses: card.lapses,
    dueDate: card.dueDate,
    lastReviewedAt: card.lastReviewedAt,
    status: card.status,
    lastMistake: card.lastMistake,
  };
}

function verdictStyle(verdict: MoveComparison['verdict']): string {
  if (verdict === 'Blunder') return 'bg-red-500/20 border-red-500/40 text-red-200';
  if (verdict === 'Mistake') return 'bg-orange-500/20 border-orange-500/40 text-orange-200';
  if (verdict === 'Inaccuracy') return 'bg-amber-500/20 border-amber-500/40 text-amber-200';
  return 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200';
}

export function DrillView({
  repertoires,
  reviewCardsById,
  boardTheme,
  signedIn,
  focusCardId = null,
  onClearFocus,
  onRecordReview,
  onAcceptAlternative,
  onLogMistake,
  onInstallStarter,
  onOpenInAnalysis,
  onSignIn,
  onGoToRepertoire,
}: DrillViewProps) {
  const [selectedRepId, setSelectedRepId] = useState<string>('all');
  const [practiceAll, setPracticeAll] = useState(false);

  // Compile all repertoire positions once per repertoire change
  const allItems: DrillItem[] = useMemo(() => {
    const items: DrillItem[] = [];
    for (const rep of repertoires) {
      if (selectedRepId !== 'all' && rep.id !== selectedRepId) continue;
      const positions = compileRepertoirePositions(rep);
      for (const pos of positions) {
        items.push({
          id: pos.cardKey,
          repertoire: rep,
          position: pos,
          sm2: cardToSm2(reviewCardsById[pos.cardKey]),
        });
      }
    }
    return items;
  }, [repertoires, selectedRepId, reviewCardsById]);

  const stats = useMemo(() => computeDeckStats(allItems.map((i) => i.sm2)), [allItems]);

  // Session queue stores card IDs so live updates to reviewCards/alternatives don't unexpectedly reshuffle mid-card
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [queueCursor, setQueueCursor] = useState(0);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const initializedFilterRef = useRef<string>('');

  const itemMap = useMemo(() => {
    const map = new Map<string, DrillItem>();
    for (const item of allItems) map.set(item.id, item);
    return map;
  }, [allItems]);

  const rebuildQueue = useCallback(
    (forceAll = practiceAll, customRepId = selectedRepId) => {
      const source: DrillItem[] = [];
      for (const rep of repertoires) {
        if (customRepId !== 'all' && rep.id !== customRepId) continue;
        for (const pos of compileRepertoirePositions(rep)) {
          source.push({
            id: pos.cardKey,
            repertoire: rep,
            position: pos,
            sm2: cardToSm2(reviewCardsById[pos.cardKey]),
          });
        }
      }
      const sorted = sortDueCards(source, { includeRelearning: true, includeAll: forceAll });
      setQueueIds(sorted.map((item) => item.id));
      setQueueCursor(0);
      setReviewedCount(0);
      setCorrectCount(0);
    },
    [practiceAll, repertoires, reviewCardsById, selectedRepId]
  );

  // Rebuild queue on deck filter / mode change or first load
  useEffect(() => {
    const filterKey = `${selectedRepId}:${practiceAll}:${repertoires.map((r) => r.id).join(',')}`;
    if (initializedFilterRef.current === filterKey) return;
    initializedFilterRef.current = filterKey;
    rebuildQueue(practiceAll, selectedRepId);
  }, [selectedRepId, practiceAll, repertoires, rebuildQueue]);

  // Support jumping directly to a specific card from Recurring Mistakes
  useEffect(() => {
    if (!focusCardId) return;
    const match = allItems.find((item) => item.id === focusCardId);
    if (match) {
      setQueueIds((prev) => {
        const rest = prev.filter((id) => id !== focusCardId);
        return [focusCardId, ...rest];
      });
      setQueueCursor(0);
      onClearFocus?.();
      return;
    }
    // Check across all repertoires if current filter excluded it
    for (const rep of repertoires) {
      const pos = compileRepertoirePositions(rep).find((p) => p.cardKey === focusCardId);
      if (pos) {
        setSelectedRepId('all');
        setPracticeAll(true);
        setQueueIds([focusCardId]);
        setQueueCursor(0);
        onClearFocus?.();
        break;
      }
    }
  }, [focusCardId, allItems, repertoires, onClearFocus]);

  const currentCardId = queueIds[queueCursor] || null;
  const activeItem = currentCardId ? itemMap.get(currentCardId) || null : null;

  // Per-card interactive state
  const [phase, setPhase] = useState<DrillPhase>('awaiting');
  const [showHint, setShowHint] = useState(false);
  const [usedAssist, setUsedAssist] = useState(false);
  const [matchedMove, setMatchedMove] = useState<ExpectedRepertoireMove | null>(null);
  const [playedMoveInfo, setPlayedMoveInfo] = useState<{
    uci: string;
    san: string;
    from: string;
    to: string;
    fenAfter: string;
  } | null>(null);
  const [curatedMistake, setCuratedMistake] = useState<CuratedMistake | null>(null);
  const [comparison, setComparison] = useState<MoveComparison | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [refuteStep, setRefuteStep] = useState(0); // 0 = right after user mistake
  const [replayingLast, setReplayingLast] = useState(false);
  const [mistakeLoggedForCard, setMistakeLoggedForCard] = useState(false);
  const [savingRating, setSavingRating] = useState(false);
  const [acceptingAlt, setAcceptingAlt] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const compareSeqRef = useRef(0);
  const replayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset per-card state whenever active card changes
  useEffect(() => {
    compareSeqRef.current += 1;
    getSharedEngine().stop();
    if (replayTimerRef.current) {
      clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    setPhase('awaiting');
    setShowHint(false);
    setUsedAssist(false);
    setMatchedMove(null);
    setPlayedMoveInfo(null);
    setCuratedMistake(null);
    setComparison(null);
    setComparing(false);
    setCompareError(null);
    setRefuteStep(0);
    setReplayingLast(false);
    setMistakeLoggedForCard(false);
    setActionMsg(null);
  }, [currentCardId, queueCursor]);

  useEffect(() => {
    return () => {
      compareSeqRef.current += 1;
      getSharedEngine().stop();
      if (replayTimerRef.current) clearTimeout(replayTimerRef.current);
    };
  }, []);

  const refuteSteps = useMemo(() => {
    if (!playedMoveInfo || !comparison?.refutationLineSan?.length) return [];
    return buildPlaybackSteps(playedMoveInfo.fenAfter, comparison.refutationLineSan.slice(0, 6));
  }, [playedMoveInfo, comparison]);

  const handleReplayLastMove = () => {
    const pos = activeItem?.position;
    if (!pos?.prevFen || !pos.lastMove) return;
    if (replayTimerRef.current) clearTimeout(replayTimerRef.current);
    setReplayingLast(true);
    replayTimerRef.current = setTimeout(() => {
      setReplayingLast(false);
      replayTimerRef.current = null;
    }, 600);
  };

  const handleUserMove = async (move: {
    from: string;
    to: string;
    promotion?: string;
    uci: string;
    san: string;
  }) => {
    if (!activeItem || phase !== 'awaiting') return;
    const pos = activeItem.position;
    const matched = pos.expectedMoves.find((m) => m.uci === move.uci);

    let fenAfter = pos.fen;
    let san = move.san;
    try {
      const chess = new Chess(pos.fen);
      const played = chess.move({ from: move.from, to: move.to, promotion: move.promotion });
      if (!played) return;
      fenAfter = chess.fen();
      san = played.san;
    } catch {
      return;
    }

    setActionMsg(null);
    setPlayedMoveInfo({ uci: move.uci, san, from: move.from, to: move.to, fenAfter });

    if (matched) {
      setMatchedMove(matched);
      setPhase('correct');
      setCuratedMistake(null);
      setComparison(null);
      setRefuteStep(0);
      if (!usedAssist) {
        setCorrectCount((c) => c + 1);
      }
      return;
    }

    // Wrong move flow: check curated mistakes + run Stockfish WASM comparison
    const cm = pos.commonMistakes.find((m) => m.uci === move.uci) || null;
    setCuratedMistake(cm);
    setPhase('wrong');
    setUsedAssist(true);
    setRefuteStep(0);
    setComparing(true);
    setCompareError(null);

    const seq = ++compareSeqRef.current;
    const engine = getSharedEngine();
    engine.stop();

    try {
      const res = await engine.compareMove(pos.fen, move.uci, 13);
      if (compareSeqRef.current !== seq) return;
      setComparison(res);
      setComparing(false);
    } catch (err) {
      if (compareSeqRef.current !== seq) return;
      setCompareError(err instanceof Error ? err.message : 'Engine comparison failed.');
      setComparing(false);
    }
  };

  const handleTryAgain = () => {
    compareSeqRef.current += 1;
    getSharedEngine().stop();
    setPhase('awaiting');
    setPlayedMoveInfo(null);
    setCuratedMistake(null);
    setComparison(null);
    setComparing(false);
    setCompareError(null);
    setRefuteStep(0);
    setActionMsg(null);
  };

  const handleShowExpected = () => {
    compareSeqRef.current += 1;
    getSharedEngine().stop();
    setComparing(false);
    setUsedAssist(true);
    setRefuteStep(0);
    setPhase('revealed');
  };

  const handleAcceptAlt = async () => {
    if (!activeItem || !playedMoveInfo || !comparison || comparison.cpLoss > 35) return;
    setAcceptingAlt(true);
    setActionMsg(null);
    try {
      const alt: AcceptedAlternative = {
        uci: playedMoveInfo.uci,
        san: playedMoveInfo.san,
        note: `Engine-verified alternative (${comparison.cpLoss} cp loss vs ${activeItem.position.expectedMoves[0]?.san || 'main line'}).`,
        cpLoss: comparison.cpLoss,
        addedAt: new Date().toISOString(),
      };
      await onAcceptAlternative(activeItem.repertoire, activeItem.position.fenKey, alt);
      setMatchedMove({
        uci: alt.uci,
        san: alt.san,
        why: alt.note,
        hint: '',
        arrows: [{ from: playedMoveInfo.from, to: playedMoveInfo.to, color: 'green' }],
        highlights: [],
        isAlternative: true,
        lineTitle: 'Accepted Alternative',
      });
      setMistakeLoggedForCard(true); // Skip logging as a mistake!
      setPhase('correct');
      setActionMsg(`Added ${alt.san} as an accepted alternative at this position.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not save alternative.');
    } finally {
      setAcceptingAlt(false);
    }
  };

  const handleGrade = async (rating: ReviewRating) => {
    if (!activeItem) return;
    setSavingRating(true);
    setActionMsg(null);
    try {
      const pos = activeItem.position;
      const primaryExpected = pos.expectedMoves[0];
      const shouldLogMistake =
        !mistakeLoggedForCard &&
        playedMoveInfo &&
        primaryExpected &&
        playedMoveInfo.uci !== primaryExpected.uci &&
        !pos.expectedMoves.some((m) => m.uci === playedMoveInfo.uci) &&
        (rating === 'again' || rating === 'hard');

      const mistakeNote =
        shouldLogMistake && playedMoveInfo
          ? `Played ${playedMoveInfo.san} (expected ${primaryExpected.san})${comparison ? ` • ${comparison.verdict}, Δ${comparison.cpLoss}cp` : ''}`
          : rating === 'again' && primaryExpected
            ? `Missed ${primaryExpected.san}`
            : undefined;

      await onRecordReview(activeItem.repertoire, pos, rating, mistakeNote);

      if (shouldLogMistake && playedMoveInfo && primaryExpected) {
        const refutationSan = comparison?.refutationLineSan?.slice(0, 5).join(' ') || curatedMistake?.punishSan || '';
        const note = curatedMistake?.whyWrong || mistakeNote || '';
        await onLogMistake(activeItem.repertoire, pos, {
          playedSan: playedMoveInfo.san,
          playedUci: playedMoveInfo.uci,
          cpLoss: comparison?.cpLoss ?? 0,
          verdict: comparison?.verdict ?? (curatedMistake?.isInaccuracyOnly ? 'Inaccuracy' : 'Mistake'),
          refutationSan,
          note,
        });
        setMistakeLoggedForCard(true);
      }

      setReviewedCount((c) => c + 1);

      // Re-queue "Again" cards later in the same session so relearning reinforces immediately
      if (rating === 'again') {
        setQueueIds((prev) => {
          const insertAt = Math.min(prev.length, queueCursor + 3);
          const next = [...prev];
          next.splice(insertAt, 0, activeItem.id);
          return next;
        });
      }
      setQueueCursor((c) => c + 1);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not save review progress.');
    } finally {
      setSavingRating(false);
    }
  };

  // Board display calculation
  const primaryExpected = activeItem?.position.expectedMoves[0] || null;

  const boardFen = useMemo(() => {
    if (!activeItem) return START_FEN;
    const pos = activeItem.position;
    if (replayingLast && pos.prevFen) return pos.prevFen;
    if (phase === 'correct' && playedMoveInfo) return playedMoveInfo.fenAfter;
    if (phase === 'wrong' && playedMoveInfo) {
      if (refuteStep > 0 && refuteSteps[refuteStep - 1]) {
        return refuteSteps[refuteStep - 1].fen;
      }
      return playedMoveInfo.fenAfter;
    }
    return pos.fen;
  }, [activeItem, replayingLast, phase, playedMoveInfo, refuteStep, refuteSteps]);

  const boardLastMove = useMemo(() => {
    if (!activeItem || replayingLast) return null;
    const pos = activeItem.position;
    if (phase === 'correct' && playedMoveInfo) {
      return { from: playedMoveInfo.from, to: playedMoveInfo.to };
    }
    if (phase === 'wrong' && playedMoveInfo) {
      if (refuteStep > 0 && refuteSteps[refuteStep - 1]) {
        const s = refuteSteps[refuteStep - 1];
        return { from: s.from, to: s.to };
      }
      return { from: playedMoveInfo.from, to: playedMoveInfo.to };
    }
    return pos.lastMove ? { from: pos.lastMove.from, to: pos.lastMove.to } : null;
  }, [activeItem, replayingLast, phase, playedMoveInfo, refuteStep, refuteSteps]);

  const boardArrows: BoardArrow[] = useMemo(() => {
    if (!activeItem) return [];
    const arrows: BoardArrow[] = [];
    if (phase === 'correct') {
      const m = matchedMove || primaryExpected;
      if (m?.arrows?.length) return m.arrows;
      if (m && m.uci.length >= 4) {
        return [{ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: 'green' }];
      }
      return [];
    }
    if (phase === 'wrong') {
      if (refuteStep === 0) {
        if (comparison?.oppThreatUci && comparison.oppThreatUci.length >= 4) {
          arrows.push({
            from: comparison.oppThreatUci.slice(0, 2),
            to: comparison.oppThreatUci.slice(2, 4),
            color: 'red',
          });
        } else if (curatedMistake?.punishUci && curatedMistake.punishUci.length >= 4) {
          arrows.push({
            from: curatedMistake.punishUci.slice(0, 2),
            to: curatedMistake.punishUci.slice(2, 4),
            color: 'red',
          });
        }
      } else if (refuteSteps[refuteStep]) {
        const next = refuteSteps[refuteStep];
        arrows.push({ from: next.from, to: next.to, color: 'red' });
      }
      return arrows;
    }
    if (phase === 'revealed') {
      if (playedMoveInfo) {
        arrows.push({ from: playedMoveInfo.from, to: playedMoveInfo.to, color: 'orange' });
      }
      if (primaryExpected?.arrows?.length) {
        arrows.push(...primaryExpected.arrows);
      } else if (primaryExpected && primaryExpected.uci.length >= 4) {
        arrows.push({
          from: primaryExpected.uci.slice(0, 2),
          to: primaryExpected.uci.slice(2, 4),
          color: 'green',
        });
      }
      return arrows;
    }
    return [];
  }, [activeItem, phase, matchedMove, primaryExpected, refuteStep, refuteSteps, comparison, curatedMistake, playedMoveInfo]);

  const boardHighlights: SquareHighlight[] = useMemo(() => {
    if (!activeItem) return [];
    if (phase === 'awaiting' && showHint && primaryExpected && primaryExpected.uci.length >= 2) {
      return [{ sq: primaryExpected.uci.slice(0, 2), color: 'green' }];
    }
    if (phase === 'correct') {
      return (matchedMove || primaryExpected)?.highlights || [];
    }
    if (phase === 'revealed') {
      return primaryExpected?.highlights || [];
    }
    return [];
  }, [activeItem, phase, showHint, primaryExpected, matchedMove]);

  const boardBadge: { square: string; classification: MoveClassification } | null = useMemo(() => {
    if (phase === 'wrong' && refuteStep === 0 && playedMoveInfo && comparison) {
      return { square: playedMoveInfo.to, classification: comparison.classification };
    }
    if (phase === 'correct' && playedMoveInfo) {
      return { square: playedMoveInfo.to, classification: 'best' };
    }
    return null;
  }, [phase, refuteStep, playedMoveInfo, comparison]);

  const intervalPreview = useMemo(() => {
    if (!activeItem) return null;
    return previewIntervals(activeItem.sm2);
  }, [activeItem]);

  const evalForBar = useMemo(() => {
    if (phase === 'wrong' && comparison) {
      return { cp: comparison.evalAfterCp, mate: null };
    }
    if ((phase === 'correct' || phase === 'revealed') && comparison) {
      return { cp: comparison.evalBeforeCp, mate: null };
    }
    return { cp: 0, mate: null };
  }, [phase, comparison]);

  if (repertoires.length === 0) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 text-center max-w-xl mx-auto space-y-4">
        <BookOpen className="w-10 h-10 text-[var(--accent-bright)] mx-auto" />
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold">No Opening Repertoires Yet</h2>
          <p className="text-sm text-[var(--fg-muted)] m-0">
            Add a starter repertoire pack or import your own PGN lines to begin spaced-repetition opening drills.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => void onInstallStarter('colle_zukertort')}
            className="px-4 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer hover:opacity-90"
          >
            Add Colle-Zukertort
          </button>
          <button
            type="button"
            onClick={() => void onInstallStarter('french_defense')}
            className="px-4 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs font-semibold cursor-pointer hover:bg-[var(--surface-hover)]"
          >
            Add French Defense
          </button>
          <button
            type="button"
            onClick={onGoToRepertoire}
            className="px-4 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs font-medium cursor-pointer hover:bg-[var(--surface-hover)]"
          >
            Browse Starter Gallery
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Deck Filter & Stats Bar */}
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedRepId}
            onChange={(e) => setSelectedRepId(e.target.value)}
            aria-label="Filter repertoire"
            className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--fg)] focus:outline-none focus:border-[var(--accent)]"
          >
            <option value="all">All Repertoires ({repertoires.length})</option>
            {repertoires.map((rep) => (
              <option key={rep.id} value={rep.id}>
                {rep.name} ({rep.side === 'white' ? 'White' : 'Black'})
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setPracticeAll(false)}
              className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                !practiceAll ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              Due Now ({stats.due})
            </button>
            <button
              type="button"
              onClick={() => setPracticeAll(true)}
              className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                practiceAll ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              Practice All ({stats.total})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
          <span className="px-2 py-1 rounded-md bg-red-500/15 text-red-200 border border-red-500/25">
            Relearning: {stats.relearning}
          </span>
          <span className="px-2 py-1 rounded-md bg-amber-500/15 text-amber-200 border border-amber-500/25">
            Due: {stats.due}
          </span>
          <span className="px-2 py-1 rounded-md bg-blue-500/15 text-blue-200 border border-blue-500/25">
            New: {stats.newCount}
          </span>
          <span className="px-2 py-1 rounded-md bg-emerald-500/15 text-emerald-200 border border-emerald-500/25">
            Mastered: {stats.mastered}
          </span>
        </div>
      </div>

      {!signedIn && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/80 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
          <span>
            Drilling locally as a guest. Progress will stay only in this session until you sign in with Google.
          </span>
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="px-2.5 py-1 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] font-semibold cursor-pointer hover:opacity-90"
          >
            Sign in to Save
          </button>
        </div>
      )}

      {!activeItem ? (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 text-center max-w-xl mx-auto space-y-4">
          <Trophy className="w-11 h-11 text-emerald-400 mx-auto" />
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold">
              {reviewedCount > 0 ? 'Session Complete!' : 'All Caught Up!'}
            </h2>
            <p className="text-sm text-[var(--fg-muted)] m-0">
              {reviewedCount > 0
                ? `Reviewed ${reviewedCount} position${reviewedCount === 1 ? '' : 's'} (${correctCount} solved cleanly on the first try).`
                : 'No positions are currently due in this deck filter.'}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPracticeAll(true);
                rebuildQueue(true, selectedRepId);
              }}
              className="px-4 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer hover:opacity-90"
            >
              Practice All Positions
            </button>
            <button
              type="button"
              onClick={() => rebuildQueue(false, selectedRepId)}
              className="px-4 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs font-medium cursor-pointer hover:bg-[var(--surface-hover)]"
            >
              Refresh Queue
            </button>
            <button
              type="button"
              onClick={onGoToRepertoire}
              className="px-4 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs font-medium cursor-pointer hover:bg-[var(--surface-hover)]"
            >
              Browse Starter Packs
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,540px)_1fr] gap-4 sm:gap-6 items-start">
          {/* Left: EvalBar + ChessBoard */}
          <section className="space-y-3">
            <div className="flex items-stretch gap-2">
              <EvalBar
                evalCp={phase === 'awaiting' ? 0 : evalForBar.cp}
                mateIn={null}
                orientation={activeItem.position.side}
              />
              <div className="flex-1 min-w-0">
                <ChessBoard
                  fen={boardFen}
                  orientation={activeItem.position.side}
                  theme={boardTheme}
                  interactive={phase === 'awaiting'}
                  allowColor={phase === 'awaiting' ? activeItem.position.side : 'none'}
                  lastMove={boardLastMove}
                  arrows={boardArrows}
                  highlights={boardHighlights}
                  badge={boardBadge}
                  onMove={(m) => void handleUserMove(m)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3 py-2 text-xs">
              <div className="flex items-center gap-2 text-[var(--fg-muted)]">
                <span className="font-mono tabular-nums font-semibold text-[var(--fg)]">
                  Card {Math.min(queueCursor + 1, queueIds.length)} / {queueIds.length}
                </span>
                <span className="uppercase px-1.5 py-0.5 rounded bg-[var(--surface-2)] text-[10px] font-bold">
                  {activeItem.sm2.status}
                </span>
                {activeItem.sm2.lapses > 0 && (
                  <span className="text-red-300">Lapses: {activeItem.sm2.lapses}</span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {activeItem.position.prevFen && activeItem.position.lastMove && (
                  <button
                    type="button"
                    onClick={handleReplayLastMove}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Replay Last
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenInAnalysis(activeItem.position.fen, activeItem.position.side)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Microscope className="w-3 h-3" />
                  Analyze
                </button>
              </div>
            </div>
          </section>

          {/* Right: Prompt, Feedback, Refutation Stepper & SM-2 Grading */}
          <section className="space-y-4 min-w-0">
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                    <span className="px-2 py-0.5 rounded bg-[var(--accent)]/15 text-[var(--accent-bright)] border border-[var(--accent)]/30">
                      {activeItem.repertoire.name}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--surface-2)] text-[var(--fg-muted)] capitalize">
                      Play {activeItem.position.side}
                    </span>
                    {activeItem.position.lineIds.length > 1 && (
                      <span
                        className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-200 border border-blue-500/30"
                        title={`Reached from ${activeItem.position.lineTitles.join(' / ')}`}
                      >
                        Transposes ({activeItem.position.lineIds.length} lines)
                      </span>
                    )}
                  </div>
                  <h2 className="text-base font-semibold leading-snug">
                    {activeItem.position.lineTitles[0]}
                  </h2>
                </div>
              </div>

              {activeItem.position.setupSan.length > 0 && (
                <div className="rounded-lg bg-[var(--surface-2)] border border-[var(--border)] px-3 py-2 text-xs font-mono text-[var(--fg-muted)] leading-relaxed">
                  {formatBreadcrumb(activeItem.position.setupSan)}
                </div>
              )}

              {activeItem.position.goal && (
                <p className="text-xs text-[var(--fg-muted)] m-0 leading-relaxed">
                  <strong className="text-[var(--fg)]">Plan:</strong> {activeItem.position.goal}
                </p>
              )}

              {activeItem.sm2.lastMistake && phase === 'awaiting' && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-200 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    <strong>Last miss:</strong> {activeItem.sm2.lastMistake}
                  </span>
                </div>
              )}

              {/* Awaiting controls */}
              {phase === 'awaiting' && (
                <div className="space-y-3 pt-1">
                  <div className="rounded-lg border border-dashed border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2.5 text-xs text-[var(--fg)]">
                    Play your repertoire move for <strong>{activeItem.position.side}</strong> on the board.
                    {activeItem.position.expectedMoves.length > 1 && (
                      <span className="text-[var(--fg-muted)]">
                        {' '}
                        ({activeItem.position.expectedMoves.length} accepted moves stored for this position.)
                      </span>
                    )}
                  </div>

                  {showHint && (
                    <div className="rounded-lg bg-blue-500/10 border border-blue-500/30 px-3 py-2 text-xs text-blue-100 flex items-start gap-2">
                      <Lightbulb className="w-4 h-4 text-blue-300 shrink-0 mt-0.5" />
                      <span>
                        {primaryExpected?.hint ||
                          'Look at the highlighted starting square for the piece you should move.'}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHint(true);
                        setUsedAssist(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-amber-300" />
                      Hint
                    </button>
                    <button
                      type="button"
                      onClick={handleShowExpected}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Reveal Answer
                    </button>
                  </div>
                </div>
              )}

              {/* Wrong move feedback + Stockfish comparison + refutation stepper */}
              {phase === 'wrong' && playedMoveInfo && (
                <div className="space-y-3 pt-1">
                  <div className="rounded-xl border border-orange-500/35 bg-orange-500/10 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold text-orange-100">
                        <AlertTriangle className="w-4 h-4 text-orange-300" />
                        <span>Not your repertoire move: {playedMoveInfo.san}</span>
                      </div>
                      {comparison && (
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${verdictStyle(comparison.verdict)}`}
                        >
                          {comparison.verdict} (Δ{comparison.cpLoss} cp)
                        </span>
                      )}
                    </div>

                    {curatedMistake && (
                      <p className="text-xs text-[var(--fg)] m-0 leading-relaxed">
                        {curatedMistake.whyWrong}
                      </p>
                    )}

                    {comparing ? (
                      <div className="flex items-center gap-2 text-xs text-[var(--fg-muted)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                        Checking {playedMoveInfo.san} with Stockfish 18...
                      </div>
                    ) : compareError ? (
                      <div role="alert" className="text-xs text-red-200">
                        {compareError}
                      </div>
                    ) : comparison ? (
                      <div className="space-y-2 text-xs">
                        <div className="flex flex-wrap items-center gap-3 text-[var(--fg-muted)]">
                          <span className="inline-flex items-center gap-1">
                            <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                            Eval: <strong className="text-[var(--fg)] font-mono">{comparison.bestEvalStr}</strong> →{' '}
                            <strong className="text-[var(--fg)] font-mono">{comparison.playedEvalStr}</strong>
                          </span>
                          <span>
                            Best move: <strong className="text-emerald-300 font-mono">{comparison.bestSan}</strong>
                          </span>
                          {comparison.oppThreatSan && (
                            <span>
                              Threat: <strong className="text-red-300 font-mono">{comparison.oppThreatSan}</strong>
                            </span>
                          )}
                        </div>

                        {refuteSteps.length > 0 && (
                          <div className="rounded-lg bg-[var(--surface)]/80 border border-[var(--border)] p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-red-200">
                                Opponent&apos;s Refutation Line (red arrow)
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={refuteStep === 0}
                                  onClick={() => setRefuteStep((s) => Math.max(0, s - 1))}
                                  className="p-1 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                                  title="Previous refutation ply"
                                >
                                  <ChevronLeft className="w-3.5 h-3.5" />
                                </button>
                                <span className="font-mono text-[11px] tabular-nums px-1">
                                  {refuteStep}/{refuteSteps.length}
                                </span>
                                <button
                                  type="button"
                                  disabled={refuteStep >= refuteSteps.length}
                                  onClick={() => setRefuteStep((s) => Math.min(refuteSteps.length, s + 1))}
                                  className="p-1 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                                  title="Next refutation ply"
                                >
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1 font-mono text-[11px]">
                              {refuteSteps.map((st, idx) => (
                                <button
                                  key={`${st.uci}-${idx}`}
                                  type="button"
                                  onClick={() => setRefuteStep(idx + 1)}
                                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                    refuteStep === idx + 1
                                      ? 'bg-red-500/30 text-red-100 font-bold'
                                      : 'bg-[var(--surface-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleTryAgain}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer hover:opacity-90"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Try Again
                    </button>
                    <button
                      type="button"
                      onClick={handleShowExpected}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Show Expected Move
                    </button>
                    {comparison && comparison.cpLoss <= 35 && (
                      <button
                        type="button"
                        disabled={acceptingAlt}
                        onClick={() => void handleAcceptAlt()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {acceptingAlt ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        Accept as Alternative (Δ{comparison.cpLoss} cp)
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Correct / Revealed Explanation + SM-2 Grading */}
              {(phase === 'correct' || phase === 'revealed') && (
                <div className="space-y-3 pt-1">
                  <div
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      phase === 'correct'
                        ? 'border-emerald-500/35 bg-emerald-500/10'
                        : 'border-blue-500/35 bg-blue-500/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        {phase === 'correct' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Sparkles className="w-4 h-4 text-blue-300" />
                        )}
                        <span>
                          {phase === 'correct'
                            ? `Correct! ${matchedMove?.san || primaryExpected?.san}`
                            : `Expected move: ${primaryExpected?.san}`}
                        </span>
                      </div>
                      {matchedMove?.isAlternative && (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 text-[10px] font-semibold">
                          Alternative
                        </span>
                      )}
                    </div>

                    {(matchedMove?.why || primaryExpected?.why) && (
                      <p className="text-xs text-[var(--fg)] m-0 leading-relaxed">
                        {matchedMove?.why || primaryExpected?.why}
                      </p>
                    )}

                    {activeItem.position.takeaway && (
                      <p className="text-xs text-[var(--fg-muted)] m-0 pt-1 border-t border-white/10">
                        <strong className="text-[var(--fg)]">Takeaway:</strong> {activeItem.position.takeaway}
                      </p>
                    )}

                    {activeItem.position.nextOpponentMove && (
                      <p className="text-[11px] text-[var(--fg-muted)] m-0">
                        Typical reply: <strong className="font-mono text-[var(--fg)]">{activeItem.position.nextOpponentMove.san}</strong>
                        {activeItem.position.nextOpponentMove.why
                          ? ` — ${activeItem.position.nextOpponentMove.why}`
                          : ''}
                      </p>
                    )}
                  </div>

                  {intervalPreview && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                        <span>Rate how well you knew this position:</span>
                        <span>
                          Recommended:{' '}
                          <strong className="text-[var(--fg)]">
                            {usedAssist ? 'Hard' : 'Good'}
                          </strong>
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        {(
                          [
                            { rating: 'again', label: 'Again', cls: 'border-red-500/40 bg-red-500/15 hover:bg-red-500/25 text-red-100' },
                            { rating: 'hard', label: 'Hard', cls: 'border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100' },
                            { rating: 'good', label: 'Good', cls: 'border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100' },
                            { rating: 'easy', label: 'Easy', cls: 'border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 text-blue-100' },
                          ] as const
                        ).map((btn) => {
                          const recommended =
                            (usedAssist && btn.rating === 'hard') || (!usedAssist && btn.rating === 'good');
                          return (
                            <button
                              key={btn.rating}
                              type="button"
                              disabled={savingRating}
                              onClick={() => void handleGrade(btn.rating)}
                              className={`flex flex-col items-center justify-center rounded-xl border py-2.5 px-2 cursor-pointer transition-colors disabled:opacity-50 ${btn.cls} ${
                                recommended ? 'ring-2 ring-white/40' : ''
                              }`}
                            >
                              <span className="text-xs font-bold">{btn.label}</span>
                              <span className="text-[11px] opacity-85 font-mono">
                                {formatIntervalDays(intervalPreview[btn.rating])}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {actionMsg && (
                <div
                  role="alert"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--fg)]"
                >
                  {actionMsg}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
