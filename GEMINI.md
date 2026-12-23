# Chess Coach — Project & Continuation Rules

This file is automatically read in every new chat opened in this repository.
Always read **`ROADMAP.md`** first to see which milestone is complete and which milestone to work on next.

## Stack & Deployment (Google Cloud Starter Tier)
- **Public GitHub repo:** `https://github.com/romanpelekh136/chess-coach`
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS v4 + `chess.js`
- **Chess engine:** In-browser **Stockfish 18 lite-single WASM** (`scripts/copy-stockfish.mjs` -> `public/stockfish/` -> `dist/stockfish/`). No `SharedArrayBuffer` / COOP-COEP headers (COOP/COEP breaks Google Sign-In popup!).
- **Backend:** Express 5 (`server.mjs`, `node server.mjs`, `express` is the only runtime dependency so Cloud Run uploads stay lean).
- **Auth & DB:** Firebase Auth (**Google Sign-In** popup only, deferred sign-in on save) + named Firestore Enterprise DB `chess-coach-db` in project `beaming-flow-ptpdm` (`europe-west2`, `--free-tier-limited`).
- **BYOK AI Coach:** Users enter their own Gemini API key in Settings (stored owner-only in `users_private/{uid}`, passed via `X-Gemini-Api-Key` header, never logged).

## Non-Negotiable Constraints
1. **Work ONE milestone at a time.** Do NOT build future milestones unless requested.
2. **NO `Dockerfile` and NO `project.toml`** (Starter Tier deploys via `--no-build --base-image=nodejs22 --run-upload --max=1 --no-cpu-boost`).
3. **NEVER run `gcloud services enable`** on Starter Tier.
4. **NO tech-stack callouts in user-facing UI copy** (avoid mentioning Firestore, Cloud Run, Firebase in headings/badges/footers; "Sign in with Google" and functional chess/key labels are fine).
5. **Security rules gate:** Anytime `firestore.rules` changes:
   - Run `npx eslint firestore.rules` (exit 0).
   - Audit with a read-only subagent using `firebase_score_rules/SKILL.md` until score >= 4/5.
   - Release with `gcloud alpha firebase security-rules release "cloud.firestore/chess-coach-db" --source=firestore.rules --project="beaming-flow-ptpdm" --quiet`.
6. **Verify before pushing/deploying:**
   - `npm test` (Vitest)
   - `npm run build` (`copy-stockfish.mjs && tsc --noEmit && vite build`)
   - `node --check server.mjs`
   - `npm prune --omit=dev` right before `gcloud alpha run deploy`
7. **Always update `ROADMAP.md` and push to `origin main`** at the end of every milestone so the next fresh chat starts cleanly.
