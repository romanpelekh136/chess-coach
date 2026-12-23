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
