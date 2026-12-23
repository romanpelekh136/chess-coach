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

- [ ] **Milestone 2 — Anki Opening Trainer & Repertoire Builder**
  - Add `repertoires`, `reviewCards`, `mistakeLogs` to `firebase-blueprint.json`, `firestore.rules` (re-audit >= 4/5 & release), and `firestoreService.ts`
  - Pure TypeScript SM-2 scheduler (`src/srs/sm2.ts`) + unit tests
  - Transposition-aware starter packs (`src/data/starterRepertoires.ts`): Colle-Zukertort & French Defense (verified lines from `romanpelekh136/chess-trainer/repertoire/`), plus London System & Caro-Kann
  - `DrillView.tsx`: move-level SRS queue (`relearning` first), instant Stockfish wrong-move comparison, refutation arrows, **+ Accept as Alternative** (`Δcp <= 35`)
  - `RepertoireView.tsx`: edit notes/lines, PGN importer, starter gallery, recurring mistakes summary

- [ ] **Milestone 3 — Full Game Review & Interactive Sandbox**
  - Add `gameReviews` collection to blueprint, rules (re-audit >= 4/5 & release), and `firestoreService.ts`
  - Server proxies `GET /api/chesscom/games` and `GET /api/lichess/games`
  - Full-game Stockfish WASM analyzer (`src/engine/gameAnalyzer.ts`) + Accuracy % + move classification badges (`Book`, `Great !`, `Best`, `?!`, `?`, `??`)
  - `GameReviewView.tsx` + clickable `EvalGraph.tsx` + arrow toggles (`Best Move`, `Opponent Threat`) + *Retry My Mistakes* + free *Exploring Variation* sandbox + *Add Position to Anki*

- [ ] **Milestone 4 — Grounded AI Coach & Open-Source Polish**
  - Server endpoint `POST /api/coach/ask` strictly grounded in verified Stockfish evaluations & PVs (using user's BYOK Gemini key, never logged)
  - `CoachPanel.tsx` integrated into both `DrillView` and `GameReviewView` with quick prompts, casual follow-up Q&A, and clickable **▶ Play on Board** animated variations
  - `ARCHITECTURE.md` documenting the full open-source design + final mobile/desktop polish

## How to Continue in a New Chat
Open a fresh chat in this project and paste:
- **Start Milestone 2:** `Read GEMINI.md and ROADMAP.md, then implement and deploy Milestone 2 (Anki Opening Trainer & Repertoire Builder) only.`
- **Start Milestone 3:** `Read GEMINI.md and ROADMAP.md, then implement and deploy Milestone 3 (Full Game Review & Interactive Sandbox) only.`
- **Start Milestone 4:** `Read GEMINI.md and ROADMAP.md, then implement and deploy Milestone 4 (Grounded AI Coach & Polish) only.`
