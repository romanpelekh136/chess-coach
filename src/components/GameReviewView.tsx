import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Activity,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  FlipVertical2,
  FolderOpen,
  Layers,
  Loader2,
  Microscope,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Trophy,
  Undo2,
  X,
} from 'lucide-react';
import { ChessBoard } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { EvalGraph } from './EvalGraph';
import { CLASSIFICATION_META, formatEval } from '../engine/accuracy';
import { buildPlaybackSteps, normalizeFen, START_FEN } from '../engine/fen';
import {
  analyzeFullGame,
  buildAnkiLineFromGameMove,
  createEmptyClassificationCounts,
  parsePgnGame,
  SAMPLE_REVIEW_PGN,
  type ParsedGame,
} from '../engine/gameAnalyzer';
import { getSharedEngine } from '../engine/stockfishWorker';
import { fetchChessComGames, fetchLichessGames } from '../lib/gamesApi';
import type {
  AnalyzedMove,
  BoardArrow,
  BoardTheme,
  ClassificationCounts,
  GameReview,
  GameSource,
  ImportedGameSummary,
  MoveClassification,
  MoveComparison,
  PositionEval,
  Repertoire,
  RepertoireLine,
  Side,
  UserProfile,
} from '../types';

type ImportTab = 'chesscom' | 'lichess' | 'pgn' | 'saved';

interface SandboxEntry {
  fen: string;
  san: string;
  uci: string;
  from: string;
  to: string;
  label: string;
}

interface LinePreviewState {
  kind: 'best' | 'threat';
  label: string;
  startFen: string;
  steps: ReturnType<typeof buildPlaybackSteps>;
  index: number; // 0 = startFen, 1..steps.length = after step[index-1]
}

interface RetryFeedback {
  status: 'solved' | 'retry' | 'revealed';
  playedSan?: string;
  verdictText: string;
  comparison?: MoveComparison;
}

export interface GameReviewViewProps {
  currentUid: string;
  profile: UserProfile;
  boardTheme: BoardTheme;
  signedIn: boolean;
  repertoires: Repertoire[];
  savedReviews: GameReview[];
  settingsOpen: boolean;
  onSaveReview: (review: GameReview) => Promise<GameReview>;
  onDeleteReview: (reviewId: string) => Promise<void>;
  onAddPositionToAnki: (
    targetRepId: string | 'new_mistakes_pack',
    targetSide: Side,
    line: RepertoireLine,
    fenKey: string
  ) => Promise<{ repertoireId: string; cardId: string }>;
  onDrillPosition: (cardId: string) => void;
  onOpenInAnalysis: (fen: string, orientation: Side) => void;
  onSignIn: () => Promise<void>;
}

const SUMMARY_BADGE_ORDER: MoveClassification[] = [
  'book',
  'great',
  'best',
  'inaccuracy',
  'mistake',
  'blunder',
];

function formatShortDate(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function outcomeBadgeForGame(
  result: ImportedGameSummary['result'],
  userSide: Side | null
): { label: string; cls: string } {
  if (result === '1/2-1/2') {
    return { label: 'Draw', cls: 'bg-slate-500/20 text-slate-200 border-slate-500/35' };
  }
  if (userSide && result !== '*') {
    const won =
      (result === '1-0' && userSide === 'white') || (result === '0-1' && userSide === 'black');
    return won
      ? { label: 'Win', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/35' }
      : { label: 'Loss', cls: 'bg-red-500/20 text-red-200 border-red-500/35' };
  }
  return { label: result, cls: 'bg-[var(--surface-2)] text-[var(--fg-muted)] border-[var(--border)]' };
}

function makeTempReviewId(uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'visitor';
  return `${safeUid}_gr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildPartialReview(
  parsed: ParsedGame,
  uid: string,
  source: GameSource,
  sourceUrl: string,
  userSide: Side,
  depth: number,
  moves: AnalyzedMove[] = [],
  timeControlFallback = ''
): GameReview {
  const now = new Date().toISOString();
  const title = parsed.opening
    ? `${parsed.opening}: ${parsed.white} vs ${parsed.black}`
    : `${parsed.white} vs ${parsed.black}`;
  return {
    id: makeTempReviewId(uid),
    uid,
    source,
    sourceUrl: sourceUrl || parsed.sourceUrl,
    title: title.slice(0, 120),
    white: parsed.white,
    black: parsed.black,
    whiteRating: parsed.whiteRating,
    blackRating: parsed.blackRating,
    result: parsed.result,
    userSide,
    opening: parsed.opening,
    timeControl: timeControlFallback || parsed.timeControl,
    playedAt: parsed.playedAt,
    startFen: parsed.startFen,
    pgn: parsed.pgn,
    depth,
    moveCount: parsed.moves.length,
    whiteAccuracy: 0,
    blackAccuracy: 0,
    whiteCounts: createEmptyClassificationCounts(),
    blackCounts: createEmptyClassificationCounts(),
    moves,
    createdAt: now,
    updatedAt: now,
  };
}

function countMistakes(counts: ClassificationCounts): number {
  return counts.blunder + counts.mistake;
}

export function GameReviewView({
  currentUid,
  profile,
  boardTheme,
  signedIn,
  repertoires,
  savedReviews,
  settingsOpen,
  onSaveReview,
  onDeleteReview,
  onAddPositionToAnki,
  onDrillPosition,
  onOpenInAnalysis,
  onSignIn,
}: GameReviewViewProps) {
  // Import panel state
  const [importOpen, setImportOpen] = useState(true);
  const [importTab, setImportTab] = useState<ImportTab>('chesscom');
  const [ccUser, setCcUser] = useState(profile.chessComUsername || '');
  const [liUser, setLiUser] = useState(profile.lichessUsername || '');
  const [ccGames, setCcGames] = useState<ImportedGameSummary[]>([]);
  const [liGames, setLiGames] = useState<ImportedGameSummary[]>([]);
  const [fetchingSource, setFetchingSource] = useState<'chesscom' | 'lichess' | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [pgnText, setPgnText] = useState('');
  const [pgnSide, setPgnSide] = useState<Side>('white');
  const [analysisDepth, setAnalysisDepth] = useState<number>(12);

  // Sync usernames from profile when profile loads and local inputs are empty
  useEffect(() => {
    if (profile.chessComUsername && !ccUser) setCcUser(profile.chessComUsername);
  }, [profile.chessComUsername, ccUser]);
  useEffect(() => {
    if (profile.lichessUsername && !liUser) setLiUser(profile.lichessUsername);
  }, [profile.lichessUsername, liUser]);

  // Active review state
  const [review, setReview] = useState<GameReview | null>(null);
  const [startEval, setStartEval] = useState<{ cp: number; mateIn: number | null }>({ cp: 0, mateIn: null });
  const [plyIndex, setPlyIndex] = useState(0);
  const [orientation, setOrientation] = useState<Side>('white');

  // Analysis progress state
  const [analyzingGame, setAnalyzingGame] = useState(false);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Arrow toggles
  const [showBestArrow, setShowBestArrow] = useState(true);
  const [showThreatArrow, setShowThreatArrow] = useState(true);

  // Save state
  const [isSaved, setIsSaved] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Variation sandbox state
  const [sandboxActive, setSandboxActive] = useState(false);
  const [sandboxAnchorPly, setSandboxAnchorPly] = useState(0);
  const [sandboxBaseFen, setSandboxBaseFen] = useState(START_FEN);
  const [sandboxMoves, setSandboxMoves] = useState<SandboxEntry[]>([]);
  const [sandboxCursor, setSandboxCursor] = useState(0);
  const [sandboxEval, setSandboxEval] = useState<PositionEval | null>(null);
  const [sandboxEvaluating, setSandboxEvaluating] = useState(false);
  const sandboxSeqRef = useRef(0);

  // Line playback preview state
  const [linePreview, setLinePreview] = useState<LinePreviewState | null>(null);

  // Retry My Mistakes state
  const [retryMode, setRetryMode] = useState(false);
  const [retryIdx, setRetryIdx] = useState(0);
  const [retryFeedback, setRetryFeedback] = useState<RetryFeedback | null>(null);
  const [retryChecking, setRetryChecking] = useState(false);
  const [retrySolvedPlies, setRetrySolvedPlies] = useState<number[]>([]);

  // Add-to-Anki drawer state
  const [ankiOpen, setAnkiOpen] = useState(false);
  const [ankiTargetRep, setAnkiTargetRep] = useState<string>('new_mistakes_pack');
  const [ankiMode, setAnkiMode] = useState<'played_turn' | 'after_position'>('played_turn');
  const [ankiNote, setAnkiNote] = useState('');
  const [ankiSaving, setAnkiSaving] = useState(false);
  const [ankiResult, setAnkiResult] = useState<{ cardId: string; label: string } | null>(null);
  const [ankiError, setAnkiError] = useState<string | null>(null);

  // Stop running engine jobs on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      getSharedEngine().stop();
    };
  }, []);

  const exitTransientModes = useCallback(() => {
    setSandboxActive(false);
    setSandboxMoves([]);
    setSandboxCursor(0);
    setSandboxEval(null);
    setLinePreview(null);
    setAnkiOpen(false);
    setAnkiResult(null);
    setAnkiError(null);
  }, []);

  // Derive retry targets for user's side: blunder + mistake (fallback to inaccuracy)
  const retryTargets: AnalyzedMove[] = useMemo(() => {
    if (!review || !analysisComplete) return [];
    const mover = review.userSide === 'white' ? 'w' : 'b';
    const severe = review.moves.filter(
      (m) => m.mover === mover && (m.classification === 'blunder' || m.classification === 'mistake')
    );
    if (severe.length > 0) return severe;
    return review.moves.filter((m) => m.mover === mover && m.classification === 'inaccuracy');
  }, [review, analysisComplete]);

  const mistakePlies: number[] = useMemo(() => {
    if (!review) return [];
    return review.moves
      .filter((m) => m.classification === 'blunder' || m.classification === 'mistake')
      .map((m) => m.ply);
  }, [review]);

  const currentRetryMove = retryMode ? retryTargets[retryIdx] || null : null;
  const activeMove: AnalyzedMove | null =
    review && plyIndex > 0 ? review.moves[plyIndex - 1] || null : null;

  // Live Stockfish evaluation while exploring a variation in sandbox mode
  const sandboxFen =
    sandboxCursor === 0 ? sandboxBaseFen : sandboxMoves[sandboxCursor - 1]?.fen || sandboxBaseFen;

  useEffect(() => {
    if (!sandboxActive || analyzingGame) return;
    const seq = ++sandboxSeqRef.current;
    const engine = getSharedEngine();
    engine.stop();
    setSandboxEvaluating(true);

    engine
      .analyze(sandboxFen, {
        depth: 13,
        multipv: 3,
        onProgress: (partial) => {
          if (sandboxSeqRef.current === seq) {
            setSandboxEval(partial);
          }
        },
      })
      .then((res) => {
        if (sandboxSeqRef.current === seq) {
          setSandboxEval(res);
          setSandboxEvaluating(false);
        }
      })
      .catch(() => {
        if (sandboxSeqRef.current === seq) {
          setSandboxEvaluating(false);
        }
      });

    return () => {
      if (sandboxSeqRef.current === seq) {
        engine.stop();
      }
    };
  }, [sandboxActive, sandboxFen, analyzingGame]);

  const startAnalysis = useCallback(
    async (
      pgn: string,
      opts: {
        source: GameSource;
        sourceUrl?: string;
        userSide?: Side | null;
        timeControl?: string;
      }
    ) => {
      abortRef.current?.abort();
      getSharedEngine().clearQueue();
      exitTransientModes();
      setRetryMode(false);
      setRetryFeedback(null);
      setRetrySolvedPlies([]);
      setImportError(null);
      setAnalysisError(null);
      setSaveMessage(null);
      setIsSaved(false);

      let parsed: ParsedGame;
      try {
        parsed = parsePgnGame(pgn, {
          preferredUsernames: [profile.chessComUsername, profile.lichessUsername, ccUser, liUser],
        });
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Could not parse PGN.');
        return;
      }

      const resolvedSide: Side = opts.userSide || parsed.detectedSide || 'white';
      const draft = buildPartialReview(
        parsed,
        currentUid,
        opts.source,
        opts.sourceUrl || '',
        resolvedSide,
        analysisDepth,
        [],
        opts.timeControl || ''
      );

      setReview(draft);
      setStartEval({ cp: 0, mateIn: null });
      setPlyIndex(0);
      setOrientation(resolvedSide);
      setImportOpen(false);
      setAnalysisComplete(false);
      setAnalyzingGame(true);
      setProgress({ completed: 0, total: parsed.moves.length + 1 });

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const result = await analyzeFullGame(parsed, getSharedEngine(), {
          depth: analysisDepth,
          repertoires,
          signal: controller.signal,
          onProgress: (p) => {
            if (controller.signal.aborted) return;
            setProgress({ completed: p.completed, total: p.total });
            setReview((prev) =>
              prev && prev.id === draft.id ? { ...prev, moves: p.partialMoves } : prev
            );
          },
        });
        if (controller.signal.aborted) return;
        setStartEval({ cp: result.startEvalCp, mateIn: result.startMateIn });
        setReview((prev) =>
          prev && prev.id === draft.id
            ? {
                ...prev,
                moves: result.moves,
                whiteAccuracy: result.whiteAccuracy,
                blackAccuracy: result.blackAccuracy,
                whiteCounts: result.whiteCounts,
                blackCounts: result.blackCounts,
                updatedAt: new Date().toISOString(),
              }
            : prev
        );
        setAnalysisComplete(true);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setAnalysisError('Analysis cancelled. Partial evaluations remain available.');
        } else {
          setAnalysisError(
            err instanceof Error ? err.message : 'Stockfish could not finish analyzing this game.'
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setAnalyzingGame(false);
        }
      }
    },
    [
      analysisDepth,
      ccUser,
      currentUid,
      exitTransientModes,
      liUser,
      profile.chessComUsername,
      profile.lichessUsername,
      repertoires,
    ]
  );

  const handleCancelAnalysis = () => {
    abortRef.current?.abort();
    getSharedEngine().clearQueue();
    setAnalyzingGame(false);
  };

  const handleFetchChessCom = async () => {
    const u = ccUser.trim();
    if (!u) {
      setImportError('Enter a Chess.com username.');
      return;
    }
    setFetchingSource('chesscom');
    setImportError(null);
    try {
      const games = await fetchChessComGames(u, 15);
      setCcGames(games);
      if (games.length === 0) {
        setImportError(`No standard chess games with PGN found for "${u}".`);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not fetch Chess.com games.');
    } finally {
      setFetchingSource(null);
    }
  };

  const handleFetchLichess = async () => {
    const u = liUser.trim();
    if (!u) {
      setImportError('Enter a Lichess username.');
      return;
    }
    setFetchingSource('lichess');
    setImportError(null);
    try {
      const games = await fetchLichessGames(u, 15);
      setLiGames(games);
      if (games.length === 0) {
        setImportError(`No standard games found for "${u}".`);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not fetch Lichess games.');
    } finally {
      setFetchingSource(null);
    }
  };

  const handleOpenSavedReview = (saved: GameReview) => {
    abortRef.current?.abort();
    getSharedEngine().stop();
    exitTransientModes();
    setRetryMode(false);
    setRetryFeedback(null);
    setRetrySolvedPlies([]);
    setAnalysisError(null);
    setSaveMessage(null);
    setReview(saved);
    setStartEval({
      cp: saved.moves[0]?.evalBeforeCp ?? 0,
      mateIn: saved.moves[0]?.mateBefore ?? null,
    });
    setPlyIndex(0);
    setOrientation(saved.userSide);
    setAnalysisComplete(true);
    setAnalyzingGame(false);
    setIsSaved(true);
    setImportOpen(false);
  };

  const handleSaveCurrentReview = async () => {
    if (!review || !analysisComplete || savingReview) return;
    setSavingReview(true);
    setSaveMessage(null);
    try {
      const saved = await onSaveReview(review);
      setReview(saved);
      setIsSaved(true);
      setSaveMessage('Game review saved to your account.');
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Could not save game review.');
    } finally {
      setSavingReview(false);
    }
  };

  const jumpToPly = useCallback(
    (nextPly: number) => {
      if (!review) return;
      const maxPly = review.moves.length;
      const clamped = Math.max(0, Math.min(maxPly, nextPly));
      exitTransientModes();
      setPlyIndex(clamped);
    },
    [exitTransientModes, review]
  );

  const jumpPrevMistake = useCallback(() => {
    if (mistakePlies.length === 0) return;
    const prev = [...mistakePlies].reverse().find((p) => p < plyIndex);
    jumpToPly(prev ?? mistakePlies[mistakePlies.length - 1]);
  }, [jumpToPly, mistakePlies, plyIndex]);

  const jumpNextMistake = useCallback(() => {
    if (mistakePlies.length === 0) return;
    const next = mistakePlies.find((p) => p > plyIndex);
    jumpToPly(next ?? mistakePlies[0]);
  }, [jumpToPly, mistakePlies, plyIndex]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || settingsOpen || !review) {
        return;
      }
      if (retryMode) return;
      if (sandboxActive) {
        if (e.key === 'Escape') {
          exitTransientModes();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setSandboxCursor((c) => Math.max(0, c - 1));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setSandboxCursor((c) => Math.min(sandboxMoves.length, c + 1));
        } else if (e.key === 'f' || e.key === 'F') {
          setOrientation((o) => (o === 'white' ? 'black' : 'white'));
        }
        return;
      }
      if (linePreview) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setLinePreview((lp) => (lp ? { ...lp, index: Math.max(0, lp.index - 1) } : null));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setLinePreview((lp) =>
            lp ? { ...lp, index: Math.min(lp.steps.length, lp.index + 1) } : null
          );
        } else if (e.key === 'Escape') {
          setLinePreview(null);
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpToPly(plyIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        jumpToPly(plyIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        jumpToPly(0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        jumpToPly(review.moves.length);
      } else if (e.key === 'f' || e.key === 'F') {
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    exitTransientModes,
    jumpToPly,
    linePreview,
    plyIndex,
    retryMode,
    review,
    sandboxActive,
    sandboxMoves.length,
    settingsOpen,
  ]);

  // Play move on board: either Retry verification or enter/extend Variation Sandbox
  const handleBoardMove = useCallback(
    async (move: { from: string; to: string; promotion?: string; uci: string; san: string }) => {
      if (!review || analyzingGame || !analysisComplete) return;

      if (retryMode && currentRetryMove) {
        if (retryChecking) return;
        if (move.uci === currentRetryMove.bestUci) {
          setRetryFeedback({
            status: 'solved',
            playedSan: move.san,
            verdictText: `Excellent! ${move.san} is the engine's top choice (${currentRetryMove.bestEvalStr}).`,
          });
          setRetrySolvedPlies((prev) =>
            prev.includes(currentRetryMove.ply) ? prev : [...prev, currentRetryMove.ply]
          );
          return;
        }
        if (move.uci === currentRetryMove.uci) {
          setRetryFeedback({
            status: 'retry',
            playedSan: move.san,
            verdictText: `That was your original move (${move.san}). Try to find a stronger candidate!`,
          });
          return;
        }
        setRetryChecking(true);
        try {
          const cmp = await getSharedEngine().compareMove(currentRetryMove.fenBefore, move.uci, 12);
          if (cmp.cpLoss <= 45) {
            setRetryFeedback({
              status: 'solved',
              playedSan: move.san,
              verdictText: `Nice! ${move.san} is a strong alternative (${cmp.cpLoss} cp vs top move ${currentRetryMove.bestSan}).`,
              comparison: cmp,
            });
            setRetrySolvedPlies((prev) =>
              prev.includes(currentRetryMove.ply) ? prev : [...prev, currentRetryMove.ply]
            );
          } else {
            setRetryFeedback({
              status: 'retry',
              playedSan: move.san,
              verdictText: `${move.san} loses ~${cmp.cpLoss} cp (${cmp.verdict}).${cmp.oppThreatSan ? ` Opponent replies ${cmp.oppThreatSan}.` : ''}`,
              comparison: cmp,
            });
          }
        } catch {
          setRetryFeedback({
            status: 'retry',
            playedSan: move.san,
            verdictText: 'Could not evaluate that move. Try again or reveal the best move.',
          });
        } finally {
          setRetryChecking(false);
        }
        return;
      }

      // Standard review -> enter or extend Exploring Variation Sandbox
      setLinePreview(null);
      const baseFen = sandboxActive
        ? sandboxFen
        : plyIndex === 0
          ? review.startFen
          : review.moves[plyIndex - 1]?.fenAfter || review.startFen;

      try {
        const chess = new Chess(baseFen);
        const moveNum = Number.parseInt(baseFen.split(/\s+/)[5] || '1', 10) || 1;
        const turn = chess.turn();
        const played = chess.move({
          from: move.from,
          to: move.to,
          promotion: move.promotion,
        });
        if (!played) return;
        const entry: SandboxEntry = {
          fen: chess.fen(),
          san: played.san,
          uci: `${played.from}${played.to}${played.promotion || ''}`,
          from: played.from,
          to: played.to,
          label: turn === 'w' ? `${moveNum}. ${played.san}` : `${moveNum}... ${played.san}`,
        };

        if (!sandboxActive) {
          setSandboxAnchorPly(plyIndex);
          setSandboxBaseFen(baseFen);
          setSandboxMoves([entry]);
          setSandboxCursor(1);
          setSandboxActive(true);
        } else {
          setSandboxMoves((prev) => [...prev.slice(0, sandboxCursor), entry]);
          setSandboxCursor((prev) => prev + 1);
        }
      } catch {
        // Ignore invalid move
      }
    },
    [
      analysisComplete,
      analyzingGame,
      currentRetryMove,
      plyIndex,
      retryChecking,
      retryMode,
      review,
      sandboxActive,
      sandboxCursor,
      sandboxFen,
    ]
  );

  const handlePlaySandboxEngineMove = (uci: string) => {
    if (!uci || uci.length < 4) return;
    void handleBoardMove({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length >= 5 ? uci[4] : undefined,
      uci,
      san: '',
    });
  };

  const openBestLinePreview = (move: AnalyzedMove) => {
    const steps = buildPlaybackSteps(move.fenBefore, move.bestLineSan);
    if (steps.length === 0) return;
    setSandboxActive(false);
    setLinePreview({
      kind: 'best',
      label: `Best Line (${move.bestSan})`,
      startFen: move.fenBefore,
      steps,
      index: 1,
    });
  };

  const openThreatLinePreview = (move: AnalyzedMove) => {
    const steps = buildPlaybackSteps(move.fenAfter, move.refutationLineSan);
    if (steps.length === 0) return;
    setSandboxActive(false);
    setLinePreview({
      kind: 'threat',
      label: `Opponent Threat (${move.oppThreatSan || ''})`,
      startFen: move.fenAfter,
      steps,
      index: 1,
    });
  };

  const enterRetryMode = () => {
    exitTransientModes();
    setRetryIdx(0);
    setRetryFeedback(null);
    setRetryMode(true);
    if (review) setOrientation(review.userSide);
  };

  const targetSideForAnki: Side = useMemo(() => {
    if (retryMode && currentRetryMove) {
      return currentRetryMove.mover === 'w' ? 'white' : 'black';
    }
    if (!activeMove) return review?.userSide || 'white';
    if (ankiMode === 'played_turn') {
      return activeMove.mover === 'w' ? 'white' : 'black';
    }
    return activeMove.mover === 'w' ? 'black' : 'white';
  }, [activeMove, ankiMode, currentRetryMove, retryMode, review?.userSide]);

  const matchingRepertoires = useMemo(
    () => repertoires.filter((r) => r.side === targetSideForAnki),
    [repertoires, targetSideForAnki]
  );

  useEffect(() => {
    if (
      ankiTargetRep !== 'new_mistakes_pack' &&
      !matchingRepertoires.some((r) => r.id === ankiTargetRep)
    ) {
      setAnkiTargetRep(matchingRepertoires[0]?.id || 'new_mistakes_pack');
    }
  }, [ankiTargetRep, matchingRepertoires]);

  const openAnkiDrawer = (move: AnalyzedMove) => {
    const defaultSide: Side = move.mover === 'w' ? 'white' : 'black';
    const matching = repertoires.filter((r) => r.side === defaultSide);
    setAnkiMode('played_turn');
    setAnkiTargetRep(matching[0]?.id || 'new_mistakes_pack');
    setAnkiNote(
      move.uci !== move.bestUci
        ? `Played ${move.san} (${move.cpLoss} cp loss); best was ${move.bestSan}.`
        : `Key move ${move.bestSan} (${move.bestEvalStr}).`
    );
    setAnkiResult(null);
    setAnkiError(null);
    setAnkiOpen(true);
  };

  const handleConfirmAddToAnki = async () => {
    if (!review) return;
    const ply = retryMode && currentRetryMove ? currentRetryMove.ply : plyIndex;
    if (ply <= 0) return;
    setAnkiSaving(true);
    setAnkiError(null);
    setAnkiResult(null);
    try {
      const built = buildAnkiLineFromGameMove(review, ply, {
        targetSide: targetSideForAnki,
        targetPlyMode: retryMode ? 'played_turn' : ankiMode,
        note: ankiNote,
      });
      const res = await onAddPositionToAnki(ankiTargetRep, targetSideForAnki, built.line, built.fenKey);
      const targetName =
        ankiTargetRep === 'new_mistakes_pack'
          ? `Game Mistakes (${targetSideForAnki === 'white' ? 'White' : 'Black'})`
          : repertoires.find((r) => r.id === res.repertoireId)?.name || 'Repertoire';
      setAnkiResult({ cardId: res.cardId, label: targetName });
    } catch (err) {
      setAnkiError(err instanceof Error ? err.message : 'Could not add position to Anki.');
    } finally {
      setAnkiSaving(false);
    }
  };

  // Compute displayed board position, arrows, eval, and badge
  const boardDisplay = useMemo(() => {
    if (!review) {
      return {
        fen: START_FEN,
        lastMove: null,
        arrows: [] as BoardArrow[],
        badge: null as { square: string; classification: MoveClassification } | null,
        evalCp: 0,
        mateIn: null as number | null,
        allowColor: 'none' as 'white' | 'black' | 'both' | 'none',
      };
    }

    if (retryMode && currentRetryMove) {
      const arrows: BoardArrow[] = [];
      let fen = currentRetryMove.fenBefore;
      let lastMove: { from: string; to: string } | null = null;
      if (retryFeedback?.status === 'revealed') {
        if (currentRetryMove.bestUci.length >= 4) {
          arrows.push({
            from: currentRetryMove.bestUci.slice(0, 2),
            to: currentRetryMove.bestUci.slice(2, 4),
            color: 'green',
          });
        }
      } else if (retryFeedback?.status === 'retry' && retryFeedback.comparison) {
        const ref = retryFeedback.comparison;
        if (ref.oppThreatUci && ref.oppThreatUci.length >= 4) {
          arrows.push({
            from: ref.oppThreatUci.slice(0, 2),
            to: ref.oppThreatUci.slice(2, 4),
            color: 'red',
          });
        }
      }
      return {
        fen,
        lastMove,
        arrows,
        badge: null,
        evalCp: currentRetryMove.evalBeforeCp,
        mateIn: currentRetryMove.mateBefore,
        allowColor:
          retryFeedback?.status === 'solved' || retryChecking
            ? ('none' as const)
            : (currentRetryMove.mover === 'w' ? ('white' as const) : ('black' as const)),
      };
    }

    if (sandboxActive) {
      const lastEntry = sandboxCursor > 0 ? sandboxMoves[sandboxCursor - 1] : null;
      const arrows: BoardArrow[] = [];
      const top = sandboxEval?.lines[0];
      if (top?.bestUci && top.bestUci.length >= 4) {
        arrows.push({ from: top.bestUci.slice(0, 2), to: top.bestUci.slice(2, 4), color: 'green' });
      }
      if (top?.pvUci?.[1] && top.pvUci[1].length >= 4) {
        arrows.push({ from: top.pvUci[1].slice(0, 2), to: top.pvUci[1].slice(2, 4), color: 'blue' });
      }
      return {
        fen: sandboxFen,
        lastMove: lastEntry ? { from: lastEntry.from, to: lastEntry.to } : null,
        arrows,
        badge: null,
        evalCp: sandboxEval?.evalCp ?? (activeMove?.evalAfterCp ?? startEval.cp),
        mateIn: sandboxEval?.mateIn ?? null,
        allowColor: analyzingGame ? ('none' as const) : ('both' as const),
      };
    }

    if (linePreview) {
      const step = linePreview.index > 0 ? linePreview.steps[linePreview.index - 1] : null;
      const nextStep = linePreview.steps[linePreview.index] || null;
      const arrows: BoardArrow[] = nextStep
        ? [{ from: nextStep.from, to: nextStep.to, color: linePreview.kind === 'best' ? 'green' : 'red' }]
        : [];
      return {
        fen: step ? step.fen : linePreview.startFen,
        lastMove: step ? { from: step.from, to: step.to } : null,
        arrows,
        badge: null,
        evalCp: activeMove?.evalAfterCp ?? startEval.cp,
        mateIn: activeMove?.mateAfter ?? startEval.mateIn,
        allowColor: 'none' as const,
      };
    }

    const fen = activeMove ? activeMove.fenAfter : review.startFen;
    const arrows: BoardArrow[] = [];
    if (activeMove) {
      if (showBestArrow && activeMove.bestUci.length >= 4 && activeMove.uci !== activeMove.bestUci) {
        arrows.push({
          from: activeMove.bestUci.slice(0, 2),
          to: activeMove.bestUci.slice(2, 4),
          color: 'green',
        });
      }
      if (showThreatArrow && activeMove.oppThreatUci && activeMove.oppThreatUci.length >= 4) {
        arrows.push({
          from: activeMove.oppThreatUci.slice(0, 2),
          to: activeMove.oppThreatUci.slice(2, 4),
          color: 'red',
        });
      }
    }

    return {
      fen,
      lastMove: activeMove ? { from: activeMove.from, to: activeMove.to } : null,
      arrows,
      badge: activeMove
        ? { square: activeMove.to, classification: activeMove.classification }
        : null,
      evalCp: activeMove ? activeMove.evalAfterCp : startEval.cp,
      mateIn: activeMove ? activeMove.mateAfter : startEval.mateIn,
      allowColor: analysisComplete && !analyzingGame ? ('both' as const) : ('none' as const),
    };
  }, [
    activeMove,
    analysisComplete,
    analyzingGame,
    currentRetryMove,
    linePreview,
    retryChecking,
    retryFeedback,
    retryMode,
    review,
    sandboxActive,
    sandboxCursor,
    sandboxEval,
    sandboxFen,
    sandboxMoves,
    showBestArrow,
    showThreatArrow,
    startEval,
  ]);

  // Two-column move list pairs
  const moveRows = useMemo(() => {
    if (!review) return [];
    const rows: Array<{
      moveNumber: number;
      white?: AnalyzedMove;
      black?: AnalyzedMove;
    }> = [];
    for (const m of review.moves) {
      let last = rows[rows.length - 1];
      if (!last || last.moveNumber !== m.moveNumber) {
        last = { moveNumber: m.moveNumber };
        rows.push(last);
      }
      if (m.mover === 'w') last.white = m;
      else last.black = m;
    }
    return rows;
  }, [review]);

  const userMistakeTotal = useMemo(() => {
    if (!review) return 0;
    const counts = review.userSide === 'white' ? review.whiteCounts : review.blackCounts;
    return countMistakes(counts);
  }, [review]);

  const topHeaderPlayer =
    review && orientation === 'white'
      ? { name: review.black, rating: review.blackRating, acc: review.blackAccuracy, color: 'Black' }
      : review
        ? { name: review.white, rating: review.whiteRating, acc: review.whiteAccuracy, color: 'White' }
        : null;

  const bottomHeaderPlayer =
    review && orientation === 'white'
      ? { name: review.white, rating: review.whiteRating, acc: review.whiteAccuracy, color: 'White' }
      : review
        ? { name: review.black, rating: review.blackRating, acc: review.blackAccuracy, color: 'Black' }
        : null;

  const renderGameListRow = (g: ImportedGameSummary) => {
    const badge = outcomeBadgeForGame(g.result, g.userSide);
    return (
      <div
        key={g.id}
        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--accent)]/50 transition-colors"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${badge.cls}`}>
              {badge.label}
            </span>
            <span className="text-xs font-semibold truncate">
              {g.white}
              {g.whiteRating ? ` (${g.whiteRating})` : ''} vs {g.black}
              {g.blackRating ? ` (${g.blackRating})` : ''}
            </span>
          </div>
          <div className="text-[11px] text-[var(--fg-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {g.opening && <span className="truncate max-w-[260px]">{g.opening}</span>}
            {g.timeControl && <span>· {g.timeControl}</span>}
            {g.timeClass && <span className="capitalize">· {g.timeClass}</span>}
            {g.playedAt && <span>· {formatShortDate(g.playedAt)}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {g.url && (
            <a
              href={g.url}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[var(--fg-muted)]"
              title="Open original game"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={() =>
              void startAnalysis(g.pgn, {
                source: g.source,
                sourceUrl: g.url,
                userSide: g.userSide,
                timeControl: g.timeControl,
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5" />
            Analyze
          </button>
        </div>
      </div>
    );
  };

  // Import Panel JSX
  const renderImportPanel = () => (
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Full Game Review</h2>
          <p className="text-xs text-[var(--fg-muted)] mt-0.5">
            Import a recent game from Chess.com or Lichess, or paste any PGN for local Stockfish 18 analysis.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <span>Depth</span>
            <select
              value={analysisDepth}
              onChange={(e) => setAnalysisDepth(Number(e.target.value))}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--fg)]"
            >
              <option value={10}>Fast (d10)</option>
              <option value={12}>Balanced (d12)</option>
              <option value={15}>Deep (d15)</option>
            </select>
          </label>
          {review && (
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] cursor-pointer"
              title="Close loader"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--border)] pb-2.5 text-xs">
        {(
          [
            { id: 'chesscom', label: 'Chess.com' },
            { id: 'lichess', label: 'Lichess' },
            { id: 'pgn', label: 'Paste PGN' },
            { id: 'saved', label: `Saved Reviews (${savedReviews.length})` },
          ] as Array<{ id: ImportTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setImportTab(t.id);
              setImportError(null);
            }}
            className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
              importTab === t.id
                ? 'bg-[var(--accent)]/15 text-[var(--accent-bright)] border border-[var(--accent)]/35'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)] border border-transparent'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {importError && (
        <div role="alert" className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {importError}
        </div>
      )}

      {importTab === 'chesscom' && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleFetchChessCom();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={ccUser}
              onChange={(e) => setCcUser(e.target.value)}
              placeholder="Chess.com username (e.g. 9ta1ls)"
              className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--fg)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={fetchingSource === 'chesscom'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer shrink-0"
            >
              {fetchingSource === 'chesscom' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              Load Games
            </button>
          </form>
          {ccGames.length > 0 ? (
            <div className="space-y-2 max-h-[340px] overflow-y-auto chess-scroll pr-1">
              {ccGames.map(renderGameListRow)}
            </div>
          ) : (
            <p className="text-xs text-[var(--fg-muted)] m-0">
              Enter your handle to pull your last 15 standard games, or save your handle in Settings for one-click access.
            </p>
          )}
        </div>
      )}

      {importTab === 'lichess' && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleFetchLichess();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={liUser}
              onChange={(e) => setLiUser(e.target.value)}
              placeholder="Lichess username"
              className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--fg)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={fetchingSource === 'lichess'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer shrink-0"
            >
              {fetchingSource === 'lichess' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              Load Games
            </button>
          </form>
          {liGames.length > 0 ? (
            <div className="space-y-2 max-h-[340px] overflow-y-auto chess-scroll pr-1">
              {liGames.map(renderGameListRow)}
            </div>
          ) : (
            <p className="text-xs text-[var(--fg-muted)] m-0">
              Pulls recent standard Bullet, Blitz, Rapid, Classical, and Correspondence games directly from Lichess.
            </p>
          )}
        </div>
      )}

      {importTab === 'pgn' && (
        <div className="space-y-3">
          <textarea
            value={pgnText}
            onChange={(e) => setPgnText(e.target.value)}
            rows={7}
            placeholder="Paste a full PGN with headers or raw moves (e.g. 1. d4 d5 2. Nf3 Nf6 ...)"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs font-mono text-[var(--fg)] focus:outline-none focus:border-[var(--accent)] resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--fg-muted)]">My side:</span>
              {(['white', 'black'] as Side[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setPgnSide(s)}
                  className={`px-2.5 py-1 rounded-md border capitalize cursor-pointer ${
                    pgnSide === s
                      ? 'bg-[var(--accent)]/15 border-[var(--accent)]/40 text-[var(--accent-bright)] font-semibold'
                      : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg-muted)]'
                  }`}
                >
                  {s}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPgnText(SAMPLE_REVIEW_PGN);
                  setPgnSide('white');
                  setImportError(null);
                }}
                className="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-[var(--fg)] cursor-pointer"
              >
                Load Sample Game
              </button>
            </div>
            <button
              type="button"
              onClick={() => void startAnalysis(pgnText, { source: 'pgn', userSide: pgnSide })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Analyze Game
            </button>
          </div>
        </div>
      )}

      {importTab === 'saved' && (
        <div className="space-y-2.5">
          {!signedIn && savedReviews.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center space-y-2">
              <p className="text-xs text-[var(--fg-muted)] m-0">
                Sign in with Google to save and reopen your reviewed games across devices.
              </p>
              <button
                type="button"
                onClick={() => void onSignIn()}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Sign in with Google
              </button>
            </div>
          ) : savedReviews.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)] m-0">
              No saved game reviews yet. Analyze any game and click <strong>Save Review</strong>.
            </p>
          ) : (
            <div className="space-y-2 max-h-[340px] overflow-y-auto chess-scroll pr-1">
              {savedReviews.map((sr) => (
                <div
                  key={sr.id}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)]"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold truncate">{sr.title}</div>
                    <div className="text-[11px] text-[var(--fg-muted)] flex flex-wrap items-center gap-x-2">
                      <span>
                        White <strong className="text-[var(--fg)]">{sr.whiteAccuracy.toFixed(1)}%</strong>
                      </span>
                      <span>·</span>
                      <span>
                        Black <strong className="text-[var(--fg)]">{sr.blackAccuracy.toFixed(1)}%</strong>
                      </span>
                      <span>· {sr.moveCount} plies</span>
                      <span>· d{sr.depth}</span>
                      {sr.updatedAt && <span>· {formatShortDate(sr.updatedAt)}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenSavedReview(sr)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--accent)]/15 text-[var(--accent-bright)] border border-[var(--accent)]/30 text-xs font-semibold cursor-pointer hover:bg-[var(--accent)]/25"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteReview(sr.id)}
                      className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-red-500/15 hover:text-red-300 text-[var(--fg-muted)] cursor-pointer"
                      title="Delete saved review"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (!review) {
    return (
      <div className="max-w-4xl mx-auto space-y-4">
        {renderImportPanel()}
        <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-4 flex items-start gap-3 text-xs text-[var(--fg-muted)]">
          <Sparkles className="w-4 h-4 text-[var(--accent-bright)] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-[var(--fg)]">Try a game review right away</div>
            <p className="m-0 leading-relaxed">
              Every position is evaluated right in your browser by Stockfish 18. After analysis you can scrub
              the evaluation chart, retry your mistakes, explore any side variation, or send key positions directly
              to <strong>Opening Drill</strong>.
            </p>
            <button
              type="button"
              onClick={() => void startAnalysis(SAMPLE_REVIEW_PGN, { source: 'pgn', userSide: 'white' })}
              className="mt-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--fg)] font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 text-[var(--accent-bright)]" />
              Analyze Sample Colle-Zukertort Game
            </button>
          </div>
        </div>
      </div>
    );
  }

  const pctDone = progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0;

  return (
    <div className="space-y-4">
      {importOpen && renderImportPanel()}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,540px)_1fr] gap-4 sm:gap-6 items-start">
        {/* Left column: players + board + transport + eval graph */}
        <section className="space-y-2.5">
          {topHeaderPlayer && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-3 h-3 rounded-sm border border-neutral-500 shrink-0 ${
                    topHeaderPlayer.color === 'White' ? 'bg-neutral-100' : 'bg-neutral-900'
                  }`}
                />
                <span className="font-semibold truncate">{topHeaderPlayer.name}</span>
                {topHeaderPlayer.rating > 0 && (
                  <span className="text-[var(--fg-muted)] font-mono">({topHeaderPlayer.rating})</span>
                )}
              </div>
              {analysisComplete && (
                <span className="px-2 py-0.5 rounded bg-[var(--surface-2)] font-mono font-bold tabular-nums text-[11px]">
                  {topHeaderPlayer.acc.toFixed(1)}%
                </span>
              )}
            </div>
          )}

          <div className="flex items-stretch gap-2">
            <EvalBar
              evalCp={boardDisplay.evalCp}
              mateIn={boardDisplay.mateIn}
              orientation={orientation}
            />
            <div className="flex-1 min-w-0">
              <ChessBoard
                fen={boardDisplay.fen}
                orientation={orientation}
                theme={boardTheme}
                interactive={boardDisplay.allowColor !== 'none'}
                allowColor={boardDisplay.allowColor}
                lastMove={boardDisplay.lastMove}
                arrows={boardDisplay.arrows}
                badge={boardDisplay.badge}
                onMove={(m) => void handleBoardMove(m)}
              />
            </div>
          </div>

          {bottomHeaderPlayer && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-3 h-3 rounded-sm border border-neutral-500 shrink-0 ${
                    bottomHeaderPlayer.color === 'White' ? 'bg-neutral-100' : 'bg-neutral-900'
                  }`}
                />
                <span className="font-semibold truncate">{bottomHeaderPlayer.name}</span>
                {bottomHeaderPlayer.rating > 0 && (
                  <span className="text-[var(--fg-muted)] font-mono">({bottomHeaderPlayer.rating})</span>
                )}
              </div>
              {analysisComplete && (
                <span className="px-2 py-0.5 rounded bg-[var(--surface-2)] font-mono font-bold tabular-nums text-[11px]">
                  {bottomHeaderPlayer.acc.toFixed(1)}%
                </span>
              )}
            </div>
          )}

          {/* Transport Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={retryMode || plyIndex === 0}
                onClick={() => jumpToPly(0)}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                title="Start (↑)"
              >
                <ChevronFirst className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={retryMode || plyIndex === 0}
                onClick={() => jumpToPly(plyIndex - 1)}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                title="Previous move (←)"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 text-xs font-mono tabular-nums text-[var(--fg-muted)]">
                {plyIndex}/{review.moves.length}
              </span>
              <button
                type="button"
                disabled={retryMode || plyIndex >= review.moves.length}
                onClick={() => jumpToPly(plyIndex + 1)}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                title="Next move (→)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={retryMode || plyIndex >= review.moves.length}
                onClick={() => jumpToPly(review.moves.length)}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                title="End (↓)"
              >
                <ChevronLast className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={retryMode || mistakePlies.length === 0}
                onClick={jumpPrevMistake}
                className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                title="Previous mistake or blunder"
              >
                ← Mistake
              </button>
              <button
                type="button"
                disabled={retryMode || mistakePlies.length === 0}
                onClick={jumpNextMistake}
                className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                title="Next mistake or blunder"
              >
                Mistake →
              </button>
              <button
                type="button"
                onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] cursor-pointer"
                title="Flip board (F)"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <EvalGraph
            moves={review.moves}
            startEvalCp={startEval.cp}
            startMateIn={startEval.mateIn}
            currentPly={retryMode && currentRetryMove ? currentRetryMove.ply - 1 : plyIndex}
            onSelectPly={(p) => {
              if (!retryMode) jumpToPly(p);
            }}
          />
        </section>

        {/* Right column: progress, summary, interactive panel, move list */}
        <section className="space-y-3.5 min-w-0">
          {analyzingGame && (
            <div className="bg-[var(--surface)] border border-[var(--accent)]/40 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-bright)]" />
                  <span>
                    Analyzing position {progress.completed}/{progress.total} · Depth {review.depth}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCancelAnalysis}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[11px] font-medium cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Cancel
                </button>
              </div>
              <div className="w-full h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-200"
                  style={{ width: `${pctDone}%` }}
                />
              </div>
            </div>
          )}

          {analysisError && (
            <div role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
              {analysisError}
            </div>
          )}

          {/* Summary Card */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold leading-snug truncate">{review.title}</h2>
                <p className="text-[11px] text-[var(--fg-muted)] mt-0.5">
                  {review.result} · Depth {review.depth}
                  {review.timeControl ? ` · ${review.timeControl}` : ''}
                  {review.playedAt ? ` · ${formatShortDate(review.playedAt)}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={!analysisComplete || savingReview || isSaved}
                  onClick={() => void handleSaveCurrentReview()}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:cursor-default ${
                    isSaved
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                      : 'bg-[var(--surface-2)] border-[var(--border)] hover:bg-[var(--surface-hover)] text-[var(--fg)] disabled:opacity-45'
                  }`}
                >
                  {savingReview ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : isSaved ? (
                    <BookmarkCheck className="w-3.5 h-3.5" />
                  ) : (
                    <BookmarkPlus className="w-3.5 h-3.5" />
                  )}
                  {isSaved ? 'Saved' : 'Save Review'}
                </button>
                <button
                  type="button"
                  onClick={() => setImportOpen((o) => !o)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Load Game
                </button>
              </div>
            </div>

            {saveMessage && (
              <p className="text-[11px] text-emerald-300 m-0">{saveMessage}</p>
            )}

            {/* Accuracy & Classification Grid */}
            <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center pt-1 border-t border-[var(--border)] text-xs">
              <div className="text-center">
                <div className="text-[11px] text-[var(--fg-muted)] truncate">{review.white}</div>
                <div className="text-lg font-bold font-mono tabular-nums">
                  {analysisComplete ? `${review.whiteAccuracy.toFixed(1)}%` : '—'}
                </div>
              </div>
              <div className="text-[10px] uppercase tracking-wider text-[var(--fg-muted)] font-semibold">
                Accuracy
              </div>
              <div className="text-center">
                <div className="text-[11px] text-[var(--fg-muted)] truncate">{review.black}</div>
                <div className="text-lg font-bold font-mono tabular-nums">
                  {analysisComplete ? `${review.blackAccuracy.toFixed(1)}%` : '—'}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              {SUMMARY_BADGE_ORDER.map((clsKey) => {
                const meta = CLASSIFICATION_META[clsKey];
                const wVal = review.whiteCounts[clsKey];
                const bVal = review.blackCounts[clsKey];
                if (wVal === 0 && bVal === 0 && !analysisComplete) return null;
                return (
                  <div
                    key={clsKey}
                    className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[11px] px-2 py-0.5 rounded bg-[var(--surface-2)]/60"
                  >
                    <span className="text-center font-mono tabular-nums font-semibold">{wVal}</span>
                    <span className="inline-flex items-center gap-1.5 min-w-[96px] justify-center">
                      <span
                        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold text-white"
                        style={{ backgroundColor: meta.bg }}
                      >
                        {meta.symbol}
                      </span>
                      <span className="text-[var(--fg-muted)]">{meta.label}</span>
                    </span>
                    <span className="text-center font-mono tabular-nums font-semibold">{bVal}</span>
                  </div>
                );
              })}
            </div>

            {analysisComplete && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                  <span>Reviewing as:</span>
                  {(['white', 'black'] as Side[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setReview((prev) => (prev ? { ...prev, userSide: s } : null));
                        setOrientation(s);
                        setIsSaved(false);
                      }}
                      className={`px-2 py-0.5 rounded border capitalize cursor-pointer ${
                        review.userSide === s
                          ? 'bg-[var(--accent)]/15 border-[var(--accent)]/35 text-[var(--accent-bright)] font-semibold'
                          : 'border-[var(--border)] bg-[var(--surface-2)]'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={retryMode ? () => setRetryMode(false) : enterRetryMode}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    retryMode
                      ? 'border border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg)]'
                      : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {retryMode
                    ? 'Exit Retry Mode'
                    : `Retry My Mistakes (${retryTargets.length > 0 ? retryTargets.length : userMistakeTotal})`}
                </button>
              </div>
            )}
          </div>

          {/* Mode-Specific Interactive Card */}
          {sandboxActive ? (
            <div className="bg-[var(--surface)] border border-sky-500/45 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-500/35 text-[11px] font-bold">
                    Exploring Variation
                  </span>
                  <span className="text-[11px] text-[var(--fg-muted)] font-mono">
                    {sandboxEvaluating
                      ? `Depth ${sandboxEval?.depth || 0}/13...`
                      : `Depth ${sandboxEval?.depth || 0}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => jumpToPly(sandboxAnchorPly)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs font-semibold cursor-pointer"
                >
                  Return to Game (Move {Math.ceil(Math.max(1, sandboxAnchorPly) / 2)})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {sandboxMoves.map((sm, idx) => (
                  <button
                    key={`${sm.uci}-${idx}`}
                    type="button"
                    onClick={() => setSandboxCursor(idx + 1)}
                    className={`px-2 py-0.5 rounded text-xs font-mono cursor-pointer ${
                      sandboxCursor === idx + 1
                        ? 'bg-sky-500 text-neutral-950 font-bold'
                        : 'bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {sm.label}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={sandboxCursor === 0}
                  onClick={() => setSandboxCursor((c) => Math.max(0, c - 1))}
                  className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border)] text-[11px] hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                >
                  <Undo2 className="w-3 h-3" />
                  Undo
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--fg-muted)] flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Top 3 Live Engine Lines</span>
                </div>
                {sandboxEval && sandboxEval.lines.length > 0 ? (
                  sandboxEval.lines.map((line) => (
                    <button
                      key={line.rank}
                      type="button"
                      onClick={() => handlePlaySandboxEngineMove(line.bestUci)}
                      className="w-full text-left flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] border border-[var(--border)] cursor-pointer"
                    >
                      <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] font-mono text-[11px] font-bold tabular-nums shrink-0">
                        {line.evalStr}
                      </span>
                      <span className="text-xs font-mono min-w-0 break-words">
                        <strong className="text-emerald-300 mr-1.5">{line.bestSan}</strong>
                        <span className="text-[var(--fg-muted)]">{line.pvSan.slice(1, 6).join(' ')}</span>
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-[var(--fg-muted)] m-0">
                    {sandboxEvaluating ? 'Calculating lines...' : 'Game over or no legal moves.'}
                  </p>
                )}
              </div>
            </div>
          ) : retryMode ? (
            <div className="bg-[var(--surface)] border border-[var(--accent)]/45 rounded-xl p-4 space-y-3">
              {retryTargets.length === 0 ? (
                <div className="text-center space-y-2 py-2">
                  <Trophy className="w-7 h-7 text-amber-300 mx-auto" />
                  <div className="text-sm font-semibold">Clean Game — Zero Mistakes!</div>
                  <p className="text-xs text-[var(--fg-muted)] m-0">
                    No blunders, mistakes, or inaccuracies were detected on your side.
                  </p>
                </div>
              ) : currentRetryMove ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold">
                      Mistake {retryIdx + 1} of {retryTargets.length} · Move {currentRetryMove.moveNumber}
                      {currentRetryMove.mover === 'b' ? '...' : '.'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--surface-2)] font-mono text-[11px]">
                      Solved {retrySolvedPlies.length}/{retryTargets.length}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--fg-muted)] m-0 leading-relaxed">
                    In the game you played{' '}
                    <strong className="text-red-300">{currentRetryMove.san}</strong> (
                    {CLASSIFICATION_META[currentRetryMove.classification].label}, −{currentRetryMove.cpLoss} cp).
                    Play a better move on the board!
                  </p>

                  {retryChecking && (
                    <div className="flex items-center gap-2 text-xs text-[var(--fg-muted)]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Checking your move with Stockfish...
                    </div>
                  )}

                  {retryFeedback && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-xs space-y-1 ${
                        retryFeedback.status === 'solved'
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-100'
                          : retryFeedback.status === 'revealed'
                            ? 'bg-sky-500/15 border-sky-500/35 text-sky-100'
                            : 'bg-orange-500/15 border-orange-500/35 text-orange-100'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        {retryFeedback.status === 'solved' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        <span>{retryFeedback.verdictText}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {retryFeedback?.status === 'retry' && (
                      <button
                        type="button"
                        onClick={() => setRetryFeedback(null)}
                        className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                      >
                        Try Again
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setRetryFeedback({
                          status: 'revealed',
                          verdictText: `Best move: ${currentRetryMove.bestSan} (${currentRetryMove.bestEvalStr}).`,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                    >
                      Reveal Best Move
                    </button>
                    <button
                      type="button"
                      onClick={() => openAnkiDrawer(currentRetryMove)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Add to Anki
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRetryFeedback(null);
                        setRetryIdx((i) => (i + 1) % retryTargets.length);
                      }}
                      className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 cursor-pointer"
                    >
                      Next Mistake
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          ) : (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
              {!activeMove ? (
                <div className="text-xs text-[var(--fg-muted)] space-y-1">
                  <div className="font-semibold text-[var(--fg)]">Starting Position</div>
                  <p className="m-0">
                    Click any move in the list, scrub the evaluation chart, or drag a piece on the board after
                    analysis completes to explore variations.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-extrabold text-white shrink-0"
                        style={{ backgroundColor: CLASSIFICATION_META[activeMove.classification].bg }}
                      >
                        {CLASSIFICATION_META[activeMove.classification].symbol}
                      </span>
                      <div>
                        <div className="text-sm font-semibold leading-tight">
                          {activeMove.moveNumber}
                          {activeMove.mover === 'b' ? '...' : '.'} {activeMove.san}{' '}
                          <span
                            className="text-xs font-medium"
                            style={{ color: CLASSIFICATION_META[activeMove.classification].color }}
                          >
                            {CLASSIFICATION_META[activeMove.classification].label}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[var(--fg-muted)]">
                          {formatEval(activeMove.evalBeforeCp, activeMove.mateBefore)} →{' '}
                          <strong className="text-[var(--fg)]">{activeMove.evalStr}</strong>
                          {activeMove.cpLoss > 0 ? ` (−${activeMove.cpLoss} cp)` : ''}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenInAnalysis(activeMove.fenAfter, orientation)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-[11px] font-medium cursor-pointer"
                    >
                      <Microscope className="w-3.5 h-3.5" />
                      Open in Analysis
                    </button>
                  </div>

                  {/* Arrow Toggles */}
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--fg-muted)] pt-1 border-t border-[var(--border)]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showBestArrow}
                        onChange={(e) => setShowBestArrow(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Best Move (green)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showThreatArrow}
                        onChange={(e) => setShowThreatArrow(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Opponent Threat (red)</span>
                    </label>
                  </div>

                  {/* Line preview stepper if active */}
                  {linePreview ? (
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold">{linePreview.label}</span>
                        <button
                          type="button"
                          onClick={() => setLinePreview(null)}
                          className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)] cursor-pointer"
                        >
                          Exit Preview
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {linePreview.steps.map((st, idx) => (
                          <button
                            key={`${st.uci}-${idx}`}
                            type="button"
                            onClick={() =>
                              setLinePreview((lp) => (lp ? { ...lp, index: idx + 1 } : null))
                            }
                            className={`px-1.5 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                              linePreview.index === idx + 1
                                ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-bold'
                                : 'bg-[var(--surface)] text-[var(--fg)]'
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={linePreview.index <= 0}
                          onClick={() =>
                            setLinePreview((lp) => (lp ? { ...lp, index: Math.max(0, lp.index - 1) } : null))
                          }
                          className="px-2 py-1 rounded border border-[var(--border)] text-[11px] disabled:opacity-35 cursor-pointer"
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={linePreview.index >= linePreview.steps.length}
                          onClick={() =>
                            setLinePreview((lp) =>
                              lp ? { ...lp, index: Math.min(lp.steps.length, lp.index + 1) } : null
                            )
                          }
                          className="px-2 py-1 rounded border border-[var(--border)] text-[11px] disabled:opacity-35 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {activeMove.bestLineSan.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openBestLinePreview(activeMove)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-xs font-medium cursor-pointer hover:bg-emerald-500/25"
                        >
                          <Play className="w-3 h-3" />
                          Play Best Line ({activeMove.bestSan})
                        </button>
                      )}
                      {activeMove.refutationLineSan.length > 0 && activeMove.oppThreatSan && (
                        <button
                          type="button"
                          onClick={() => openThreatLinePreview(activeMove)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-500/15 border border-red-500/35 text-red-200 text-xs font-medium cursor-pointer hover:bg-red-500/25"
                        >
                          <Play className="w-3 h-3" />
                          Show Opponent Threat ({activeMove.oppThreatSan})
                        </button>
                      )}
                      {normalizeFen(review.startFen) === normalizeFen(START_FEN) && (
                        <button
                          type="button"
                          onClick={() => openAnkiDrawer(activeMove)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
                        >
                          <Layers className="w-3.5 h-3.5 text-[var(--accent-bright)]" />
                          Add Position to Anki
                        </button>
                      )}
                    </div>
                  )}

                  {analysisComplete && (
                    <p className="text-[11px] text-[var(--fg-muted)] m-0">
                      Tip: Drag any piece on the board to launch the interactive <strong>Exploring Variation</strong> sandbox.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* Inline Add-to-Anki Drawer */}
          {ankiOpen && (
            <div className="bg-[var(--surface)] border border-[var(--accent)]/45 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold">Add Position to Anki Trainer</h3>
                <button
                  type="button"
                  onClick={() => setAnkiOpen(false)}
                  className="p-1 rounded hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {!retryMode && (
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setAnkiMode('played_turn')}
                    className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                      ankiMode === 'played_turn'
                        ? 'bg-[var(--accent)]/15 border-[var(--accent)]/35 text-[var(--accent-bright)] font-semibold'
                        : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg-muted)]'
                    }`}
                  >
                    Before this move (find best)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnkiMode('after_position')}
                    className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                      ankiMode === 'after_position'
                        ? 'bg-[var(--accent)]/15 border-[var(--accent)]/35 text-[var(--accent-bright)] font-semibold'
                        : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg-muted)]'
                    }`}
                  >
                    After this move (punish)
                  </button>
                </div>
              )}
              <div className="space-y-2 text-xs">
                <label className="block space-y-1">
                  <span className="text-[var(--fg-muted)]">Target Repertoire ({targetSideForAnki})</span>
                  <select
                    value={ankiTargetRep}
                    onChange={(e) => setAnkiTargetRep(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs text-[var(--fg)]"
                  >
                    <option value="new_mistakes_pack">
                      + Game Mistakes ({targetSideForAnki === 'white' ? 'White' : 'Black'})
                    </option>
                    {matchingRepertoires.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--fg-muted)]">Short Study Note</span>
                  <input
                    type="text"
                    value={ankiNote}
                    onChange={(e) => setAnkiNote(e.target.value)}
                    maxLength={240}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs text-[var(--fg)]"
                  />
                </label>
              </div>
              {ankiError && <p className="text-xs text-red-300 m-0">{ankiError}</p>}
              {ankiResult ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-500/15 border border-emerald-500/35 px-3 py-2 text-xs text-emerald-100">
                  <span>Added to <strong>{ankiResult.label}</strong>.</span>
                  <button
                    type="button"
                    onClick={() => onDrillPosition(ankiResult.cardId)}
                    className="px-2.5 py-1 rounded-md bg-emerald-400 text-neutral-950 font-semibold cursor-pointer hover:opacity-90"
                  >
                    Drill Now
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={ankiSaving}
                  onClick={() => void handleConfirmAddToAnki()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer"
                >
                  {ankiSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Card to Anki
                </button>
              )}
            </div>
          )}

          {/* Clickable Two-Column Move List */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between text-xs px-1">
              <h3 className="font-semibold m-0">Moves</h3>
              <span className="text-[11px] text-[var(--fg-muted)] font-mono">
                {review.moves.length} plies
              </span>
            </div>
            {moveRows.length === 0 ? (
              <p className="text-xs text-[var(--fg-muted)] px-1 m-0">Waiting for first evaluations...</p>
            ) : (
              <div className="max-h-[300px] overflow-y-auto chess-scroll space-y-0.5 pr-1">
                {moveRows.map((row) => (
                  <div
                    key={row.moveNumber}
                    className="grid grid-cols-[2.2rem_1fr_1fr] gap-1 items-center text-xs font-mono"
                  >
                    <span className="text-[11px] text-[var(--fg-muted)] text-right pr-1">
                      {row.moveNumber}.
                    </span>
                    {[row.white, row.black].map((m, idx) =>
                      m ? (
                        <button
                          key={m.ply}
                          type="button"
                          disabled={retryMode}
                          onClick={() => jumpToPly(m.ply)}
                          className={`flex items-center justify-between gap-1 px-2 py-1 rounded text-left cursor-pointer disabled:cursor-default transition-colors ${
                            !retryMode && plyIndex === m.ply
                              ? 'bg-[var(--accent)]/25 border border-[var(--accent)]/50 font-bold text-[var(--fg)]'
                              : 'hover:bg-[var(--surface-hover)] border border-transparent text-[var(--fg)]'
                          }`}
                        >
                          <span className="truncate">{m.san}</span>
                          <span
                            className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold text-white shrink-0"
                            style={{ backgroundColor: CLASSIFICATION_META[m.classification].bg }}
                            title={`${CLASSIFICATION_META[m.classification].label} (${m.evalStr})`}
                          >
                            {CLASSIFICATION_META[m.classification].symbol}
                          </span>
                        </button>
                      ) : (
                        <span key={`empty-${row.moveNumber}-${idx}`} />
                      )
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
