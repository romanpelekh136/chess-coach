export type Side = 'white' | 'black';

export type BoardTheme = 'green' | 'slate' | 'wood';

export type ArrowColor = 'green' | 'orange' | 'red' | 'blue';

export interface BoardArrow {
  from: string;
  to: string;
  color: ArrowColor;
}

export interface SquareHighlight {
  sq: string;
  color: ArrowColor;
}

export type MoveClassification =
  | 'book'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface EngineLine {
  rank: number;
  depth: number;
  evalCp: number;
  mateIn: number | null;
  evalStr: string;
  bestUci: string;
  bestSan: string;
  pvUci: string[];
  pvSan: string[];
}

export interface PositionEval {
  fen: string;
  depth: number;
  evalCp: number;
  mateIn: number | null;
  evalStr: string;
  lines: EngineLine[];
}

export interface MoveComparison {
  fenBefore: string;
  fenAfter: string;
  playedUci: string;
  playedSan: string;
  bestUci: string;
  bestSan: string;
  bestEvalStr: string;
  playedEvalStr: string;
  evalBeforeCp: number;
  evalAfterCp: number;
  cpLoss: number;
  winDiff: number;
  classification: MoveClassification;
  verdict: 'Blunder' | 'Mistake' | 'Inaccuracy' | 'Playable Alternative' | 'Best';
  bestLineSan: string[];
  bestLineUci: string[];
  oppThreatUci: string | null;
  oppThreatSan: string | null;
  refutationLineSan: string[];
  refutationLineUci: string[];
  topLines: EngineLine[];
}

export interface UserProfile {
  uid: string;
  nickname: string;
  targetElo: number;
  chessComUsername: string;
  lichessUsername: string;
  preferredModel: string;
  boardTheme: BoardTheme;
  hasGeminiKey: boolean;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_GEMINI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Recommended)' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fastest)' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
];

export type AppTab = 'drill' | 'repertoire' | 'review' | 'analysis';

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export type CardStatus = 'new' | 'learning' | 'relearning' | 'review';

export interface Sm2State {
  reps: number;
  intervalDays: number;
  ease: number;
  lapses: number;
  dueDate: string;
  lastReviewedAt: string;
  status: CardStatus;
  lastMistake: string;
}

export interface CuratedMistake {
  uci: string;
  san: string;
  whyWrong: string;
  punishUci: string;
  punishSan: string;
  isInaccuracyOnly: boolean;
}

export interface RepertoireStep {
  actor: 'player' | 'opponent';
  uci: string;
  san: string;
  hint?: string;
  why?: string;
  arrows?: BoardArrow[];
  highlights?: SquareHighlight[];
  commonMistakes?: CuratedMistake[];
}

export interface RepertoireLine {
  id: string;
  title: string;
  goal: string;
  takeaway: string;
  tags: string[];
  setupMoves: string[];
  steps: RepertoireStep[];
}

export interface AcceptedAlternative {
  uci: string;
  san: string;
  note: string;
  cpLoss: number;
  addedAt: string;
}

export interface Repertoire {
  id: string;
  uid: string;
  name: string;
  side: Side;
  description: string;
  sourceKey: string;
  lines: RepertoireLine[];
  alternatives: Record<string, AcceptedAlternative[]>;
  createdAt: string;
  updatedAt: string;
}

export interface ExpectedRepertoireMove {
  uci: string;
  san: string;
  why: string;
  hint: string;
  arrows: BoardArrow[];
  highlights: SquareHighlight[];
  isAlternative: boolean;
  lineTitle: string;
}

export interface CompiledPosition {
  cardKey: string;
  fenKey: string;
  fen: string;
  side: Side;
  setupUci: string[];
  setupSan: string[];
  lastMove: { from: string; to: string; san: string; uci: string } | null;
  prevFen: string | null;
  expectedMoves: ExpectedRepertoireMove[];
  commonMistakes: CuratedMistake[];
  lineIds: string[];
  lineTitles: string[];
  goal: string;
  takeaway: string;
  nextOpponentMove: { uci: string; san: string; why: string } | null;
}

export interface ReviewCard {
  id: string;
  uid: string;
  repertoireId: string;
  fenKey: string;
  fen: string;
  side: Side;
  status: CardStatus;
  reps: number;
  intervalDays: number;
  ease: number;
  lapses: number;
  dueDate: string;
  lastReviewedAt: string;
  lastMistake: string;
  createdAt: string;
  updatedAt: string;
}

export interface MistakeLog {
  id: string;
  uid: string;
  repertoireId: string;
  repertoireName: string;
  lineTitle: string;
  cardId: string;
  fenKey: string;
  fen: string;
  side: Side;
  playedSan: string;
  playedUci: string;
  expectedSan: string;
  expectedUci: string;
  cpLoss: number;
  verdict: MoveComparison['verdict'];
  refutationSan: string;
  note: string;
  createdAt: string;
}

export type GameSource = 'chesscom' | 'lichess' | 'pgn';

export interface ImportedGameSummary {
  id: string;
  source: 'chesscom' | 'lichess';
  url: string;
  white: string;
  whiteRating: number | null;
  black: string;
  blackRating: number | null;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  userSide: Side | null;
  timeControl: string;
  timeClass: string;
  opening: string;
  playedAt: string;
  pgn: string;
}

export interface AnalyzedMove {
  ply: number;
  moveNumber: number;
  mover: 'w' | 'b';
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  evalBeforeCp: number;
  evalAfterCp: number;
  mateBefore: number | null;
  mateAfter: number | null;
  evalStr: string;
  bestUci: string;
  bestSan: string;
  bestEvalStr: string;
  bestLineSan: string[];
  bestLineUci: string[];
  oppThreatUci: string | null;
  oppThreatSan: string | null;
  refutationLineSan: string[];
  refutationLineUci: string[];
  cpLoss: number;
  winDiff: number;
  accuracy: number;
  classification: MoveClassification;
}

export interface ClassificationCounts {
  book: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface GameReview {
  id: string;
  uid: string;
  source: GameSource;
  sourceUrl: string;
  title: string;
  white: string;
  black: string;
  whiteRating: number;
  blackRating: number;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  userSide: Side;
  opening: string;
  timeControl: string;
  playedAt: string;
  startFen: string;
  pgn: string;
  depth: number;
  moveCount: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteCounts: ClassificationCounts;
  blackCounts: ClassificationCounts;
  moves: AnalyzedMove[];
  createdAt: string;
  updatedAt: string;
}
