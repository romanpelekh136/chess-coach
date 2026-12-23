import { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  GitBranch,
  Library,
  Loader2,
  Microscope,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { ChessBoard } from './ChessBoard';
import { STARTER_REPERTOIRES } from '../data/starterRepertoires';
import { normalizeFen, sideToMove, START_FEN, stripNag } from '../engine/fen';
import {
  compileRepertoirePositions,
  exportRepertoireToPgn,
  importPgnToLines,
} from '../srs/repertoireGraph';
import { computeDeckStats, createInitialSm2State } from '../srs/sm2';
import type {
  AcceptedAlternative,
  BoardTheme,
  MistakeLog,
  Repertoire,
  RepertoireLine,
  RepertoireStep,
  ReviewCard,
  Side,
  Sm2State,
} from '../types';

type SubTab = 'editor' | 'starters' | 'mistakes';

export interface RepertoireViewProps {
  currentUid: string;
  repertoires: Repertoire[];
  reviewCardsById: Record<string, ReviewCard>;
  mistakeLogs: MistakeLog[];
  boardTheme: BoardTheme;
  signedIn: boolean;
  onSaveRepertoire: (repertoire: Repertoire) => Promise<void>;
  onDeleteRepertoire: (repertoireId: string) => Promise<void>;
  onInstallStarter: (sourceKey: string) => Promise<void>;
  onDeleteMistakeLog: (logId: string) => Promise<void>;
  onDrillRepertoire: (repertoireId: string) => void;
  onDrillPosition: (cardId: string) => void;
  onOpenInAnalysis: (fen: string, orientation: Side) => void;
  onSignIn: () => Promise<void>;
}

interface PlaybackSnapshot {
  fen: string;
  fenKey: string;
  lastMove: { from: string; to: string; san: string; uci: string } | null;
  moveLabel: string;
  stepIndex: number; // -1 for setup moves, >= 0 for line.steps[stepIndex]
}

function playRawMove(chess: Chess, raw: string) {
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

function buildLineSnapshots(line: RepertoireLine | null): PlaybackSnapshot[] {
  const chess = new Chess(START_FEN);
  const snaps: PlaybackSnapshot[] = [
    {
      fen: START_FEN,
      fenKey: normalizeFen(START_FEN),
      lastMove: null,
      moveLabel: 'Start',
      stepIndex: -1,
    },
  ];
  if (!line) return snaps;

  const pushMove = (raw: string, stepIndex: number) => {
    const moveNum = Number.parseInt(chess.fen().split(/\s+/)[5] || '1', 10) || 1;
    const turn = chess.turn();
    const move = playRawMove(chess, raw);
    if (!move) return false;
    const fen = chess.fen();
    snaps.push({
      fen,
      fenKey: normalizeFen(fen),
      lastMove: {
        from: move.from,
        to: move.to,
        san: move.san,
        uci: `${move.from}${move.to}${move.promotion || ''}`,
      },
      moveLabel: turn === 'w' ? `${moveNum}. ${move.san}` : `${moveNum}... ${move.san}`,
      stepIndex,
    });
    return true;
  };

  for (const s of line.setupMoves) {
    if (!pushMove(s, -1)) return snaps;
  }
  for (let i = 0; i < line.steps.length; i++) {
    if (!pushMove(line.steps[i].uci || line.steps[i].san, i)) break;
  }
  return snaps;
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

export function RepertoireView({
  currentUid,
  repertoires,
  reviewCardsById,
  mistakeLogs,
  boardTheme,
  signedIn,
  onSaveRepertoire,
  onDeleteRepertoire,
  onInstallStarter,
  onDeleteMistakeLog,
  onDrillRepertoire,
  onDrillPosition,
  onOpenInAnalysis,
  onSignIn,
}: RepertoireViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('editor');
  const [selectedRepId, setSelectedRepId] = useState<string>(repertoires[0]?.id || '');
  const [selectedLineId, setSelectedLineId] = useState<string>('');
  const [ply, setPly] = useState(0);

  // Local editable draft synced when switching repertoires
  const [draft, setDraft] = useState<Repertoire | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // New repertoire inline form
  const [showNewRepForm, setShowNewRepForm] = useState(false);
  const [newRepName, setNewRepName] = useState('');
  const [newRepSide, setNewRepSide] = useState<Side>('white');
  const [newRepDesc, setNewRepDesc] = useState('');

  // Pending mid-line move choice (branch vs alternative)
  const [pendingBranch, setPendingBranch] = useState<{
    from: string;
    to: string;
    uci: string;
    san: string;
    fenKey: string;
    prefixUci: string[];
  } | null>(null);

  // PGN Importer modal state
  const [pgnOpen, setPgnOpen] = useState(false);
  const [pgnText, setPgnText] = useState('');
  const [pgnError, setPgnError] = useState<string | null>(null);

  // Installing starter indicator
  const [installingKey, setInstallingKey] = useState<string | null>(null);

  // Ensure a valid repertoire is always selected
  useEffect(() => {
    if (repertoires.length === 0) {
      setSelectedRepId('');
      setDraft(null);
      setDirty(false);
      return;
    }
    const found = repertoires.find((r) => r.id === selectedRepId) || repertoires[0];
    if (found.id !== selectedRepId) {
      setSelectedRepId(found.id);
    }
    if (!dirty || draft?.id !== found.id) {
      setDraft(structuredClone(found));
      setDirty(false);
      const nextLine = found.lines.find((l) => l.id === selectedLineId) || found.lines[0];
      setSelectedLineId(nextLine?.id || '');
      if (draft?.id !== found.id) {
        setPly(0);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repertoires, selectedRepId]);

  const activeLine = useMemo(() => {
    if (!draft) return null;
    return draft.lines.find((l) => l.id === selectedLineId) || draft.lines[0] || null;
  }, [draft, selectedLineId]);

  const snapshots = useMemo(() => buildLineSnapshots(activeLine), [activeLine]);
  const safePly = Math.min(ply, Math.max(0, snapshots.length - 1));
  const currentSnap = snapshots[safePly] || snapshots[0];
  const currentStep =
    activeLine && currentSnap && currentSnap.stepIndex >= 0
      ? activeLine.steps[currentSnap.stepIndex]
      : null;

  const repStatsMap = useMemo(() => {
    const map = new Map<string, { lineCount: number; posCount: number; dueCount: number }>();
    for (const rep of repertoires) {
      const positions = compileRepertoirePositions(rep);
      const stats = computeDeckStats(positions.map((p) => cardToSm2(reviewCardsById[p.cardKey])));
      map.set(rep.id, {
        lineCount: rep.lines.length,
        posCount: positions.length,
        dueCount: stats.due,
      });
    }
    return map;
  }, [repertoires, reviewCardsById]);

  // Starter gallery compiled stats
  const starterMeta = useMemo(() => {
    return STARTER_REPERTOIRES.map((tpl) => {
      const temp: Repertoire = {
        id: tpl.sourceKey,
        uid: 'tpl',
        name: tpl.name,
        side: tpl.side,
        description: tpl.description,
        sourceKey: tpl.sourceKey,
        lines: tpl.lines,
        alternatives: {},
        createdAt: '',
        updatedAt: '',
      };
      const installed = repertoires.find((r) => r.sourceKey === tpl.sourceKey) || null;
      return {
        tpl,
        posCount: compileRepertoirePositions(temp).length,
        installed,
      };
    });
  }, [repertoires]);

  // PGN live preview
  const pgnPreview = useMemo(() => {
    if (!pgnOpen || !pgnText.trim() || !draft) return null;
    try {
      return importPgnToLines(pgnText, draft.side, { maxPlies: 24 });
    } catch {
      return null;
    }
  }, [pgnOpen, pgnText, draft]);

  // Aggregate recurring mistakes by (repertoireId, fenKey)
  const recurringMistakes = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        repertoireId: string;
        repertoireName: string;
        lineTitle: string;
        cardId: string;
        fenKey: string;
        fen: string;
        side: Side;
        count: number;
        totalCpLoss: number;
        lastPlayedSan: string;
        expectedSan: string;
        refutationSan: string;
        note: string;
        lastAt: string;
      }
    >();

    for (const log of mistakeLogs) {
      const key = `${log.repertoireId}::${log.fenKey}`;
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          key,
          repertoireId: log.repertoireId,
          repertoireName: log.repertoireName,
          lineTitle: log.lineTitle,
          cardId: log.cardId,
          fenKey: log.fenKey,
          fen: log.fen,
          side: log.side,
          count: 1,
          totalCpLoss: log.cpLoss,
          lastPlayedSan: log.playedSan,
          expectedSan: log.expectedSan,
          refutationSan: log.refutationSan,
          note: log.note,
          lastAt: log.createdAt,
        });
      } else {
        existing.count += 1;
        existing.totalCpLoss += log.cpLoss;
        if (log.createdAt > existing.lastAt) {
          existing.lastAt = log.createdAt;
          existing.lastPlayedSan = log.playedSan;
          existing.refutationSan = log.refutationSan || existing.refutationSan;
          existing.note = log.note || existing.note;
        }
      }
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.lastAt.localeCompare(a.lastAt);
    });
  }, [mistakeLogs]);

  const mutateDraft = (updater: (prev: Repertoire) => Repertoire) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setDirty(true);
    setStatusMsg(null);
  };

  const handleSelectRepertoire = (rep: Repertoire) => {
    setSelectedRepId(rep.id);
    setDraft(structuredClone(rep));
    setSelectedLineId(rep.lines[0]?.id || '');
    setPly(0);
    setDirty(false);
    setPendingBranch(null);
    setStatusMsg(null);
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSaveRepertoire(draft);
      setDirty(false);
      setStatusMsg({ kind: 'ok', text: signedIn ? 'Repertoire saved to your account.' : 'Saved locally for this session.' });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save repertoire.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateRepertoire = async () => {
    const trimmed = newRepName.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'custom';
    const uid = currentUid || 'visitor';
    const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 95) || 'visitor';
    const id = `${safeUid}_${slug}_${Date.now().toString(36).slice(-5)}`;
    const newRep: Repertoire = {
      id,
      uid,
      name: trimmed.slice(0, 80),
      side: newRepSide,
      description: newRepDesc.trim().slice(0, 400) || `Custom ${newRepSide} opening repertoire.`,
      sourceKey: 'custom',
      lines: [
        {
          id: `line_${Date.now().toString(36)}`,
          title: 'Main Line',
          goal: 'Play moves directly on the board to build this line.',
          takeaway: '',
          tags: ['custom'],
          setupMoves: [],
          steps: [],
        },
      ],
      alternatives: {},
      createdAt: now,
      updatedAt: now,
    };
    setSaving(true);
    try {
      await onSaveRepertoire(newRep);
      setSelectedRepId(newRep.id);
      setDraft(structuredClone(newRep));
      setSelectedLineId(newRep.lines[0].id);
      setPly(0);
      setDirty(false);
      setShowNewRepForm(false);
      setNewRepName('');
      setNewRepDesc('');
      setStatusMsg({ kind: 'ok', text: `Created "${newRep.name}".` });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not create repertoire.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAddLine = () => {
    if (!draft) return;
    const newLine: RepertoireLine = {
      id: `line_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      title: `Line ${draft.lines.length + 1}`,
      goal: '',
      takeaway: '',
      tags: ['custom'],
      setupMoves: [],
      steps: [],
    };
    mutateDraft((prev) => ({ ...prev, lines: [...prev.lines, newLine] }));
    setSelectedLineId(newLine.id);
    setPly(0);
    setPendingBranch(null);
  };

  const handleDeleteLine = (lineId: string) => {
    if (!draft) return;
    const remaining = draft.lines.filter((l) => l.id !== lineId);
    mutateDraft((prev) => ({ ...prev, lines: remaining }));
    if (selectedLineId === lineId) {
      setSelectedLineId(remaining[0]?.id || '');
      setPly(0);
    }
  };

  const handleBoardMove = (move: { from: string; to: string; promotion?: string; uci: string; san: string }) => {
    if (!draft || !activeLine) return;
    const atEnd = safePly === snapshots.length - 1;
    const moverIsPlayer =
      sideToMove(currentSnap.fen) === (draft.side === 'white' ? 'w' : 'b');

    if (atEnd) {
      const nextStep: RepertoireStep = {
        actor: moverIsPlayer ? 'player' : 'opponent',
        uci: move.uci,
        san: move.san,
        why: '',
      };
      mutateDraft((prev) => ({
        ...prev,
        lines: prev.lines.map((l) =>
          l.id === activeLine.id ? { ...l, steps: [...l.steps, nextStep] } : l
        ),
      }));
      setPly(safePly + 1);
      setPendingBranch(null);
      return;
    }

    // Mid-line move: let user choose to branch a new line or save as alternative
    const prefixUci = snapshots
      .slice(1, safePly + 1)
      .map((s) => s.lastMove?.uci || '')
      .filter(Boolean);
    setPendingBranch({
      from: move.from,
      to: move.to,
      uci: move.uci,
      san: move.san,
      fenKey: currentSnap.fenKey,
      prefixUci,
    });
  };

  const handleConfirmBranchLine = () => {
    if (!draft || !activeLine || !pendingBranch) return;
    const moverIsPlayer =
      sideToMove(currentSnap.fen) === (draft.side === 'white' ? 'w' : 'b');
    const newLine: RepertoireLine = {
      id: `branch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      title: `${activeLine.title} (${pendingBranch.san})`.slice(0, 100),
      goal: activeLine.goal,
      takeaway: '',
      tags: ['branch'],
      setupMoves: [...pendingBranch.prefixUci],
      steps: [
        {
          actor: moverIsPlayer ? 'player' : 'opponent',
          uci: pendingBranch.uci,
          san: pendingBranch.san,
          why: '',
        },
      ],
    };
    mutateDraft((prev) => ({ ...prev, lines: [...prev.lines, newLine] }));
    setSelectedLineId(newLine.id);
    setPly(newLine.setupMoves.length + 1);
    setPendingBranch(null);
  };

  const handleConfirmAddAlt = () => {
    if (!draft || !pendingBranch) return;
    const alt: AcceptedAlternative = {
      uci: pendingBranch.uci,
      san: pendingBranch.san,
      note: 'Added from repertoire editor.',
      cpLoss: 0,
      addedAt: new Date().toISOString(),
    };
    mutateDraft((prev) => {
      const existing = prev.alternatives[pendingBranch.fenKey] || [];
      if (existing.some((a) => a.uci === alt.uci)) return prev;
      return {
        ...prev,
        alternatives: {
          ...prev.alternatives,
          [pendingBranch.fenKey]: [...existing, alt],
        },
      };
    });
    setPendingBranch(null);
    setStatusMsg({ kind: 'ok', text: `Added ${alt.san} as an accepted alternative. Remember to save.` });
  };

  const handleRemoveAlternative = (fenKey: string, uci: string) => {
    mutateDraft((prev) => {
      const nextList = (prev.alternatives[fenKey] || []).filter((a) => a.uci !== uci);
      const nextAlts = { ...prev.alternatives };
      if (nextList.length === 0) delete nextAlts[fenKey];
      else nextAlts[fenKey] = nextList;
      return { ...prev, alternatives: nextAlts };
    });
  };

  const handleExportPgn = () => {
    if (!draft) return;
    const pgn = exportRepertoireToPgn(draft);
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'repertoire'}.pgn`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleConfirmPgnImport = () => {
    if (!draft || !pgnPreview || pgnPreview.lines.length === 0) {
      setPgnError('Paste a valid PGN with at least one legal move.');
      return;
    }
    const maxNew = Math.max(0, 100 - draft.lines.length);
    if (maxNew === 0) {
      setPgnError('This repertoire already has the maximum of 100 lines.');
      return;
    }
    const linesToAdd = pgnPreview.lines.slice(0, maxNew);
    mutateDraft((prev) => ({
      ...prev,
      lines: [...prev.lines, ...linesToAdd],
    }));
    setSelectedLineId(linesToAdd[0].id);
    setPly(0);
    setPgnOpen(false);
    setPgnText('');
    setPgnError(null);
    setStatusMsg({
      kind: 'ok',
      text: `Imported ${linesToAdd.length} line${linesToAdd.length === 1 ? '' : 's'}. Click Save Changes to persist.`,
    });
  };

  const currentAlts = currentSnap ? draft?.alternatives[currentSnap.fenKey] || [] : [];

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSubTab('editor')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              subTab === 'editor'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--fg-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--fg)]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            My Repertoires ({repertoires.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('starters')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              subTab === 'starters'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--fg-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--fg)]'
            }`}
          >
            <Library className="w-3.5 h-3.5" />
            Starter Gallery ({STARTER_REPERTOIRES.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mistakes')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              subTab === 'mistakes'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--fg-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--fg)]'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Recurring Mistakes ({recurringMistakes.length})
          </button>
        </div>

        {!signedIn && (
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/15 text-[var(--accent-bright)] text-xs font-semibold cursor-pointer hover:bg-[var(--accent)]/25"
          >
            Sign in to Sync Across Devices
          </button>
        )}
      </div>

      {statusMsg && (
        <div
          role="alert"
          className={`rounded-xl px-3.5 py-2 text-xs border flex items-center justify-between gap-2 ${
            statusMsg.kind === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-100'
              : 'bg-red-500/15 border-red-500/35 text-red-100'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="cursor-pointer opacity-75 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: My Repertoires & Line Editor */}
      {subTab === 'editor' && (
        <div className="space-y-4">
          {/* Repertoire Selector Strip */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {repertoires.map((rep) => {
                  const st = repStatsMap.get(rep.id) || { lineCount: 0, posCount: 0, dueCount: 0 };
                  const active = rep.id === draft?.id;
                  return (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => handleSelectRepertoire(rep)}
                      className={`text-left px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--fg)]'
                          : 'border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-[var(--fg-muted)]'
                      }`}
                    >
                      <div className="font-semibold text-[var(--fg)] flex items-center gap-1.5">
                        <span
                          className={`inline-block w-2.5 h-2.5 rounded-full border ${
                            rep.side === 'white' ? 'bg-white border-neutral-500' : 'bg-neutral-900 border-neutral-400'
                          }`}
                        />
                        {rep.name}
                      </div>
                      <div className="text-[11px] opacity-85 mt-0.5">
                        {st.lineCount} lines • {st.posCount} pos • {st.dueCount} due
                      </div>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowNewRepForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Repertoire
              </button>
            </div>

            {showNewRepForm && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[160px] space-y-1">
                  <span className="text-[11px] text-[var(--fg-muted)]">Name</span>
                  <input
                    value={newRepName}
                    onChange={(e) => setNewRepName(e.target.value)}
                    maxLength={80}
                    placeholder="e.g. Sicilian Najdorf"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--fg-muted)]">Side</span>
                  <select
                    value={newRepSide}
                    onChange={(e) => setNewRepSide(e.target.value === 'black' ? 'black' : 'white')}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                  >
                    <option value="white">White</option>
                    <option value="black">Black</option>
                  </select>
                </label>
                <label className="flex-1 min-w-[180px] space-y-1">
                  <span className="text-[11px] text-[var(--fg-muted)]">Description</span>
                  <input
                    value={newRepDesc}
                    onChange={(e) => setNewRepDesc(e.target.value)}
                    maxLength={400}
                    placeholder="Short goal or plan..."
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <button
                  type="button"
                  disabled={!newRepName.trim() || saving}
                  onClick={() => void handleCreateRepertoire()}
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Create
                </button>
              </div>
            )}
          </div>

          {!draft ? (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-8 text-center text-sm text-[var(--fg-muted)]">
              Create a repertoire or pick one from the Starter Gallery to get started.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,460px)_1fr] gap-4 items-start">
              {/* Left: Interactive Line Board */}
              <section className="space-y-3">
                <ChessBoard
                  fen={currentSnap?.fen || START_FEN}
                  orientation={draft.side}
                  theme={boardTheme}
                  interactive={Boolean(activeLine)}
                  allowColor="both"
                  lastMove={currentSnap?.lastMove ? { from: currentSnap.lastMove.from, to: currentSnap.lastMove.to } : null}
                  onMove={handleBoardMove}
                />

                <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3 py-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safePly === 0}
                      onClick={() => {
                        setPly(0);
                        setPendingBranch(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronFirst className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={safePly === 0}
                      onClick={() => {
                        setPly((p) => Math.max(0, p - 1));
                        setPendingBranch(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2 text-xs font-mono tabular-nums text-[var(--fg-muted)]">
                      {safePly}/{Math.max(0, snapshots.length - 1)}
                    </span>
                    <button
                      type="button"
                      disabled={safePly >= snapshots.length - 1}
                      onClick={() => {
                        setPly((p) => Math.min(snapshots.length - 1, p + 1));
                        setPendingBranch(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={safePly >= snapshots.length - 1}
                      onClick={() => {
                        setPly(Math.max(0, snapshots.length - 1));
                        setPendingBranch(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLast className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenInAnalysis(currentSnap?.fen || START_FEN, draft.side)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
                  >
                    <Microscope className="w-3.5 h-3.5" />
                    Analyze
                  </button>
                </div>

                {pendingBranch && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
                    <div className="font-semibold text-amber-100 flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5" />
                      Played {pendingBranch.san} mid-line
                    </div>
                    <p className="text-[var(--fg-muted)] m-0">
                      Branch a brand-new line starting here, or accept {pendingBranch.san} as an extra valid move at this
                      position.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleConfirmBranchLine}
                        className="px-3 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] font-semibold cursor-pointer"
                      >
                        Branch New Line
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmAddAlt}
                        className="px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 font-semibold cursor-pointer"
                      >
                        Add as Alternative
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingBranch(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-[var(--fg-muted)] m-0 px-1">
                  Tip: Jump to the end of a line and play moves on the board to extend it, or play mid-line to branch.
                </p>
              </section>

              {/* Right: Repertoire Actions, Line List & Step Note Editor */}
              <section className="space-y-4 min-w-0">
                {/* Header Controls */}
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <h2 className="text-base font-semibold truncate">{draft.name}</h2>
                      <p className="text-xs text-[var(--fg-muted)] m-0">{draft.description}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onDrillRepertoire(draft.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer hover:opacity-90"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Drill
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPgnOpen(true);
                          setPgnError(null);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
                      >
                        <FileUp className="w-3.5 h-3.5" />
                        Import PGN
                      </button>
                      <button
                        type="button"
                        onClick={handleExportPgn}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export PGN
                      </button>
                      <button
                        type="button"
                        disabled={saving || !dirty}
                        onClick={() => void handleSaveDraft()}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-45 ${
                          dirty
                            ? 'bg-emerald-500 text-neutral-950 hover:bg-emerald-400'
                            : 'border border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg-muted)]'
                        }`}
                      >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        {dirty ? 'Save Changes*' : 'Saved'}
                      </button>
                    </div>
                  </div>

                  {/* Line chips */}
                  <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--fg-muted)]">
                        Lines ({draft.lines.length})
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleAddLine}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-[11px] font-medium cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Add Line
                        </button>
                        {confirmDeleteId === draft.id ? (
                          <div className="flex items-center gap-1 text-[11px]">
                            <span className="text-red-300">Delete pack?</span>
                            <button
                              type="button"
                              onClick={() => {
                                const id = draft.id;
                                setConfirmDeleteId(null);
                                void onDeleteRepertoire(id);
                              }}
                              className="px-2 py-0.5 rounded bg-red-500 text-white font-semibold cursor-pointer"
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-0.5 rounded bg-[var(--surface-2)] cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(draft.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-red-300 hover:bg-red-500/15 text-[11px] cursor-pointer"
                            title="Delete repertoire"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto chess-scroll">
                      {draft.lines.map((line) => (
                        <button
                          key={line.id}
                          type="button"
                          onClick={() => {
                            setSelectedLineId(line.id);
                            setPly(0);
                            setPendingBranch(null);
                          }}
                          className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors ${
                            activeLine?.id === line.id
                              ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--fg)] font-semibold'
                              : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg-muted)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          {line.title}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Active Line Metadata & Moves */}
                {activeLine && (
                  <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Line Details</h3>
                      {draft.lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteLine(activeLine.id)}
                          className="text-[11px] text-red-300 hover:underline cursor-pointer"
                        >
                          Remove Line
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-[11px] text-[var(--fg-muted)]">Line Title</span>
                        <input
                          value={activeLine.title}
                          maxLength={120}
                          onChange={(e) =>
                            mutateDraft((prev) => ({
                              ...prev,
                              lines: prev.lines.map((l) =>
                                l.id === activeLine.id ? { ...l, title: e.target.value } : l
                              ),
                            }))
                          }
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--fg-muted)]">Plan / Goal</span>
                        <input
                          value={activeLine.goal}
                          maxLength={240}
                          onChange={(e) =>
                            mutateDraft((prev) => ({
                              ...prev,
                              lines: prev.lines.map((l) =>
                                l.id === activeLine.id ? { ...l, goal: e.target.value } : l
                              ),
                            }))
                          }
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--fg-muted)]">Takeaway</span>
                        <input
                          value={activeLine.takeaway}
                          maxLength={240}
                          onChange={(e) =>
                            mutateDraft((prev) => ({
                              ...prev,
                              lines: prev.lines.map((l) =>
                                l.id === activeLine.id ? { ...l, takeaway: e.target.value } : l
                              ),
                            }))
                          }
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                    </div>

                    {/* Move chips */}
                    <div className="space-y-1.5">
                      <span className="text-[11px] text-[var(--fg-muted)]">Moves (click to inspect/edit notes)</span>
                      <div className="flex flex-wrap gap-1">
                        {snapshots.slice(1).map((snap, i) => {
                          const idx = i + 1;
                          const isCurrent = safePly === idx;
                          const isStep = snap.stepIndex >= 0;
                          return (
                            <button
                              key={`${snap.moveLabel}-${idx}`}
                              type="button"
                              onClick={() => {
                                setPly(idx);
                                setPendingBranch(null);
                              }}
                              className={`px-2 py-1 rounded text-xs font-mono cursor-pointer transition-colors ${
                                isCurrent
                                  ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-bold'
                                  : isStep
                                    ? 'bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface-hover)] border border-[var(--accent)]/30'
                                    : 'bg-[var(--surface-2)] text-[var(--fg-muted)] hover:bg-[var(--surface-hover)]'
                              }`}
                            >
                              {snap.moveLabel}
                            </button>
                          );
                        })}
                        {snapshots.length <= 1 && (
                          <span className="text-xs text-[var(--fg-muted)]">
                            No moves yet. Play a move on the board to start building this line.
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Per-step coaching note editor */}
                    {currentStep && (
                      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold">
                            Notes for <span className="font-mono">{currentSnap.moveLabel}</span> ({currentStep.actor})
                          </span>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[var(--fg-muted)]">Why this move?</span>
                          <textarea
                            rows={2}
                            value={currentStep.why || ''}
                            onChange={(e) =>
                              mutateDraft((prev) => ({
                                ...prev,
                                lines: prev.lines.map((l) =>
                                  l.id === activeLine.id
                                    ? {
                                        ...l,
                                        steps: l.steps.map((st, sIdx) =>
                                          sIdx === currentSnap.stepIndex ? { ...st, why: e.target.value } : st
                                        ),
                                      }
                                    : l
                                ),
                              }))
                            }
                            placeholder="Explain the purpose, pawn structure, or tactical motif..."
                            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                          />
                        </label>
                        {currentStep.actor === 'player' && (
                          <label className="block space-y-1">
                            <span className="text-[11px] text-[var(--fg-muted)]">Drill Hint</span>
                            <input
                              value={currentStep.hint || ''}
                              onChange={(e) =>
                                mutateDraft((prev) => ({
                                  ...prev,
                                  lines: prev.lines.map((l) =>
                                    l.id === activeLine.id
                                      ? {
                                          ...l,
                                          steps: l.steps.map((st, sIdx) =>
                                            sIdx === currentSnap.stepIndex ? { ...st, hint: e.target.value } : st
                                          ),
                                        }
                                      : l
                                  ),
                                }))
                              }
                              placeholder="Short nudge shown when user asks for a hint..."
                              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]"
                            />
                          </label>
                        )}
                      </div>
                    )}

                    {/* Accepted alternatives at current normalized FEN */}
                    {currentAlts.length > 0 && (
                      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1.5">
                        <div className="text-xs font-semibold text-emerald-200">
                          Accepted Alternatives at this position
                        </div>
                        {currentAlts.map((alt) => (
                          <div key={alt.uci} className="flex items-center justify-between gap-2 text-xs">
                            <span>
                              <strong className="font-mono text-emerald-300">{alt.san}</strong>{' '}
                              <span className="text-[var(--fg-muted)]">
                                {alt.note || `Δ${alt.cpLoss} cp`}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveAlternative(currentSnap.fenKey, alt.uci)}
                              className="text-red-300 hover:underline text-[11px] cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Starter Repertoire Gallery */}
      {subTab === 'starters' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {starterMeta.map(({ tpl, posCount, installed }) => (
            <div
              key={tpl.sourceKey}
              className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-3.5 h-3.5 rounded-full border ${
                        tpl.side === 'white' ? 'bg-white border-neutral-500' : 'bg-neutral-900 border-neutral-400'
                      }`}
                    />
                    <h3 className="text-base font-semibold">{tpl.name}</h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[11px] font-medium capitalize text-[var(--fg-muted)]">
                    {tpl.side}
                  </span>
                </div>
                <p className="text-xs text-[var(--fg-muted)] leading-relaxed m-0">{tpl.description}</p>
                <div className="flex flex-wrap gap-2 text-[11px] text-[var(--fg-muted)] pt-1">
                  <span className="px-2 py-0.5 rounded bg-[var(--surface-2)]">
                    {tpl.lines.length} curated lines
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[var(--surface-2)]">
                    {posCount} drill positions
                  </span>
                  {installed && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                      <Check className="w-3 h-3" /> In My Repertoires
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {installed ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onDrillRepertoire(installed.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer hover:opacity-90"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Drill Now
                    </button>
                    <button
                      type="button"
                      disabled={installingKey === tpl.sourceKey}
                      onClick={async () => {
                        setInstallingKey(tpl.sourceKey);
                        try {
                          await onInstallStarter(tpl.sourceKey);
                          setStatusMsg({ kind: 'ok', text: `Reset ${tpl.name} to curated starter lines.` });
                        } catch (err) {
                          setStatusMsg({
                            kind: 'err',
                            text: err instanceof Error ? err.message : `Could not reset ${tpl.name}.`,
                          });
                        } finally {
                          setInstallingKey(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Pack
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={installingKey === tpl.sourceKey}
                    onClick={async () => {
                      setInstallingKey(tpl.sourceKey);
                      try {
                        await onInstallStarter(tpl.sourceKey);
                        setStatusMsg({ kind: 'ok', text: `Added ${tpl.name} to your repertoires.` });
                      } catch (err) {
                        setStatusMsg({
                          kind: 'err',
                          text: err instanceof Error ? err.message : `Could not add ${tpl.name}.`,
                        });
                      } finally {
                        setInstallingKey(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
                  >
                    {installingKey === tpl.sourceKey ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    Add to My Repertoires
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: Recurring Mistakes Summary */}
      {subTab === 'mistakes' && (
        <div className="space-y-4">
          {recurringMistakes.length === 0 ? (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 text-center space-y-2">
              <AlertTriangle className="w-9 h-9 text-[var(--fg-muted)] mx-auto opacity-60" />
              <h3 className="text-base font-semibold">No Opening Mistakes Logged Yet</h3>
              <p className="text-xs text-[var(--fg-muted)] max-w-md mx-auto m-0">
                Whenever you miss a position during Opening Drill and grade it <strong>Again</strong> or{' '}
                <strong>Hard</strong>, it appears here so you can spot recurring weak spots fast.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                {recurringMistakes.map((group) => {
                  const avgLoss = Math.round(group.totalCpLoss / group.count);
                  return (
                    <div
                      key={group.key}
                      className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex flex-wrap items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-200 border border-red-500/35 text-[11px] font-bold">
                            Missed {group.count}×
                          </span>
                          <span className="text-xs font-semibold text-[var(--accent-bright)]">
                            {group.repertoireName}
                          </span>
                          <span className="text-xs text-[var(--fg-muted)]">{group.lineTitle}</span>
                        </div>
                        <div className="text-xs text-[var(--fg)] font-mono">
                          Played <strong className="text-orange-300">{group.lastPlayedSan}</strong> • Expected{' '}
                          <strong className="text-emerald-300">{group.expectedSan}</strong> • Avg Δ{avgLoss} cp
                        </div>
                        {group.refutationSan && (
                          <div className="text-[11px] text-red-200 font-mono">
                            Refutation: {group.refutationSan}
                          </div>
                        )}
                        {group.note && (
                          <p className="text-xs text-[var(--fg-muted)] m-0 leading-relaxed">{group.note}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onDrillPosition(group.cardId)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          Drill Position
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenInAnalysis(group.fen, group.side)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
                        >
                          <Microscope className="w-3 h-3" />
                          Analyze
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-2.5">
                <h3 className="text-sm font-semibold">Recent History ({mistakeLogs.length})</h3>
                <div className="divide-y divide-[var(--border)] max-h-64 overflow-y-auto chess-scroll">
                  {mistakeLogs.slice(0, 40).map((log) => (
                    <div key={log.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="text-[var(--fg-muted)] font-mono mr-2">
                          {log.createdAt.slice(0, 10)}
                        </span>
                        <strong className="mr-1.5">{log.repertoireName}</strong>
                        <span className="font-mono text-orange-300">{log.playedSan}</span>
                        <span className="text-[var(--fg-muted)]"> → </span>
                        <span className="font-mono text-emerald-300">{log.expectedSan}</span>
                        <span className="text-[var(--fg-muted)] ml-2">({log.verdict})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteMistakeLog(log.id)}
                        className="p-1 rounded hover:bg-red-500/15 text-[var(--fg-muted)] hover:text-red-300 cursor-pointer shrink-0"
                        title="Delete log entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* PGN Importer Modal */}
      {pgnOpen && draft && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto chess-scroll shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
              <div>
                <h2 className="text-base font-semibold">Import PGN into {draft.name}</h2>
                <p className="text-xs text-[var(--fg-muted)]">
                  Supports single or multi-game PGNs, {'{comments}'}, NAGs, and nested (variations).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPgnOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] cursor-pointer text-[var(--fg-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <textarea
                rows={8}
                value={pgnText}
                onChange={(e) => {
                  setPgnText(e.target.value);
                  setPgnError(null);
                }}
                placeholder={`[Event "My Study"]\n1. d4 d5 2. Nf3 Nf6 3. e3 e6 4. Bd3 c5 5. b3 {Core Colle-Zukertort plan} (5. c3 Nc6)`}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs font-mono focus:outline-none focus:border-[var(--accent)]"
              />

              {pgnPreview && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1.5 text-xs">
                  <div className="font-semibold text-emerald-300">
                    Preview: {pgnPreview.lines.length} line{pgnPreview.lines.length === 1 ? '' : 's'} •{' '}
                    {pgnPreview.positionCount} unique {draft.side} positions
                  </div>
                  {pgnPreview.lines.slice(0, 6).map((l) => (
                    <div key={l.id} className="text-[var(--fg-muted)] truncate">
                      • {l.title} ({l.steps.length} plies)
                    </div>
                  ))}
                  {pgnPreview.warnings.length > 0 && (
                    <div className="text-amber-200 pt-1">
                      Warnings: {pgnPreview.warnings.slice(0, 3).join(' ')}
                    </div>
                  )}
                </div>
              )}

              {pgnError && (
                <p role="alert" className="text-xs text-red-300 m-0">
                  {pgnError}
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setPgnOpen(false)}
                className="px-4 py-2 rounded-lg text-xs border border-[var(--border)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!pgnPreview || pgnPreview.lines.length === 0}
                onClick={handleConfirmPgnImport}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
              >
                Import Lines
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
