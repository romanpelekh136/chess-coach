# Chess Coach

Open-source chess training platform built in clean, tested milestones: interactive analysis board powered by in-browser **Stockfish 18 WASM**, spaced-repetition opening trainer (coming in Stage 2), Chess.com/Lichess game review (Stage 3), and engine-grounded AI coaching with your own Gemini API key (Stage 4).

- **Live App:** https://chess-coach-1088228180107.europe-west2.run.app
- **Roadmap & Continuation Guide:** [ROADMAP.md](./ROADMAP.md)
- **Project Rules:** [GEMINI.md](./GEMINI.md)

## Milestone 1 Features (Live)
- Responsive chessboard with drag-and-drop, mobile tap-to-move, promotion picker, board flip, and 3 board themes
- Live vertical evaluation bar and **Stockfish 18 lite-single WASM** MultiPV 3 analysis running locally in a Web Worker
- Best-move and expected-reply SVG arrows, clickable engine lines, opening presets, FEN loader, move history, and keyboard navigation (`←` `→` `↑` `↓` `F`)
- Multi-user Google Sign-In (deferred until saving) + Settings modal for nickname, Elo, Chess.com/Lichess usernames, and personal BYOK Gemini API key (private per-user storage + model fetcher + live test button)

## Local Development
```bash
npm install
npm run build     # copies Stockfish 18 WASM, typechecks, and builds dist/
npm test          # runs Vitest unit tests
npm run lint:rules
npm start         # starts Express server on http://localhost:8080
```

## Security Notes
- Personal Gemini API keys are stored only in owner-scoped `/users_private/{userId}` documents (never listed or readable by other users) and forwarded via the `X-Gemini-Api-Key` header without server-side logging.
- Prototype Firestore security rules live in [firestore.rules](./firestore.rules) and should be reviewed before broad public production use.

## License
MIT
