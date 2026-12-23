import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  clampEase,
  clampInterval,
  computeDeckStats,
  createInitialSm2State,
  MAX_EASE,
  MAX_INTERVAL_DAYS,
  MIN_EASE,
  previewIntervals,
  sm2Update,
  sortDueCards,
} from '../src/srs/sm2';

describe('SM-2 spaced-repetition scheduler', () => {
  it('creates clean initial state due today', () => {
    const s = createInitialSm2State('2026-12-23');
    expect(s.reps).toBe(0);
    expect(s.intervalDays).toBe(0);
    expect(s.ease).toBe(2.5);
    expect(s.lapses).toBe(0);
    expect(s.dueDate).toBe('2026-12-23');
    expect(s.status).toBe('new');
    expect(s.lastMistake).toBe('');
  });

  it('handles UTC calendar rollover cleanly across month and year boundaries', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29'); // leap year
    expect(addDaysIso('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDaysIso('2026-12-23', 10)).toBe('2027-01-02');
  });

  it('handles again rating by resetting reps, incrementing lapses, and marking relearning', () => {
    const initial = {
      ...createInitialSm2State('2026-12-23'),
      reps: 3,
      intervalDays: 12,
      ease: 2.5,
      status: 'review' as const,
    };
    const next = sm2Update(initial, 'again', {
      today: '2026-12-23',
      mistakeNote: 'Played c3 instead of b3',
    });
    expect(next.reps).toBe(0);
    expect(next.lapses).toBe(1);
    expect(next.intervalDays).toBe(1);
    expect(next.ease).toBe(2.3);
    expect(next.dueDate).toBe('2026-12-24');
    expect(next.status).toBe('relearning');
    expect(next.lastMistake).toBe('Played c3 instead of b3');
  });

  it('progresses good, hard, and easy intervals and clears lastMistake on good/easy', () => {
    const base = createInitialSm2State('2026-12-23');

    const good1 = sm2Update(base, 'good', { today: '2026-12-23' });
    expect(good1.reps).toBe(1);
    expect(good1.intervalDays).toBe(1);
    expect(good1.status).toBe('learning');

    const good2 = sm2Update(good1, 'good', { today: '2026-12-24' });
    expect(good2.reps).toBe(2);
    expect(good2.intervalDays).toBe(3);
    expect(good2.status).toBe('learning');

    const good3 = sm2Update(good2, 'good', { today: '2026-12-27' });
    expect(good3.reps).toBe(3);
    expect(good3.intervalDays).toBe(8);
    expect(good3.status).toBe('review');

    const hard1 = sm2Update(good3, 'hard', { today: '2027-01-04', mistakeNote: 'Slow recall' });
    expect(hard1.reps).toBe(4);
    expect(hard1.ease).toBe(2.35);
    expect(hard1.intervalDays).toBe(10);
    expect(hard1.lastMistake).toBe('Slow recall');

    const easy1 = sm2Update(hard1, 'easy', { today: '2027-01-14' });
    expect(easy1.reps).toBe(5);
    expect(easy1.ease).toBe(2.5);
    expect(easy1.intervalDays).toBeGreaterThan(hard1.intervalDays);
    expect(easy1.status).toBe('review');
    expect(easy1.lastMistake).toBe('');
  });

  it('clamps ease and interval bounds strictly', () => {
    expect(clampEase(0.5)).toBe(MIN_EASE);
    expect(clampEase(9.9)).toBe(MAX_EASE);
    expect(clampInterval(-5)).toBe(0);
    expect(clampInterval(99999)).toBe(MAX_INTERVAL_DAYS);

    let s = createInitialSm2State('2026-12-23');
    for (let i = 0; i < 15; i++) {
      s = sm2Update(s, 'again', { today: '2026-12-23' });
    }
    expect(s.ease).toBe(MIN_EASE);

    s = createInitialSm2State('2026-12-23');
    for (let i = 0; i < 20; i++) {
      s = sm2Update(s, 'easy', { today: '2026-12-23' });
    }
    expect(s.ease).toBe(MAX_EASE);
    expect(s.intervalDays).toBe(MAX_INTERVAL_DAYS);
  });

  it('previews intervals for all four ratings accurately', () => {
    const preview = previewIntervals(createInitialSm2State('2026-12-23'), '2026-12-23');
    expect(preview).toEqual({
      again: 1,
      hard: 1,
      good: 1,
      easy: 4,
    });
  });

  it('sorts relearning first, then learning, review, and new, and computes deck stats', () => {
    const today = '2026-12-23';
    const items = [
      { id: 'new_b', sm2: { ...createInitialSm2State(today), status: 'new' as const } },
      { id: 'rev_due', sm2: { ...createInitialSm2State('2026-12-20'), status: 'review' as const, intervalDays: 10, reps: 3 } },
      { id: 'rev_future', sm2: { ...createInitialSm2State('2027-01-10'), status: 'review' as const, intervalDays: 14, reps: 4 } },
      { id: 'relearn_1', sm2: { ...createInitialSm2State('2026-12-24'), status: 'relearning' as const, lapses: 1 } },
      { id: 'relearn_3', sm2: { ...createInitialSm2State('2026-12-24'), status: 'relearning' as const, lapses: 3 } },
      { id: 'learn_due', sm2: { ...createInitialSm2State('2026-12-22'), status: 'learning' as const, reps: 1, intervalDays: 1 } },
    ];

    const due = sortDueCards(items, { today, includeRelearning: true });
    expect(due.map((i) => i.id)).toEqual(['relearn_3', 'relearn_1', 'learn_due', 'rev_due', 'new_b']);

    const stats = computeDeckStats(items.map((i) => i.sm2), today);
    expect(stats).toEqual({
      total: 6,
      due: 5,
      relearning: 2,
      learning: 1,
      review: 2,
      newCount: 1,
      mastered: 2,
    });
  });
});
