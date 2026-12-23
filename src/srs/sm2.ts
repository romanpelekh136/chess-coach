import type { CardStatus, ReviewRating, Sm2State } from '../types';

export const MIN_EASE = 1.3;
export const MAX_EASE = 4.0;
export const MAX_INTERVAL_DAYS = 3650;

export function todayIsoDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Pure calendar date addition in UTC so DST transitions never cause
 * off-by-one scheduling errors.
 */
export function addDaysIso(isoDate: string, days: number): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return addDaysIso(todayIsoDate(), days);
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const utc = new Date(Date.UTC(year, month - 1, day + Math.round(days)));
  const outYear = utc.getUTCFullYear();
  const outMonth = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const outDay = String(utc.getUTCDate()).padStart(2, '0');
  return `${outYear}-${outMonth}-${outDay}`;
}

export function clampEase(ease: number): number {
  const rounded = Math.round(ease * 100) / 100;
  return Math.max(MIN_EASE, Math.min(MAX_EASE, rounded));
}

export function clampInterval(days: number): number {
  return Math.max(0, Math.min(MAX_INTERVAL_DAYS, Math.round(days)));
}

export function createInitialSm2State(today?: string): Sm2State {
  return {
    reps: 0,
    intervalDays: 0,
    ease: 2.5,
    lapses: 0,
    dueDate: today ?? todayIsoDate(),
    lastReviewedAt: '',
    status: 'new',
    lastMistake: '',
  };
}

export function sm2Update(
  state: Sm2State,
  rating: ReviewRating,
  options?: { mistakeNote?: string; now?: Date; today?: string }
): Sm2State {
  const now = options?.now ?? new Date();
  const today = options?.today ?? todayIsoDate(now);

  let reps = Math.max(0, Math.round(state.reps));
  let intervalDays = clampInterval(state.intervalDays);
  let ease = clampEase(state.ease);
  let lapses = Math.max(0, Math.round(state.lapses));
  let status: CardStatus = state.status;
  let dueDate = today;

  if (rating === 'again') {
    reps = 0;
    lapses += 1;
    intervalDays = 1;
    ease = clampEase(ease - 0.2);
    dueDate = addDaysIso(today, 1);
    status = 'relearning';
  } else if (rating === 'hard') {
    intervalDays = reps === 0 ? 1 : clampInterval(Math.max(1, Math.round(intervalDays * 1.2)));
    reps += 1;
    ease = clampEase(ease - 0.15);
    dueDate = addDaysIso(today, intervalDays);
    status = intervalDays < 7 ? 'learning' : 'review';
  } else if (rating === 'good') {
    if (reps === 0) {
      intervalDays = 1;
    } else if (reps === 1) {
      intervalDays = 3;
    } else {
      intervalDays = clampInterval(Math.max(intervalDays + 1, Math.round(intervalDays * ease)));
    }
    reps += 1;
    ease = clampEase(ease);
    dueDate = addDaysIso(today, intervalDays);
    status = intervalDays < 7 ? 'learning' : 'review';
  } else if (rating === 'easy') {
    if (reps === 0) {
      intervalDays = 4;
    } else if (reps === 1) {
      intervalDays = 7;
    } else {
      intervalDays = clampInterval(Math.max(intervalDays + 2, Math.round(intervalDays * ease * 1.3)));
    }
    reps += 1;
    ease = clampEase(ease + 0.15);
    dueDate = addDaysIso(today, intervalDays);
    status = 'review';
  }

  const trimmedNote = options?.mistakeNote?.trim();
  let lastMistake = state.lastMistake;
  if (trimmedNote) {
    lastMistake = trimmedNote.slice(0, 300);
  } else if (rating === 'good' || rating === 'easy') {
    lastMistake = '';
  }

  return {
    reps,
    intervalDays,
    ease,
    lapses,
    dueDate,
    lastReviewedAt: now.toISOString(),
    status,
    lastMistake,
  };
}

export function previewIntervals(state: Sm2State, today?: string): Record<ReviewRating, number> {
  return {
    again: sm2Update(state, 'again', { today }).intervalDays,
    hard: sm2Update(state, 'hard', { today }).intervalDays,
    good: sm2Update(state, 'good', { today }).intervalDays,
    easy: sm2Update(state, 'easy', { today }).intervalDays,
  };
}

export function formatIntervalDays(days: number): string {
  if (days <= 0) return 'now';
  if (days === 1) return '1d';
  if (days < 30) return `${days}d`;
  if (days < 365) {
    const months = Math.round((days / 30) * 10) / 10;
    return `${months}mo`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  return `${years}y`;
}

export function isCardDue(
  state: Sm2State,
  today?: string,
  includeRelearning = true
): boolean {
  const t = today ?? todayIsoDate();
  return state.dueDate <= t || (includeRelearning && state.status === 'relearning');
}

const STATUS_PRIORITY: Record<CardStatus, number> = {
  relearning: 0,
  learning: 1,
  review: 2,
  new: 3,
};

export function sortDueCards<T extends { sm2: Sm2State; id: string }>(
  items: T[],
  options?: { today?: string; includeRelearning?: boolean; includeAll?: boolean }
): T[] {
  const today = options?.today ?? todayIsoDate();
  const includeRelearning = options?.includeRelearning ?? true;
  const includeAll = options?.includeAll ?? false;

  const filtered = includeAll
    ? [...items]
    : items.filter((item) => isCardDue(item.sm2, today, includeRelearning));

  filtered.sort((a, b) => {
    const prioDiff = (STATUS_PRIORITY[a.sm2.status] ?? 4) - (STATUS_PRIORITY[b.sm2.status] ?? 4);
    if (prioDiff !== 0) return prioDiff;
    if (a.sm2.dueDate !== b.sm2.dueDate) {
      return a.sm2.dueDate < b.sm2.dueDate ? -1 : 1;
    }
    const lapseDiff = b.sm2.lapses - a.sm2.lapses;
    if (lapseDiff !== 0) return lapseDiff;
    return a.id.localeCompare(b.id);
  });

  return filtered;
}

export interface DeckStats {
  total: number;
  due: number;
  relearning: number;
  learning: number;
  review: number;
  newCount: number;
  mastered: number;
}

export function computeDeckStats(cards: Sm2State[], today?: string): DeckStats {
  const t = today ?? todayIsoDate();
  const stats: DeckStats = {
    total: cards.length,
    due: 0,
    relearning: 0,
    learning: 0,
    review: 0,
    newCount: 0,
    mastered: 0,
  };

  for (const card of cards) {
    if (isCardDue(card, t, true)) {
      stats.due += 1;
    }
    if (card.status === 'relearning') {
      stats.relearning += 1;
    } else if (card.status === 'learning') {
      stats.learning += 1;
    } else if (card.status === 'review') {
      stats.review += 1;
      stats.mastered += 1;
    } else {
      stats.newCount += 1;
    }
  }

  return stats;
}
