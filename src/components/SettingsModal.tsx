import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Loader2, RefreshCw, X } from 'lucide-react';
import { DEFAULT_GEMINI_MODELS, type BoardTheme, type UserProfile } from '../types';
import { fetchGeminiModels, testGeminiKey } from '../lib/coachApi';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  profile: UserProfile;
  geminiApiKey: string;
  signedIn: boolean;
  onSave: (profile: Partial<UserProfile>, newApiKey: string) => Promise<void>;
}

export function SettingsModal({ open, onClose, profile, geminiApiKey, signedIn, onSave }: SettingsModalProps) {
  const [nickname, setNickname] = useState(profile.nickname);
  const [targetElo, setTargetElo] = useState(String(profile.targetElo));
  const [chessComUsername, setChessComUsername] = useState(profile.chessComUsername);
  const [lichessUsername, setLichessUsername] = useState(profile.lichessUsername);
  const [boardTheme, setBoardTheme] = useState<BoardTheme>(profile.boardTheme);
  const [apiKey, setApiKey] = useState(geminiApiKey);
  const [showKey, setShowKey] = useState(false);
  const [preferredModel, setPreferredModel] = useState(profile.preferredModel || 'gemini-3.8-flash');
  const [models, setModels] = useState<Array<{ id: string; label: string }>>(DEFAULT_GEMINI_MODELS);

  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setNickname(profile.nickname);
    setTargetElo(String(profile.targetElo));
    setChessComUsername(profile.chessComUsername);
    setLichessUsername(profile.lichessUsername);
    setBoardTheme(profile.boardTheme);
    setApiKey(geminiApiKey);
    setPreferredModel(profile.preferredModel || 'gemini-3.8-flash');
    setStatusMsg(null);
  }, [open, profile, geminiApiKey]);

  if (!open) return null;

  const handleFetchModels = async () => {
    if (!apiKey.trim()) {
      setStatusMsg({ kind: 'err', text: 'Enter your Gemini API key first to load available models.' });
      return;
    }
    setFetchingModels(true);
    setStatusMsg(null);
    try {
      const found = await fetchGeminiModels(apiKey.trim());
      if (found.length > 0) {
        setModels(found.map((m) => ({ id: m.id, label: m.displayName || m.id })));
        if (!found.some((m) => m.id === preferredModel)) {
          setPreferredModel(found[0].id);
        }
        setStatusMsg({ kind: 'ok', text: `Loaded ${found.length} available models from your key.` });
      }
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to list models.' });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTest = async () => {
    if (!apiKey.trim()) {
      setStatusMsg({ kind: 'err', text: 'Paste a Gemini API key first.' });
      return;
    }
    setTesting(true);
    setStatusMsg(null);
    try {
      const res = await testGeminiKey(apiKey.trim(), preferredModel);
      setStatusMsg({ kind: 'ok', text: `Connected successfully using ${res.model}!` });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Connection failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const eloNum = Math.max(400, Math.min(3500, Number.parseInt(targetElo, 10) || 1200));
      await onSave(
        {
          nickname: nickname.trim() || 'Player',
          targetElo: eloNum,
          chessComUsername: chessComUsername.trim(),
          lichessUsername: lichessUsername.trim(),
          preferredModel: preferredModel.trim() || 'gemini-3.8-flash',
          boardTheme,
          hasGeminiKey: Boolean(apiKey.trim()),
        },
        apiKey.trim()
      );
      onClose();
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save settings.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3">
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto chess-scroll shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
          <div>
            <h2 className="text-base font-semibold">Profile &amp; Coach Settings</h2>
            <p className="text-xs text-[var(--fg-muted)]">
              {signedIn ? 'Synced to your account across devices' : 'Sign in with Google when saving to sync across devices'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] cursor-pointer text-[var(--fg-muted)]"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--fg-muted)]">Nickname</span>
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={40}
                placeholder="Your name"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--fg-muted)]">Your Elo (for explanations)</span>
              <input
                type="number"
                min={400}
                max={3500}
                value={targetElo}
                onChange={(e) => setTargetElo(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--fg-muted)]">Chess.com username</span>
              <input
                value={chessComUsername}
                onChange={(e) => setChessComUsername(e.target.value)}
                maxLength={40}
                placeholder="optional"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--fg-muted)]">Lichess username</span>
              <input
                value={lichessUsername}
                onChange={(e) => setLichessUsername(e.target.value)}
                maxLength={40}
                placeholder="optional"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[var(--fg-muted)]">Board Theme</span>
            <div className="grid grid-cols-3 gap-2">
              {(['green', 'slate', 'wood'] as BoardTheme[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setBoardTheme(t)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium capitalize border cursor-pointer transition-colors ${
                    boardTheme === t
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--fg)]'
                      : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg-muted)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* BYOK Gemini API Section */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-sm font-semibold">Personal Gemini API Key (BYOK)</span>
              </div>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline shrink-0"
              >
                Get free key <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-xs text-[var(--fg-muted)] leading-relaxed m-0">
              Optional. Opening drills and full-game engine review work without any key. Adding your personal key unlocks
              conversational explanations grounded in Stockfish calculations. Your key is stored privately for your account only.
            </p>

            <div className="flex gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                maxLength={300}
                placeholder="Paste your Gemini API key..."
                autoComplete="off"
                className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-mono focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="px-2.5 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs cursor-pointer hover:bg-[var(--surface-hover)]"
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={preferredModel}
                onChange={(e) => setPreferredModel(e.target.value)}
                className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleFetchModels()}
                disabled={fetchingModels}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                Models
              </button>
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testing}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent)]/15 hover:bg-[var(--accent)]/25 text-xs font-medium text-emerald-200 cursor-pointer disabled:opacity-50"
              >
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Test
              </button>
            </div>

            {statusMsg && (
              <div
                role="alert"
                className={`rounded-lg px-3 py-2 text-xs ${
                  statusMsg.kind === 'ok'
                    ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-200'
                    : 'bg-red-500/15 border border-red-500/35 text-red-200'
                }`}
              >
                {statusMsg.text}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium border border-[var(--border)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {signedIn ? 'Save Settings' : 'Sign In & Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
