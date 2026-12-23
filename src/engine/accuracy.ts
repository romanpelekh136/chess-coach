import type { MoveClassification } from '../types';

/**
 * Converts centipawns (from White's perspective) into expected winning chances [0..100]
 * using the standard logistic curve popularized by Lichess.
 */
export function cpToWinPercent(cp: number): number {
  const clamped = Math.max(-10000, Math.min(10000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function formatEval(evalCp: number, mateIn: number | null): string {
  if (mateIn !== null) {
    const whiteWins = mateIn > 0 || (mateIn === 0 && evalCp >= 0);
    return whiteWins ? `+M${Math.abs(mateIn)}` : `-M${Math.abs(mateIn)}`;
  }
  const pawns = evalCp / 100;
  const sign = pawns >= 0 ? '+' : '';
  return `${sign}${pawns.toFixed(1)}`;
}

export interface ClassifyInput {
  beforeWhiteCp: number;
  afterWhiteCp: number;
  playedUci: string;
  bestUci: string;
  secondBestWhiteCp?: number;
  isBook?: boolean;
  moverColor: 'w' | 'b';
}

export interface ClassifyResult {
  classification: MoveClassification;
  cpLoss: number;
  winDiff: number;
}

export function classifyMove(input: ClassifyInput): ClassifyResult {
  const { beforeWhiteCp, afterWhiteCp, playedUci, bestUci, secondBestWhiteCp, isBook, moverColor } =
    input;
  const sign = moverColor === 'w' ? 1 : -1;

  const beforeStmCp = beforeWhiteCp * sign;
  const afterStmCp = afterWhiteCp * sign;
  const cpLoss = Math.max(0, Math.round(beforeStmCp - afterStmCp));

  const winBefore = cpToWinPercent(beforeStmCp);
  const winAfter = cpToWinPercent(afterStmCp);
  const winDiff = Math.max(0, Number((winBefore - winAfter).toFixed(2)));

  if (isBook) {
    return { classification: 'book', cpLoss, winDiff };
  }

  if (playedUci === bestUci || winDiff <= 0.5) {
    if (secondBestWhiteCp !== undefined) {
      const gap = (beforeWhiteCp - secondBestWhiteCp) * sign;
      if (gap >= 140 && beforeStmCp >= -50) {
        return { classification: 'great', cpLoss: 0, winDiff: 0 };
      }
    }
    return { classification: 'best', cpLoss, winDiff };
  }

  if (winDiff <= 2.5 || cpLoss <= 25) {
    return { classification: 'excellent', cpLoss, winDiff };
  }
  if (winDiff <= 6.0 || cpLoss <= 55) {
    return { classification: 'good', cpLoss, winDiff };
  }
  if (winDiff <= 12.0 || cpLoss <= 115) {
    return { classification: 'inaccuracy', cpLoss, winDiff };
  }
  if (winDiff <= 22.0 || cpLoss <= 230) {
    return { classification: 'mistake', cpLoss, winDiff };
  }
  return { classification: 'blunder', cpLoss, winDiff };
}

export function verdictFromCpLoss(
  cpLoss: number
): 'Best' | 'Playable Alternative' | 'Inaccuracy' | 'Mistake' | 'Blunder' {
  if (cpLoss <= 10) return 'Best';
  if (cpLoss <= 35) return 'Playable Alternative';
  if (cpLoss <= 95) return 'Inaccuracy';
  if (cpLoss <= 210) return 'Mistake';
  return 'Blunder';
}

export function moveAccuracyPercent(winDiff: number): number {
  const raw = 103.1668 * Math.exp(-0.04354 * Math.max(0, winDiff)) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export const CLASSIFICATION_META: Record<
  MoveClassification,
  { label: string; symbol: string; color: string; bg: string }
> = {
  book: { label: 'Book', symbol: 'B', color: '#d6a46c', bg: '#7c5328' },
  great: { label: 'Great', symbol: '!', color: '#7cc4fa', bg: '#1d4ed8' },
  best: { label: 'Best', symbol: '★', color: '#a3e635', bg: '#4d7c0f' },
  excellent: { label: 'Excellent', symbol: '✓', color: '#86efac', bg: '#15803d' },
  good: { label: 'Good', symbol: '·', color: '#cbd5e1', bg: '#475569' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#fde047', bg: '#a16207' },
  mistake: { label: 'Mistake', symbol: '?', color: '#fdba74', bg: '#c2410c' },
  blunder: { label: 'Blunder', symbol: '??', color: '#fca5a5', bg: '#b91c1c' },
};
