import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  cpToWinPercent,
  formatEval,
  moveAccuracyPercent,
  verdictFromCpLoss,
} from '../src/engine/accuracy';

describe('accuracy and move classification', () => {
  it('converts centipawns to win percentage symmetrically', () => {
    expect(cpToWinPercent(0)).toBeCloseTo(50, 3);
    expect(cpToWinPercent(400)).toBeGreaterThan(80);
    expect(cpToWinPercent(-400)).toBeLessThan(20);
    expect(cpToWinPercent(400) + cpToWinPercent(-400)).toBeCloseTo(100, 3);
  });

  it('formats centipawn and mate evaluations cleanly', () => {
    expect(formatEval(0, null)).toBe('+0.0');
    expect(formatEval(150, null)).toBe('+1.5');
    expect(formatEval(-230, null)).toBe('-2.3');
    expect(formatEval(9900, 3)).toBe('+M3');
    expect(formatEval(-9900, -2)).toBe('-M2');
    expect(formatEval(-10000, -0)).toBe('-M0');
    expect(formatEval(10000, 0)).toBe('+M0');
  });

  it('classifies book, best, great, inaccuracy, mistake, and blunder moves', () => {
    expect(
      classifyMove({
        beforeWhiteCp: 30,
        afterWhiteCp: 20,
        playedUci: 'd2d4',
        bestUci: 'e2e4',
        isBook: true,
        moverColor: 'w',
      }).classification
    ).toBe('book');

    expect(
      classifyMove({
        beforeWhiteCp: 100,
        afterWhiteCp: 100,
        playedUci: 'd1h5',
        bestUci: 'd1h5',
        secondBestWhiteCp: -80,
        moverColor: 'w',
      }).classification
    ).toBe('great');

    expect(
      classifyMove({
        beforeWhiteCp: 50,
        afterWhiteCp: 48,
        playedUci: 'g1f3',
        bestUci: 'g1f3',
        moverColor: 'w',
      }).classification
    ).toBe('best');

    expect(
      classifyMove({
        beforeWhiteCp: 40,
        afterWhiteCp: -30,
        playedUci: 'c2c3',
        bestUci: 'b2b3',
        moverColor: 'w',
      }).classification
    ).toBe('inaccuracy');

    expect(
      classifyMove({
        beforeWhiteCp: 50,
        afterWhiteCp: -100,
        playedUci: 'f3d4',
        bestUci: 'e3d4',
        moverColor: 'w',
      }).classification
    ).toBe('mistake');

    expect(
      classifyMove({
        beforeWhiteCp: 100,
        afterWhiteCp: -400,
        playedUci: 'd1h5',
        bestUci: 'e2e4',
        moverColor: 'w',
      }).classification
    ).toBe('blunder');
  });

  it('classifies Black moves from Black perspective correctly', () => {
    const res = classifyMove({
      beforeWhiteCp: -120,
      afterWhiteCp: 220,
      playedUci: 'c6d4',
      bestUci: 'b6b2',
      moverColor: 'b',
    });
    expect(res.cpLoss).toBe(340);
    expect(res.classification).toBe('blunder');
  });

  it('maps cpLoss to coach verdicts and move accuracy', () => {
    expect(verdictFromCpLoss(0)).toBe('Best');
    expect(verdictFromCpLoss(25)).toBe('Playable Alternative');
    expect(verdictFromCpLoss(70)).toBe('Inaccuracy');
    expect(verdictFromCpLoss(150)).toBe('Mistake');
    expect(verdictFromCpLoss(300)).toBe('Blunder');
    expect(moveAccuracyPercent(0)).toBeCloseTo(100, 0);
    expect(moveAccuracyPercent(20)).toBeLessThan(moveAccuracyPercent(2));
  });
});
