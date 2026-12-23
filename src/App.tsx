import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  FlipVertical2,
  LogIn,
  LogOut,
  RotateCcw,
  Settings,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { ChessBoard } from './components/ChessBoard';
import { EvalBar } from './components/EvalBar';
import { SettingsModal } from './components/SettingsModal';
import { START_FEN } from './engine/fen';
import { getSharedEngine } from './engine/stockfishWorker';
import { useAuth } from './firebase/AuthContext';
import {
  loadPrivateGeminiKey,
  loadUserProfile,
  savePrivateGeminiKey,
  saveUserProfile,
} from './firebase/firestoreService';
import type { BoardArrow, EngineLine, PositionEval, UserProfile } from './types';

interface Preset {
  id: string;
  label: string;
  fen: string;
  orientation: 'white' | 'black';
}

const PRESETS: Preset[] = [
  { id: 'start', label: 'Start', fen: START_FEN, orientation: 'white' },
  {
    id: 'colle',
    label: 'Colle-Zukertort',
    fen: 'r1bq1rk1/p4ppp/1pnbpn2/2pp4/3P4/1P1BPN2/PBPN1PPP/R2Q1RK1 w - - 0 9',
    orientation: 'white',
  },
  {
    id: 'french_adv',
    label: 'French Advance',
    fen: 'r1b1kbnr/pp3ppp/1qn1p3/2ppP3/3P4/2P2N2/PP3PPP/RNBQKB1R w KQkq - 3 6',
    orientation: 'black',
  },
  {
    id: 'french_cls',
    label: 'French Classical',
    fen: 'rnbqkb1r/ppp2ppp/4pn2/3p4/3PP3/2N5/PPP2PPP/R1BQKBNR w KQkq - 1 4',
    orientation: 'black',
  },
];

interface HistoryEntry {
  fen: string;
  san: string;
  from: string;
  to: string;
  color: 'w' | 'b';
  moveNumber: number;
}

function defaultProfile(uid: string, nickname: string): UserProfile {
  const now = new Date().toISOString();
  return {
    uid,
    nickname: nickname.slice(0, 40) || 'Player',
    targetElo: 1350,
    chessComUsername: '',
    lichessUsername: '',
    preferredModel: 'gemini-3.8-flash',
    boardTheme: 'green',
    hasGeminiKey: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function App() {
  const { user, loading: authLoading, authFallbackUrl, authError, signInWithGoogle, ensureSignedIn, logOut, clearAuthError } =
    useAuth();

  const [profile, setProfile] = useState<UserProfile>(() => defaultProfile('visitor', 'Guest'));
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [startFen, setStartFen] = useState(START_FEN);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [plyIndex, setPlyIndex] = useState(0); // 0 = startFen, N = after history[N-1]
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [fenInput, setFenInput] = useState(START_FEN);
  const [fenError, setFenError] = useState<string | null>(null);

  const [showBestArrow, setShowBestArrow] = useState(true);
  const [showEngineLines, setShowEngineLines] = useState(true);
  const [engineDepth] = useState(14);
  const [engineEval, setEngineEval] = useState<PositionEval | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const currentFen = plyIndex === 0 ? startFen : history[plyIndex - 1].fen;
  const lastMove =
    plyIndex === 0 ? null : { from: history[plyIndex - 1].from, to: history[plyIndex - 1].to };
  const turnLabel = useMemo(() => {
    const parts = currentFen.split(/\s+/);
    return parts[1] === 'b' ? 'Black to move' : 'White to move';
  }, [currentFen]);

  // Load profile + private key strictly after sign-in resolves
  useEffect(() => {
    let cancelled = false;
    if (!user) {
      setProfile(defaultProfile('visitor', 'Guest'));
      setGeminiApiKey('');
      return;
    }

    (async () => {
      try {
        const [loadedProfile, loadedKey] = await Promise.all([
          loadUserProfile(user.uid),
          loadPrivateGeminiKey(user.uid),
        ]);
        if (cancelled) return;
        if (loadedProfile) {
          setProfile(loadedProfile);
        } else {
          setProfile(defaultProfile(user.uid, user.displayName || 'Player'));
        }
        setGeminiApiKey(loadedKey || '');
      } catch {
        if (!cancelled) {
          setProfile(defaultProfile(user.uid, user.displayName || 'Player'));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Keep FEN input synced with current board position
  useEffect(() => {
    setFenInput(currentFen);
    setFenError(null);
  }, [currentFen]);

  // Live Stockfish 18 WASM evaluation on every position change
  useEffect(() => {
    const seq = ++searchSeqRef.current;
    const engine = getSharedEngine();
    engine.stop();
    setAnalyzing(true);
    setEngineError(null);

    engine
      .analyze(currentFen, {
        depth: engineDepth,
        multipv: 3,
        onProgress: (partial) => {
          if (searchSeqRef.current === seq) {
            setEngineEval(partial);
          }
        },
      })
      .then((res) => {
        if (searchSeqRef.current === seq) {
          setEngineEval(res);
          setAnalyzing(false);
        }
      })
      .catch((err) => {
        if (searchSeqRef.current === seq) {
          setEngineError(err instanceof Error ? err.message : 'Engine failed to analyze position.');
          setAnalyzing(false);
        }
      });
  }, [currentFen, engineDepth]);

  // Cleanup worker on unmount
  useEffect(() => {
    return () => {
      getSharedEngine().stop();
    };
  }, []);

  const handlePlayMove = useCallback(
    (move: { from: string; to: string; promotion?: string; uci: string; san: string }) => {
      try {
        const chess = new Chess(currentFen);
        const moveNumber = Number.parseInt(currentFen.split(/\s+/)[5] || '1', 10) || 1;
        const played = chess.move({
          from: move.from,
          to: move.to,
          promotion: move.promotion,
        });
        if (!played) return;
        const nextEntry: HistoryEntry = {
          fen: chess.fen(),
          san: played.san,
          from: played.from,
          to: played.to,
          color: played.color,
          moveNumber,
        };
        setHistory((prev) => [...prev.slice(0, plyIndex), nextEntry]);
        setPlyIndex((prev) => prev + 1);
      } catch {
        // Ignore invalid move
      }
    },
    [currentFen, plyIndex]
  );

  const handlePlayUci = useCallback(
    (uci: string) => {
      if (!uci || uci.length < 4) return;
      handlePlayMove({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length >= 5 ? uci[4] : undefined,
        uci,
        san: '',
      });
    },
    [handlePlayMove]
  );

  const handleLoadFen = useCallback((rawFen: string, nextOrientation?: 'white' | 'black') => {
    const trimmed = rawFen.trim();
    try {
      const check = new Chess(trimmed);
      setStartFen(check.fen());
      setHistory([]);
      setPlyIndex(0);
      setFenError(null);
      if (nextOrientation) setOrientation(nextOrientation);
    } catch {
      setFenError('Invalid FEN string. Check piece placement and turn field.');
    }
  }, []);

  const handleUndo = useCallback(() => {
    setPlyIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleReset = useCallback(() => {
    setStartFen(START_FEN);
    setHistory([]);
    setPlyIndex(0);
    setOrientation('white');
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || settingsOpen) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlyIndex((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlyIndex((p) => Math.min(history.length, p + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPlyIndex(0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPlyIndex(history.length);
      } else if (e.key === 'f' || e.key === 'F') {
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [history.length, settingsOpen]);

  const handleSaveSettings = async (updates: Partial<UserProfile>, newApiKey: string) => {
    const authed = await ensureSignedIn();
    if (!authed) {
      throw new Error('Sign in with Google to save your settings across devices.');
    }
    const now = new Date().toISOString();
    let existingCreatedAt = profile.uid === authed.uid ? profile.createdAt : null;
    if (!existingCreatedAt) {
      const existing = await loadUserProfile(authed.uid);
      existingCreatedAt = existing?.createdAt || now;
    }
    const merged: UserProfile = {
      ...profile,
      ...updates,
      uid: authed.uid,
      hasGeminiKey: Boolean(newApiKey.trim()),
      createdAt: existingCreatedAt,
      updatedAt: now,
    };
    await saveUserProfile(merged);
    await savePrivateGeminiKey(authed.uid, newApiKey);
    setProfile(merged);
    setGeminiApiKey(newApiKey.trim());
  };

  const boardArrows: BoardArrow[] = useMemo(() => {
    if (!showBestArrow || !engineEval || engineEval.lines.length === 0) return [];
    const best = engineEval.lines[0];
    const arrows: BoardArrow[] = [];
    if (best?.bestUci && best.bestUci.length >= 4) {
      arrows.push({ from: best.bestUci.slice(0, 2), to: best.bestUci.slice(2, 4), color: 'green' });
    }
    if (showEngineLines && best?.pvUci && best.pvUci.length >= 2) {
      const reply = best.pvUci[1];
      if (reply && reply.length >= 4) {
        arrows.push({ from: reply.slice(0, 2), to: reply.slice(2, 4), color: 'blue' });
      }
    }
    return arrows;
  }, [showBestArrow, showEngineLines, engineEval]);

  const topLines: EngineLine[] = engineEval?.lines || [];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--fg)]">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] font-extrabold text-sm flex items-center justify-center shrink-0">
              ♞
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-semibold leading-none truncate">Chess Coach</h1>
              <p className="text-[11px] text-[var(--fg-muted)] truncate mt-0.5">
                Live analysis &amp; training workspace
              </p>
            </div>
            <nav className="hidden md:flex items-center gap-1 ml-3 text-xs">
              <span className="px-2.5 py-1 rounded-md bg-[var(--accent)]/15 text-[var(--accent-bright)] font-semibold border border-[var(--accent)]/30">
                Analysis Board
              </span>
              <span className="px-2.5 py-1 rounded-md text-[var(--fg-muted)] opacity-60 cursor-default" title="Planned for Stage 2">
                Opening Drill · Stage 2
              </span>
              <span className="px-2.5 py-1 rounded-md text-[var(--fg-muted)] opacity-60 cursor-default" title="Planned for Stage 3">
                Game Review · Stage 3
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer"
              title="Profile & Coach Settings"
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Settings</span>
              {geminiApiKey && (
                <span className="w-2 h-2 rounded-full bg-emerald-400" title="Gemini API key configured" />
              )}
            </button>

            {!authLoading &&
              (user ? (
                <div className="flex items-center gap-1.5">
                  <span className="hidden sm:inline text-xs font-medium text-[var(--fg-muted)] max-w-[110px] truncate">
                    {profile.nickname || user.displayName || 'Player'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void logOut()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
                    title="Sign out"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Sign Out</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 text-xs font-semibold cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign in with Google</span>
                </button>
              ))}
          </div>
        </div>
      </header>

      {/* Auth Error / Embedded Webview Fallback Banner */}
      {(authError || authFallbackUrl) && (
        <div role="alert" className="bg-amber-500/15 border-b border-amber-500/35 px-4 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
            <span>{authError || 'Google Sign-In requires a standalone browser tab.'}</span>
            <div className="flex items-center gap-2">
              {authFallbackUrl && (
                <a
                  href={authFallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-400 text-neutral-950 font-semibold hover:opacity-90"
                >
                  Open in Browser to Sign In
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={clearAuthError}
                className="p-1 rounded hover:bg-white/10 cursor-pointer"
                aria-label="Dismiss auth notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-5 py-4 sm:py-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,540px)_1fr] gap-4 sm:gap-6 items-start">
          {/* Left: EvalBar + ChessBoard */}
          <section className="space-y-3">
            <div className="flex items-stretch gap-2">
              <EvalBar
                evalCp={engineEval?.evalCp ?? 0}
                mateIn={engineEval?.mateIn ?? null}
                orientation={orientation}
              />
              <div className="flex-1 min-w-0">
                <ChessBoard
                  fen={currentFen}
                  orientation={orientation}
                  theme={profile.boardTheme}
                  interactive
                  allowColor="both"
                  lastMove={lastMove}
                  arrows={boardArrows}
                  onMove={handlePlayMove}
                />
              </div>
            </div>

            {/* Compact Transport Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={plyIndex === 0}
                  onClick={() => setPlyIndex(0)}
                  className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                  title="First position (↑)"
                >
                  <ChevronFirst className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={plyIndex === 0}
                  onClick={() => setPlyIndex((p) => Math.max(0, p - 1))}
                  className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                  title="Previous move (←)"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 text-xs font-mono tabular-nums text-[var(--fg-muted)]">
                  {plyIndex}/{history.length}
                </span>
                <button
                  type="button"
                  disabled={plyIndex >= history.length}
                  onClick={() => setPlyIndex((p) => Math.min(history.length, p + 1))}
                  className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                  title="Next move (→)"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={plyIndex >= history.length}
                  onClick={() => setPlyIndex(history.length)}
                  className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                  title="Latest position (↓)"
                >
                  <ChevronLast className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-xs">
                <span className="px-2 py-1 rounded-md bg-[var(--surface-2)] text-[var(--fg-muted)] font-medium">
                  {turnLabel}
                </span>
                <button
                  type="button"
                  disabled={plyIndex === 0}
                  onClick={handleUndo}
                  className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                  title="Step back"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                  className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  title="Flip board (F)"
                >
                  <FlipVertical2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  title="Reset board"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>

          {/* Right: Engine Analysis, Presets & Move History */}
          <section className="space-y-4 min-w-0">
            {/* Live Stockfish 18 Panel */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                    <Cpu className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold leading-tight">Stockfish 18 Live Analysis</h2>
                    <p className="text-xs text-[var(--fg-muted)]">
                      {analyzing
                        ? `Calculating depth ${engineEval?.depth || 0}/${engineDepth}...`
                        : `Depth ${engineEval?.depth || 0} • runs locally in your browser`}
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] font-mono text-sm font-bold tabular-nums">
                  {engineEval?.evalStr || '+0.0'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--fg-muted)] pb-2 border-b border-[var(--border)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showBestArrow}
                    onChange={(e) => setShowBestArrow(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Best move arrow (green)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showEngineLines}
                    onChange={(e) => setShowEngineLines(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Expected reply arrow (blue)</span>
                </label>
              </div>

              {engineError ? (
                <div role="alert" className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  {engineError}
                </div>
              ) : topLines.length === 0 ? (
                <p className="text-xs text-[var(--fg-muted)] m-0">
                  {analyzing ? 'Starting Stockfish engine...' : 'Game over or no legal moves.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {topLines.map((line) => (
                    <button
                      key={line.rank}
                      type="button"
                      onClick={() => handlePlayUci(line.bestUci)}
                      className="w-full text-left flex items-start gap-2.5 px-3 py-2 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] border border-[var(--border)] transition-colors cursor-pointer"
                      title="Click to play this move"
                    >
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-xs font-bold tabular-nums shrink-0 ${
                          line.rank === 1
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-[var(--surface)] text-[var(--fg-muted)]'
                        }`}
                      >
                        {line.evalStr}
                      </span>
                      <span className="text-xs font-mono leading-relaxed text-[var(--fg)] break-words min-w-0">
                        <strong className="text-emerald-300 mr-1.5">{line.bestSan}</strong>
                        <span className="text-[var(--fg-muted)]">{line.pvSan.slice(1, 6).join(' ')}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Position Presets & FEN Loader */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Quick Positions</h2>
                <span className="text-[11px] text-[var(--fg-muted)]">Drag or tap pieces to explore</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleLoadFen(p.fen, p.orientation)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] border border-[var(--border)] cursor-pointer transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLoadFen(fenInput);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={fenInput}
                  onChange={(e) => setFenInput(e.target.value)}
                  placeholder="Paste any FEN position..."
                  className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-mono text-[var(--fg)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-medium cursor-pointer shrink-0"
                >
                  Load FEN
                </button>
              </form>
              {fenError && (
                <p role="alert" className="text-xs text-red-300 m-0">
                  {fenError}
                </p>
              )}
            </div>

            {/* Move History */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-2.5">
              <h2 className="text-sm font-semibold">Move History</h2>
              {history.length === 0 ? (
                <p className="text-xs text-[var(--fg-muted)] m-0">
                  No moves played yet. Make a move on the board or click a top engine line above.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {history.map((h, i) => {
                    const active = plyIndex === i + 1;
                    const label = h.color === 'w' ? `${h.moveNumber}. ${h.san}` : `${h.moveNumber}... ${h.san}`;
                    return (
                      <button
                        key={`${h.moveNumber}-${h.color}-${i}`}
                        type="button"
                        onClick={() => setPlyIndex(i + 1)}
                        className={`px-2 py-1 rounded text-xs font-mono cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-bold'
                            : 'bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-[var(--fg)]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Stage Roadmap Preview */}
            <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-3.5 text-xs text-[var(--fg-muted)] flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-[var(--accent-bright)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-[var(--fg)]">Stage 1 Live — Foundation Complete</div>
                <p className="m-0 leading-relaxed">
                  Coming next: <strong>Stage 2</strong> (Anki opening drills &amp; repertoire builder),{' '}
                  <strong>Stage 3</strong> (full game review with accuracy &amp; threat arrows), and{' '}
                  <strong>Stage 4</strong> (interactive Q&amp;A coach using your personal Gemini key).
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        profile={profile}
        geminiApiKey={geminiApiKey}
        signedIn={Boolean(user)}
        onSave={handleSaveSettings}
      />
    </div>
  );
}
