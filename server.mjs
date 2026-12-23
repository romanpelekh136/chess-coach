import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// Per-IP sliding-window rate limiter for API routes
const buckets = new Map();
function rateLimit({ max, windowMs }) {
  return (req, res, next) => {
    const key = `${req.path}:${req.ip || req.socket.remoteAddress || 'anon'}`;
    const now = Date.now();
    const list = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (list.length >= max) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    list.push(now);
    buckets.set(key, list);
    if (buckets.size > 5000) {
      for (const [k, v] of buckets.entries()) {
        const fresh = v.filter((ts) => now - ts < windowMs);
        if (fresh.length === 0) buckets.delete(k);
        else buckets.set(k, fresh);
      }
    }
    next();
  };
}

const MODEL_RE = /^[a-zA-Z0-9._-]{3,80}$/;

function extractGeminiKey(req) {
  const raw = req.get('x-gemini-api-key') || '';
  const key = raw.trim();
  if (!key || key.length < 10 || key.length > 300) {
    return null;
  }
  return key;
}

function formatGeminiError(status, payload) {
  const msg = payload?.error?.message || '';
  if (status === 400 && /api[_ ]?key/i.test(msg)) {
    return 'Invalid Gemini API key. Check your key in Google AI Studio.';
  }
  if (status === 401 || status === 403) {
    return msg || 'API key was rejected or lacks permission for the Gemini API.';
  }
  if (status === 404) {
    return 'Selected model was not found for this API key. Try fetching available models in Settings.';
  }
  if (status === 429) {
    return 'Gemini API rate limit or quota exceeded. Wait a minute or switch to a lighter Flash model.';
  }
  return msg || `Gemini API returned HTTP ${status}.`;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/coach/models', rateLimit({ max: 15, windowMs: 60_000 }), async (req, res) => {
  const apiKey = extractGeminiKey(req);
  if (!apiKey) {
    res.status(400).json({ error: 'Missing Gemini API key header.' });
    return;
  }
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      res.status(resp.status >= 400 && resp.status < 500 ? resp.status : 502).json({
        error: formatGeminiError(resp.status, payload),
      });
      return;
    }
    const models = (payload.models || [])
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m) => ({
        id: String(m.name || '').replace(/^models\//, ''),
        displayName: String(m.displayName || m.name || '').trim(),
      }))
      .filter(
        (m) =>
          m.id.startsWith('gemini-') &&
          !/embedding|imagen|tts|audio|live|robotics|veo|lyria|image/i.test(m.id)
      )
      .sort((a, b) => a.id.localeCompare(b.id));

    res.json({ models });
  } catch {
    res.status(502).json({ error: 'Could not reach Gemini API to list models.' });
  }
});

app.post('/api/coach/test-key', rateLimit({ max: 15, windowMs: 60_000 }), async (req, res) => {
  const apiKey = extractGeminiKey(req);
  if (!apiKey) {
    res.status(400).json({ error: 'Missing Gemini API key.' });
    return;
  }
  const model = String(req.body?.model || 'gemini-3.8-flash').trim();
  if (!MODEL_RE.test(model)) {
    res.status(400).json({ error: 'Invalid model ID format.' });
    return;
  }
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Reply with the single word OK.' }] }],
          generationConfig: { maxOutputTokens: 16 },
        }),
        signal: AbortSignal.timeout(12_000),
      }
    );
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      res.status(resp.status >= 400 && resp.status < 500 ? resp.status : 502).json({
        error: formatGeminiError(resp.status, payload),
      });
      return;
    }
    res.json({ ok: true, model });
  } catch {
    res.status(502).json({ error: 'Connection to Gemini API timed out or failed.' });
  }
});

const USERNAME_RE = /^[a-zA-Z0-9_-]{2,40}$/;
const CHESS_USER_AGENT = 'ChessCoach/1.0 (https://github.com/romanpelekh136/chess-coach)';
const GAME_CACHE_TTL_MS = 60_000;
const gameProxyCache = new Map();

function getCachedGames(key) {
  const hit = gameProxyCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > GAME_CACHE_TTL_MS) {
    gameProxyCache.delete(key);
    return null;
  }
  return hit.games;
}

function setCachedGames(key, games) {
  if (gameProxyCache.size >= 200) {
    const oldest = gameProxyCache.keys().next().value;
    if (oldest) gameProxyCache.delete(oldest);
  }
  gameProxyCache.set(key, { ts: Date.now(), games });
}

function parseGamesLimit(raw) {
  const n = Number.parseInt(String(raw ?? '15'), 10);
  if (!Number.isFinite(n)) return 15;
  return Math.max(1, Math.min(30, n));
}

function extractPgnHeader(pgn, name) {
  if (typeof pgn !== 'string') return '';
  const re = new RegExp(`^\\[${name}\\s+"([^"]*)"\\]$`, 'm');
  const m = pgn.match(re);
  return m ? m[1].trim() : '';
}

function cleanOpeningFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parts = rawUrl.split('/').filter(Boolean);
    const slug = parts[parts.length - 1] || '';
    return slug
      .replace(/-\d.*$/, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
  } catch {
    return '';
  }
}

function formatChessComTimeControl(tc) {
  const raw = String(tc || '').trim();
  if (!raw) return '';
  if (raw.includes('/')) {
    const sec = Number.parseInt(raw.split('/')[1], 10);
    if (Number.isFinite(sec) && sec >= 86400) {
      return `${Math.round(sec / 86400)}d/move`;
    }
    return raw;
  }
  const [baseStr, incStr] = raw.split('+');
  const base = Number.parseInt(baseStr, 10);
  const inc = incStr ? Number.parseInt(incStr, 10) : 0;
  if (!Number.isFinite(base) || base <= 0) return raw;
  const mins = base >= 60 && base % 60 === 0 ? `${base / 60}` : `${base}s`;
  if (Number.isFinite(inc) && inc > 0) {
    return base >= 60 && base % 60 === 0 ? `${base / 60}+${inc}` : `${mins}+${inc}`;
  }
  return base >= 60 && base % 60 === 0 ? `${base / 60} min` : mins;
}

function formatLichessTimeControl(clock, daysPerTurn) {
  if (clock && Number.isFinite(clock.initial)) {
    const mins = clock.initial >= 60 && clock.initial % 60 === 0
      ? `${clock.initial / 60}`
      : `${Math.round(clock.initial)}s`;
    const inc = Number.isFinite(clock.increment) ? clock.increment : 0;
    if (inc > 0) {
      return clock.initial >= 60 && clock.initial % 60 === 0
        ? `${clock.initial / 60}+${inc}`
        : `${mins}+${inc}`;
    }
    return clock.initial >= 60 && clock.initial % 60 === 0 ? `${clock.initial / 60} min` : mins;
  }
  if (Number.isFinite(daysPerTurn) && daysPerTurn > 0) {
    return `${daysPerTurn}d/move`;
  }
  return '';
}

function normalizeChessComResult(game, pgn) {
  const wRes = String(game?.white?.result || '');
  const bRes = String(game?.black?.result || '');
  if (wRes === 'win') return '1-0';
  if (bRes === 'win') return '0-1';
  const drawCodes = new Set([
    'agreed',
    'repetition',
    'stalemate',
    'insufficient',
    '50move',
    'timevsinsufficient',
  ]);
  if (drawCodes.has(wRes) || drawCodes.has(bRes)) return '1/2-1/2';
  const hdr = extractPgnHeader(pgn, 'Result');
  if (hdr === '1-0' || hdr === '0-1' || hdr === '1/2-1/2') return hdr;
  return '*';
}

function normalizeLichessResult(game) {
  if (game?.winner === 'white') return '1-0';
  if (game?.winner === 'black') return '0-1';
  if (game?.status === 'draw' || game?.status === 'stalemate') return '1/2-1/2';
  const hdr = extractPgnHeader(game?.pgn, 'Result');
  if (hdr === '1-0' || hdr === '0-1' || hdr === '1/2-1/2') return hdr;
  return '*';
}

app.get('/api/chesscom/games', rateLimit({ max: 20, windowMs: 60_000 }), async (req, res) => {
  const username = String(req.query.username || '').trim();
  if (!USERNAME_RE.test(username)) {
    res.status(400).json({ error: 'Enter a valid Chess.com username (2-40 letters, numbers, _ or -).' });
    return;
  }
  const limit = parseGamesLimit(req.query.limit);
  const lower = username.toLowerCase();
  const cacheKey = `chesscom:${lower}:${limit}`;
  const cached = getCachedGames(cacheKey);
  if (cached) {
    res.json({ games: cached });
    return;
  }

  try {
    const archivesResp = await fetch(
      `https://api.chess.com/pub/player/${encodeURIComponent(lower)}/games/archives`,
      {
        headers: { 'User-Agent': CHESS_USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      }
    );
    if (archivesResp.status === 404) {
      res.status(404).json({ error: `Chess.com player "${username}" was not found.` });
      return;
    }
    if (archivesResp.status === 429) {
      res.status(429).json({ error: 'Chess.com is temporarily rate limiting requests. Please retry shortly.' });
      return;
    }
    if (!archivesResp.ok) {
      res.status(502).json({ error: 'Could not reach Chess.com game archives.' });
      return;
    }
    const archivesJson = await archivesResp.json().catch(() => ({}));
    const archives = Array.isArray(archivesJson.archives) ? archivesJson.archives : [];
    const recentArchives = archives
      .filter((u) => typeof u === 'string' && u.startsWith('https://api.chess.com/pub/player/'))
      .slice(-3)
      .reverse();

    const collected = [];
    for (const archiveUrl of recentArchives) {
      if (collected.length >= limit) break;
      const monthResp = await fetch(archiveUrl, {
        headers: { 'User-Agent': CHESS_USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!monthResp.ok) continue;
      const monthJson = await monthResp.json().catch(() => ({}));
      const rawGames = Array.isArray(monthJson.games) ? monthJson.games : [];
      for (const g of rawGames) {
        if (!g || g.rules !== 'chess' || typeof g.pgn !== 'string' || !g.pgn.trim()) continue;
        collected.push(g);
      }
    }

    collected.sort((a, b) => (Number(b.end_time) || 0) - (Number(a.end_time) || 0));
    const games = collected.slice(0, limit).map((g) => {
      const whiteName = String(g.white?.username || 'White');
      const blackName = String(g.black?.username || 'Black');
      const userSide =
        whiteName.toLowerCase() === lower
          ? 'white'
          : blackName.toLowerCase() === lower
            ? 'black'
            : null;
      const ecoUrl = extractPgnHeader(g.pgn, 'ECOUrl') || (typeof g.eco === 'string' ? g.eco : '');
      const opening =
        extractPgnHeader(g.pgn, 'Opening') ||
        cleanOpeningFromUrl(ecoUrl) ||
        extractPgnHeader(g.pgn, 'ECO') ||
        '';
      const endSec = Number(g.end_time);
      const playedAt = Number.isFinite(endSec) && endSec > 0 ? new Date(endSec * 1000).toISOString() : '';
      const rawUrl = typeof g.url === 'string' && g.url.startsWith('https://') ? g.url : '';
      const idPart = rawUrl ? rawUrl.split('/').pop() : String(g.uuid || endSec || Math.random());

      return {
        id: `cc_${String(idPart).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`,
        source: 'chesscom',
        url: rawUrl,
        white: whiteName.slice(0, 60),
        whiteRating: Number.isFinite(g.white?.rating) ? Math.round(g.white.rating) : null,
        black: blackName.slice(0, 60),
        blackRating: Number.isFinite(g.black?.rating) ? Math.round(g.black.rating) : null,
        result: normalizeChessComResult(g, g.pgn),
        userSide,
        timeControl: formatChessComTimeControl(g.time_control),
        timeClass: String(g.time_class || ''),
        opening: opening.slice(0, 120),
        playedAt,
        pgn: g.pgn.trim().slice(0, 30_000),
      };
    });

    setCachedGames(cacheKey, games);
    res.json({ games });
  } catch {
    res.status(502).json({ error: 'Could not load games from Chess.com. Please try again.' });
  }
});

app.get('/api/lichess/games', rateLimit({ max: 20, windowMs: 60_000 }), async (req, res) => {
  const username = String(req.query.username || '').trim();
  if (!USERNAME_RE.test(username)) {
    res.status(400).json({ error: 'Enter a valid Lichess username (2-40 letters, numbers, _ or -).' });
    return;
  }
  const limit = parseGamesLimit(req.query.limit);
  const lower = username.toLowerCase();
  const cacheKey = `lichess:${lower}:${limit}`;
  const cached = getCachedGames(cacheKey);
  if (cached) {
    res.json({ games: cached });
    return;
  }

  try {
    const apiUrl =
      `https://lichess.org/api/games/user/${encodeURIComponent(username)}` +
      `?max=${limit}&pgnInJson=true&opening=true&perfType=bullet,blitz,rapid,classical,correspondence`;
    const resp = await fetch(apiUrl, {
      headers: {
        Accept: 'application/x-ndjson',
        'User-Agent': CHESS_USER_AGENT,
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.status === 404) {
      res.status(404).json({ error: `Lichess player "${username}" was not found.` });
      return;
    }
    if (resp.status === 429) {
      res.status(429).json({ error: 'Lichess is temporarily rate limiting requests. Please retry shortly.' });
      return;
    }
    if (!resp.ok) {
      res.status(502).json({ error: 'Could not reach Lichess games API.' });
      return;
    }

    const bodyText = await resp.text();
    const lines = bodyText.split('\n');
    const games = [];
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      let g;
      try {
        g = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (!g || g.variant !== 'standard' || typeof g.pgn !== 'string' || !g.pgn.trim()) continue;
      const whiteName = String(g.players?.white?.user?.name || g.players?.white?.user?.id || 'White');
      const blackName = String(g.players?.black?.user?.name || g.players?.black?.user?.id || 'Black');
      const userSide =
        whiteName.toLowerCase() === lower
          ? 'white'
          : blackName.toLowerCase() === lower
            ? 'black'
            : null;
      const tsMs = Number(g.lastMoveAt || g.createdAt);
      const playedAt = Number.isFinite(tsMs) && tsMs > 0 ? new Date(tsMs).toISOString() : '';
      const gameId = String(g.id || '').replace(/[^a-zA-Z0-9_-]/g, '');

      games.push({
        id: `li_${gameId || Math.random().toString(36).slice(2, 8)}`,
        source: 'lichess',
        url: gameId ? `https://lichess.org/${gameId}` : '',
        white: whiteName.slice(0, 60),
        whiteRating: Number.isFinite(g.players?.white?.rating) ? Math.round(g.players.white.rating) : null,
        black: blackName.slice(0, 60),
        blackRating: Number.isFinite(g.players?.black?.rating) ? Math.round(g.players.black.rating) : null,
        result: normalizeLichessResult(g),
        userSide,
        timeControl: formatLichessTimeControl(g.clock, g.daysPerTurn),
        timeClass: String(g.speed || ''),
        opening: String(g.opening?.name || '').slice(0, 120),
        playedAt,
        pgn: g.pgn.trim().slice(0, 30_000),
      });
    }

    setCachedGames(cacheKey, games);
    res.json({ games });
  } catch {
    res.status(502).json({ error: 'Could not load games from Lichess. Please try again.' });
  }
});

// Serve static assets (explicit WASM MIME type for Stockfish Web Worker, no COOP/COEP headers)
if (fs.existsSync(distDir)) {
  app.use(
    '/stockfish',
    express.static(path.join(distDir, 'stockfish'), {
      maxAge: '30d',
      immutable: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        }
      },
    })
  );

  app.use(express.static(distDir, { maxAge: '1h' }));

  app.get(/.*/, (req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'API route not found.' });
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(port, host, () => {
  console.log(`Chess Coach listening on http://localhost:${port}`);
});
