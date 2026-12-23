import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Cpu,
  ExternalLink,
  Layers,
  LogIn,
  LogOut,
  Settings,
  X,
} from 'lucide-react';
import { AnalysisView } from './components/AnalysisView';
import { DrillView } from './components/DrillView';
import { GameReviewView } from './components/GameReviewView';
import { RepertoireView } from './components/RepertoireView';
import { SettingsModal } from './components/SettingsModal';
import { instantiateStarterRepertoire } from './data/starterRepertoires';
import { START_FEN } from './engine/fen';
import { getSharedEngine } from './engine/stockfishWorker';
import { useAuth } from './firebase/AuthContext';
import {
  createMistakeLog,
  deleteGameReview,
  deleteMistakeLog,
  deleteRepertoireCascade,
  loadPrivateGeminiKey,
  loadUserGameReviews,
  loadUserMistakeLogs,
  loadUserProfile,
  loadUserRepertoires,
  loadUserReviewCards,
  saveGameReview,
  savePrivateGeminiKey,
  saveRepertoire,
  saveReviewCard,
  saveUserProfile,
} from './firebase/firestoreService';
import { compileRepertoirePositions, makeCardId } from './srs/repertoireGraph';
import { createInitialSm2State, isCardDue, sm2Update } from './srs/sm2';
import type {
  AcceptedAlternative,
  AppTab,
  CompiledPosition,
  GameReview,
  MistakeLog,
  MoveComparison,
  Repertoire,
  RepertoireLine,
  ReviewCard,
  ReviewRating,
  Side,
  UserProfile,
} from './types';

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

function buildDefaultStarters(uid: string): Repertoire[] {
  const cz = instantiateStarterRepertoire('colle_zukertort', uid);
  const fr = instantiateStarterRepertoire('french_defense', uid);
  return [cz, fr].filter((item): item is Repertoire => item !== null);
}

function readInitialTab(): AppTab {
  if (typeof window === 'undefined') return 'drill';
  const hash = window.location.hash.replace('#', '').toLowerCase();
  if (hash === 'repertoire' || hash === 'review' || hash === 'analysis' || hash === 'drill') {
    return hash;
  }
  return 'drill';
}

export function App() {
  const {
    user,
    loading: authLoading,
    authFallbackUrl,
    authError,
    signInWithGoogle,
    ensureSignedIn,
    logOut,
    clearAuthError,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>(readInitialTab);
  const [profile, setProfile] = useState<UserProfile>(() => defaultProfile('visitor', 'Guest'));
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Repertoire / SRS state
  const [repertoires, setRepertoires] = useState<Repertoire[]>(() => buildDefaultStarters('visitor'));
  const [reviewCardsById, setReviewCardsById] = useState<Record<string, ReviewCard>>({});
  const [mistakeLogs, setMistakeLogs] = useState<MistakeLog[]>([]);
  const [gameReviews, setGameReviews] = useState<GameReview[]>([]);
  const [focusCardId, setFocusCardId] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  // Tracks which repertoire IDs are already persisted in the user's cloud account
  const savedRepertoireIdsRef = useRef<Set<string>>(new Set());
  // Tracks whether loadUserProfile succeeded for the active signed-in user
  const profileLoadedRef = useRef<boolean>(false);

  // Cross-tab Analysis jump state
  const [analysisJump, setAnalysisJump] = useState<{ fen: string; orientation: Side; version: number }>({
    fen: START_FEN,
    orientation: 'white',
    version: 0,
  });

  // Sync active tab to URL hash and stop engine when switching views
  const switchTab = useCallback((tab: AppTab) => {
    getSharedEngine().stop();
    setActiveTab(tab);
    if (typeof window !== 'undefined' && window.location.hash !== `#${tab}`) {
      window.history.replaceState(null, '', `#${tab}`);
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const next = readInitialTab();
      setActiveTab(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    return () => {
      getSharedEngine().stop();
    };
  }, []);

  // Load user profile + private key + repertoire data after sign-in resolves
  useEffect(() => {
    let cancelled = false;
    if (!user) {
      savedRepertoireIdsRef.current.clear();
      profileLoadedRef.current = false;
      setProfile(defaultProfile('visitor', 'Guest'));
      setGeminiApiKey('');
      setRepertoires(buildDefaultStarters('visitor'));
      setReviewCardsById({});
      setMistakeLogs([]);
      setGameReviews([]);
      setDataError(null);
      return;
    }

    profileLoadedRef.current = false;
    (async () => {
      try {
        const [loadedProfile, loadedKey, loadedReps, loadedCards, loadedLogs, loadedReviews] =
          await Promise.all([
            loadUserProfile(user.uid),
            loadPrivateGeminiKey(user.uid),
            loadUserRepertoires(user.uid),
            loadUserReviewCards(user.uid),
            loadUserMistakeLogs(user.uid),
            loadUserGameReviews(user.uid),
          ]);
        if (cancelled) return;

        profileLoadedRef.current = true;
        setProfile(loadedProfile || defaultProfile(user.uid, user.displayName || 'Player'));
        setGeminiApiKey(loadedKey || '');

        if (loadedReps.length > 0) {
          savedRepertoireIdsRef.current = new Set(loadedReps.map((r) => r.id));
          setRepertoires(loadedReps);
        } else {
          // Display defaults in memory without writing until user performs a save/review
          savedRepertoireIdsRef.current.clear();
          setRepertoires(buildDefaultStarters(user.uid));
        }

        const cardMap: Record<string, ReviewCard> = {};
        for (const card of loadedCards) {
          cardMap[card.id] = card;
        }
        setReviewCardsById(cardMap);
        setMistakeLogs(loadedLogs);
        setGameReviews(loadedReviews);
        setDataError(null);
      } catch (err) {
        if (!cancelled) {
          profileLoadedRef.current = false;
          setProfile(defaultProfile(user.uid, user.displayName || 'Player'));
          setDataError(err instanceof Error ? err.message : 'Could not load your saved training data.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const totalDueCount = useMemo(() => {
    let count = 0;
    for (const rep of repertoires) {
      for (const pos of compileRepertoirePositions(rep)) {
        const existing = reviewCardsById[pos.cardKey];
        const sm2 = existing
          ? {
              reps: existing.reps,
              intervalDays: existing.intervalDays,
              ease: existing.ease,
              lapses: existing.lapses,
              dueDate: existing.dueDate,
              lastReviewedAt: existing.lastReviewedAt,
              status: existing.status,
              lastMistake: existing.lastMistake,
            }
          : createInitialSm2State();
        if (isCardDue(sm2, undefined, true)) count += 1;
      }
    }
    return count;
  }, [repertoires, reviewCardsById]);

  // Helper enforcing FK order: persist parent repertoire BEFORE child ReviewCard or MistakeLog
  const ensureRepertoirePersisted = useCallback(
    async (repertoire: Repertoire, uid: string) => {
      if (savedRepertoireIdsRef.current.has(repertoire.id)) return;
      const toSave: Repertoire = repertoire.uid === uid ? repertoire : { ...repertoire, uid };
      await saveRepertoire(toSave);
      savedRepertoireIdsRef.current.add(toSave.id);
    },
    []
  );

  const handleSaveSettings = async (updates: Partial<UserProfile>, newApiKey: string) => {
    const authed = await ensureSignedIn();
    if (!authed) {
      throw new Error('Sign in with Google to save your settings across devices.');
    }
    const now = new Date().toISOString();
    let existingCreatedAt =
      profile.uid === authed.uid && profileLoadedRef.current ? profile.createdAt : null;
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
    profileLoadedRef.current = true;
    setProfile(merged);
    setGeminiApiKey(newApiKey.trim());
  };

  const handleSaveRepertoire = async (repertoire: Repertoire) => {
    const now = new Date().toISOString();
    const updated: Repertoire = { ...repertoire, updatedAt: now };
    setRepertoires((prev) => {
      const idx = prev.findIndex((r) => r.id === updated.id);
      if (idx === -1) return [...prev, updated];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
    if (user) {
      const cloudRep: Repertoire = { ...updated, uid: user.uid };
      await saveRepertoire(cloudRep);
      savedRepertoireIdsRef.current.add(cloudRep.id);
    }
  };

  const handleDeleteRepertoire = async (repertoireId: string) => {
    setRepertoires((prev) => prev.filter((r) => r.id !== repertoireId));
    setReviewCardsById((prev) => {
      const next: Record<string, ReviewCard> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.repertoireId !== repertoireId) next[k] = v;
      }
      return next;
    });
    setMistakeLogs((prev) => prev.filter((l) => l.repertoireId !== repertoireId));
    if (user && savedRepertoireIdsRef.current.has(repertoireId)) {
      await deleteRepertoireCascade(user.uid, repertoireId);
      savedRepertoireIdsRef.current.delete(repertoireId);
    }
  };

  const handleInstallStarter = async (sourceKey: string) => {
    const uid = user?.uid || 'visitor';
    const created = instantiateStarterRepertoire(sourceKey, uid);
    if (!created) return;
    const existing = repertoires.find((r) => r.id === created.id);
    if (existing?.createdAt) {
      created.createdAt = existing.createdAt;
    }
    await handleSaveRepertoire(created);
  };

  const handleRecordReview = async (
    repertoire: Repertoire,
    position: CompiledPosition,
    rating: ReviewRating,
    mistakeNote?: string
  ) => {
    const existing = reviewCardsById[position.cardKey];
    const currentSm2 = existing
      ? {
          reps: existing.reps,
          intervalDays: existing.intervalDays,
          ease: existing.ease,
          lapses: existing.lapses,
          dueDate: existing.dueDate,
          lastReviewedAt: existing.lastReviewedAt,
          status: existing.status,
          lastMistake: existing.lastMistake,
        }
      : createInitialSm2State();
    const nextSm2 = sm2Update(currentSm2, rating, { mistakeNote });
    const now = new Date().toISOString();
    const uid = user?.uid || 'visitor';

    const card: ReviewCard = {
      id: position.cardKey,
      uid,
      repertoireId: repertoire.id,
      fenKey: position.fenKey,
      fen: position.fen,
      side: position.side,
      status: nextSm2.status,
      reps: nextSm2.reps,
      intervalDays: nextSm2.intervalDays,
      ease: nextSm2.ease,
      lapses: nextSm2.lapses,
      dueDate: nextSm2.dueDate,
      lastReviewedAt: nextSm2.lastReviewedAt,
      lastMistake: nextSm2.lastMistake,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    setReviewCardsById((prev) => ({ ...prev, [card.id]: card }));

    if (user) {
      await ensureRepertoirePersisted(repertoire, user.uid);
      await saveReviewCard(card);
    }
  };

  const handleAcceptAlternative = async (
    repertoire: Repertoire,
    fenKey: string,
    alt: AcceptedAlternative
  ) => {
    const existingAlts = repertoire.alternatives[fenKey] || [];
    if (existingAlts.some((a) => a.uci === alt.uci)) return;
    const updated: Repertoire = {
      ...repertoire,
      alternatives: {
        ...repertoire.alternatives,
        [fenKey]: [...existingAlts, alt],
      },
      updatedAt: new Date().toISOString(),
    };
    await handleSaveRepertoire(updated);
  };

  const handleLogMistake = async (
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
  ) => {
    const expected = position.expectedMoves[0];
    if (!expected) return;
    const uid = user?.uid || 'visitor';
    const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'visitor';
    const id = `${safeUid}_ms_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const entry: MistakeLog = {
      id,
      uid,
      repertoireId: repertoire.id,
      repertoireName: repertoire.name,
      lineTitle: position.lineTitles[0] || 'Opening Line',
      cardId: position.cardKey,
      fenKey: position.fenKey,
      fen: position.fen,
      side: position.side,
      playedSan: data.playedSan,
      playedUci: data.playedUci,
      expectedSan: expected.san,
      expectedUci: expected.uci,
      cpLoss: data.cpLoss,
      verdict: data.verdict,
      refutationSan: data.refutationSan,
      note: data.note,
      createdAt: new Date().toISOString(),
    };

    setMistakeLogs((prev) => [entry, ...prev]);

    if (user) {
      await ensureRepertoirePersisted(repertoire, user.uid);
      await createMistakeLog(entry);
    }
  };

  const handleDeleteMistakeLog = async (logId: string) => {
    setMistakeLogs((prev) => prev.filter((l) => l.id !== logId));
    if (user) {
      await deleteMistakeLog(logId);
    }
  };

  const handleOpenInAnalysis = (fen: string, orientation: Side) => {
    setAnalysisJump((prev) => ({ fen, orientation, version: prev.version + 1 }));
    switchTab('analysis');
  };

  const handleDrillRepertoire = (repertoireId: string) => {
    // Switching to Drill view lets user pick any deck; jump straight there
    setFocusCardId(null);
    void repertoireId;
    switchTab('drill');
  };

  const handleDrillPosition = (cardId: string) => {
    setFocusCardId(cardId);
    switchTab('drill');
  };

  const handleSaveGameReview = async (review: GameReview): Promise<GameReview> => {
    const authed = await ensureSignedIn();
    if (!authed) {
      throw new Error('Sign in with Google to save your game review across devices.');
    }
    const ownsPrefix = review.id.startsWith(`${authed.uid}_`) && review.uid === authed.uid;
    const id = ownsPrefix
      ? review.id.slice(0, 180)
      : `${authed.uid}_gr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`.slice(
          0,
          180
        );
    const now = new Date().toISOString();
    const toSave: GameReview = {
      ...review,
      id,
      uid: authed.uid,
      createdAt: ownsPrefix && review.createdAt ? review.createdAt : now,
      updatedAt: now,
    };
    await saveGameReview(toSave);
    setGameReviews((prev) => [toSave, ...prev.filter((item) => item.id !== toSave.id)]);
    return toSave;
  };

  const handleDeleteGameReview = async (reviewId: string) => {
    setGameReviews((prev) => prev.filter((r) => r.id !== reviewId));
    if (user) {
      await deleteGameReview(reviewId);
    }
  };

  const handleAddPositionToAnki = async (
    targetRepId: string | 'new_mistakes_pack',
    targetSide: Side,
    line: RepertoireLine,
    fenKey: string
  ): Promise<{ repertoireId: string; cardId: string }> => {
    const uid = user?.uid || 'visitor';
    let target: Repertoire | undefined;
    if (targetRepId === 'new_mistakes_pack') {
      const packId = `${uid}_game_mistakes_${targetSide}`;
      target = repertoires.find((r) => r.id === packId);
      if (!target) {
        const now = new Date().toISOString();
        target = {
          id: packId,
          uid,
          name: `Game Mistakes (${targetSide === 'white' ? 'White' : 'Black'})`,
          side: targetSide,
          description: 'Positions saved from Game Review for spaced-repetition practice.',
          sourceKey: 'game_mistakes',
          lines: [],
          alternatives: {},
          createdAt: now,
          updatedAt: now,
        };
      }
    } else {
      target = repertoires.find((r) => r.id === targetRepId);
    }
    if (!target) {
      throw new Error('Target repertoire was not found.');
    }
    const updated: Repertoire = {
      ...target,
      lines: [...target.lines, line],
      updatedAt: new Date().toISOString(),
    };
    await handleSaveRepertoire(updated);
    return {
      repertoireId: updated.id,
      cardId: makeCardId(updated.id, fenKey),
    };
  };

  const navItems: Array<{ id: AppTab; label: string; icon: typeof Layers; badge?: number }> = [
    { id: 'drill', label: 'Opening Drill', icon: Layers, badge: totalDueCount },
    { id: 'repertoire', label: 'Repertoire', icon: BookOpen },
    { id: 'review', label: 'Game Review', icon: Activity },
    { id: 'analysis', label: 'Analysis Board', icon: Cpu },
  ];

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
                Opening trainer &amp; live engine workspace
              </p>
            </div>
            <nav className="hidden md:flex items-center gap-1 ml-3 text-xs">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => switchTab(item.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--accent)]/15 text-[var(--accent-bright)] font-semibold border border-[var(--accent)]/30'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-hover)] border border-transparent'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-[10px] font-bold">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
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

        {/* Mobile Tab Strip */}
        <nav className="md:hidden border-t border-[var(--border)] px-3 py-1.5 flex items-center gap-1 overflow-x-auto chess-scroll text-xs">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--accent)]/15 text-[var(--accent-bright)] font-semibold border border-[var(--accent)]/30'
                    : 'text-[var(--fg-muted)] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="px-1.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-[10px] font-bold">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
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

      {dataError && (
        <div role="alert" className="bg-red-500/15 border-b border-red-500/35 px-4 py-2 text-xs text-red-100">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
            <span>Could not sync training data. Please try refreshing or signing in again.</span>
            <button
              type="button"
              onClick={() => setDataError(null)}
              className="p-1 rounded hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-5 py-4 sm:py-6">
        {activeTab === 'drill' && (
          <DrillView
            repertoires={repertoires}
            reviewCardsById={reviewCardsById}
            boardTheme={profile.boardTheme}
            signedIn={Boolean(user)}
            focusCardId={focusCardId}
            onClearFocus={() => setFocusCardId(null)}
            onRecordReview={handleRecordReview}
            onAcceptAlternative={handleAcceptAlternative}
            onLogMistake={handleLogMistake}
            onInstallStarter={handleInstallStarter}
            onOpenInAnalysis={handleOpenInAnalysis}
            onSignIn={async () => {
              await signInWithGoogle();
            }}
            onGoToRepertoire={() => switchTab('repertoire')}
          />
        )}

        {activeTab === 'repertoire' && (
          <RepertoireView
            currentUid={user?.uid || 'visitor'}
            repertoires={repertoires}
            reviewCardsById={reviewCardsById}
            mistakeLogs={mistakeLogs}
            boardTheme={profile.boardTheme}
            signedIn={Boolean(user)}
            onSaveRepertoire={handleSaveRepertoire}
            onDeleteRepertoire={handleDeleteRepertoire}
            onInstallStarter={handleInstallStarter}
            onDeleteMistakeLog={handleDeleteMistakeLog}
            onDrillRepertoire={handleDrillRepertoire}
            onDrillPosition={handleDrillPosition}
            onOpenInAnalysis={handleOpenInAnalysis}
            onSignIn={async () => {
              await signInWithGoogle();
            }}
          />
        )}

        {activeTab === 'review' && (
          <GameReviewView
            currentUid={user?.uid || 'visitor'}
            profile={profile}
            boardTheme={profile.boardTheme}
            signedIn={Boolean(user)}
            repertoires={repertoires}
            savedReviews={gameReviews}
            settingsOpen={settingsOpen}
            onSaveReview={handleSaveGameReview}
            onDeleteReview={handleDeleteGameReview}
            onAddPositionToAnki={handleAddPositionToAnki}
            onDrillPosition={handleDrillPosition}
            onOpenInAnalysis={handleOpenInAnalysis}
            onSignIn={async () => {
              await signInWithGoogle();
            }}
          />
        )}

        {activeTab === 'analysis' && (
          <AnalysisView
            boardTheme={profile.boardTheme}
            initialFen={analysisJump.fen}
            initialOrientation={analysisJump.orientation}
            loadVersion={analysisJump.version}
            settingsOpen={settingsOpen}
          />
        )}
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
