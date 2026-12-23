import { describe, expect, it } from 'vitest';
import {
  buildPlaybackSteps,
  formatMoveLabel,
  normalizeFen,
  START_FEN,
  stripNag,
  uciToSanList,
} from '../src/engine/fen';

describe('fen helpers', () => {
  it('normalizes FEN to first 4 fields for transposition matching', () => {
    const a = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 1';
    const b = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3 4 9';
    expect(normalizeFen(a)).toBe(normalizeFen(b));
    expect(normalizeFen(a).split(' ')).toHaveLength(4);
  });

  it('formats White and Black move labels accurately', () => {
    expect(formatMoveLabel(START_FEN, 'd4')).toBe('1. d4');
    const afterD4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
    expect(formatMoveLabel(afterD4, 'd5')).toBe('1... d5');
  });

  it('converts UCI sequence to SAN including castling and captures', () => {
    const moves = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'e1g1'];
    expect(uciToSanList(START_FEN, moves)).toEqual([
      'e4',
      'e5',
      'Nf3',
      'Nc6',
      'Bc4',
      'Bc5',
      'O-O',
    ]);
  });

  it('builds playback steps ignoring NAGs and stopping on illegal moves', () => {
    const steps = buildPlaybackSteps(START_FEN, ['1. d4!', 'd5', '2. Nf3?', 'illegal']);
    expect(steps).toHaveLength(3);
    expect(steps[0].label).toBe('1. d4');
    expect(steps[1].label).toBe('1... d5');
    expect(steps[2].san).toBe('Nf3');
    expect(stripNag('Qh5?!')).toBe('Qh5');
  });
});
