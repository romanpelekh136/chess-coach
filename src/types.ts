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
