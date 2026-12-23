# Chess Coach Roadmap

One milestone per chat. Each milestone is tested, pushed to GitHub, and deployed live before starting the next.

## Status

- [x] **Milestone 1 — Foundation, Live Board, Engine, Sign-In & First Deploy**
  - Interactive `ChessBoard` (drag-and-drop + mobile tap + promotion + multi-color SVG arrows + themes)
  - Live vertical `EvalBar` + **Stockfish 18 lite-single WASM** Web Worker (MultiPV 3, clickable lines)
  - Quick opening presets (`Start`, `Colle-Zukertort`, `French Advance`, `French Classical`) + FEN loader + keyboard shortcuts
  - Google Sign-In (deferred on save) + `SettingsModal` (nickname, Elo, Chess.com/Lichess handles, board theme, private BYOK Gemini API key + Fetch Models + Test Connection)
  - Least-privilege `firestore.rules` for `users` and `users_private` (linted, audited, released)
  - Unit tests (`tests/fen.test.ts`, `tests/accuracy.test.ts`)
  - Live URL: https://chess-coach-1088228180107.europe-west2.run.app
  - Security rules audit: `4/5` (released to `cloud.firestore/chess-coach-db`)
  - Checks: `npm test` (9/9 passed), `npm run build` (passed), `npx eslint firestore.rules` (passed)

- [x] **Milestone 2 — Anki Opening Trainer & Repertoire Builder**
  - Added `repertoires`, `reviewCards`, `mistakeLogs` to `firebase-blueprint.json`, `firestore.rules` (hardened with UID/parent ID prefix binding, regex & `is int`/ISO format checks, immutable `side`/`sourceKey`), and `src/firebase/firestoreService.ts` (`uid`-scoped queries, client-side sorting, paginated `deleteRepertoireCascade`)
  - Pure TypeScript SM-2 scheduler (`src/srs/sm2.ts`) + transposition-aware graph compiler, deterministic FEN card IDs & PGN import/export (`src/srs/repertoireGraph.ts`) + unit tests (`tests/sm2.test.ts`, `tests/repertoire.test.ts`)
  - 4 verified starter packs (`src/data/starterRepertoires.ts`): Colle-Zukertort (5 lines from `romanpelekh136/chess-trainer/repertoire/` + move-order transposition line), French Defense (5 lines from `chess-trainer`), London System (4 lines), and Caro-Kann Defense (4 lines)
  - `DrillView.tsx`: move-level SRS queue (`relearning` first), instant Stockfish WASM wrong-move comparison, interactive refutation stepper & arrows, **+ Accept as Alternative** (`Δcp <= 35`), Hint/Reveal, `Again` re-queueing
  - `RepertoireView.tsx`: edit lines/notes, mid-line branch/alternative tools, multi-game PGN importer/exporter, starter gallery (with `Reset Pack` preserving `createdAt`), recurring mistakes summary + extracted `AnalysisView.tsx` & responsive tab navigation
  - Live URL: https://chess-coach-1088228180107.europe-west2.run.app (revision `chess-coach-00002-dhn`)
  - Security rules audit: `4/5` (released ruleset `6e351a06-95bb-4cb2-bfea-717e99034315` to `cloud.firestore/chess-coach-db`)
  - Checks: `npm test` (21/21 passed), `npm run build` (passed), `npx eslint firestore.rules` (passed), `node --check server.mjs` (passed)

- [x] **Milestone 3 — Full Game Review & Interactive Sandbox**
  - Added `gameReviews` collection to `firebase-blueprint.json`, `firestore.rules` (owner-only, `${uid}_` prefix binding, immutable `id`/`uid`/`source`/`createdAt`, strict 23-field validation), and `src/firebase/firestoreService.ts` (`loadUserGameReviews`, `saveGameReview`, `deleteGameReview`)
  - Server proxies `GET /api/chesscom/games` and `GET /api/lichess/games` in `server.mjs` (username regex validation, 60s in-memory cache, rate limiting, SSRF archive guard, NDJSON parsing, live-verified) + client wrapper `src/lib/gamesApi.ts`
  - Engine hardening: fixed `-0` checkmate sign formatting in `src/engine/accuracy.ts` & `src/components/EvalBar.tsx`, bounded `StockfishClient` position cache to 1000 entries
  - Full-game Stockfish WASM analyzer (`src/engine/gameAnalyzer.ts`): Chess.com/Lichess/bare PGN parser, classic opening book + user repertoire book map, `N + 1` sequential analyzer with `AbortSignal`, accuracy %, classification counts (`Book`, `Great !`, `Best`, `?!`, `?`, `??`), `buildAnkiLineFromGameMove`, and `SAMPLE_REVIEW_PGN`
  - `EvalGraph.tsx` interactive scrubbable evaluation chart + `GameReviewView.tsx` (Chess.com/Lichess/PGN import, saved reviews, *Retry My Mistakes*, *Exploring Variation* sandbox with live MultiPV 3, *Best Move*/*Opponent Threat* arrow toggles, line preview steppers, *Add Position to Anki*) + wired `#review` tab in `App.tsx`
  - Unit tests: `tests/gameAnalyzer.test.ts` + `-M0`/`+M0` checkmate regression test in `tests/accuracy.test.ts`
  - Live URL: https://chess-coach-1088228180107.europe-west2.run.app (revision `chess-coach-00003-gsl`)
  - Security rules audit: `4/5` (released ruleset `26dd8162-2760-4334-b64e-00a0c3350501` to `cloud.firestore/chess-coach-db`)
  - Checks: `npm test` (28/28 passed), `npm run build` (passed), `npx eslint firestore.rules` (passed), `node --check server.mjs` (passed)

- [ ] **Milestone 4 — Grounded AI Coach & Open-Source Polish**
  - Server endpoint `POST /api/coach/ask` strictly grounded in verified Stockfish evaluations & PVs (using user's BYOK Gemini key, never logged)
  - `CoachPanel.tsx` integrated into both `DrillView` and `GameReviewView` with quick prompts, casual follow-up Q&A, and clickable **▶ Play on Board** animated variations
  - `ARCHITECTURE.md` documenting the full open-source design + final mobile/desktop polish

## How to Continue in a New Chat
Open a fresh chat in this project and paste:
- **Start Milestone 2:** `Read GEMINI.md and ROADMAP.md, then implement and deploy Milestone 2 (Anki Opening Trainer & Repertoire Builder) only.`
- **Start Milestone 3:** `Read GEMINI.md and ROADMAP.md, then implement and deploy Milestone 3 (Full Game Review & Interactive Sandbox) only.`
- **Start Milestone 4:** `Read GEMINI.md and ROADMAP.md, then implement and deploy Milestone 4 (Grounded AI Coach & Polish) only.`
