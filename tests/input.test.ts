import { describe, expect, it } from 'vitest';
import { stickAt } from '../src/player/input.ts';

describe('touch areas', () => {
  it('gives the lower corners to the sticks, on upright and on turned phones', () => {
    for (const [w, h] of [[390, 664], [320, 568], [750, 342]]) {
      expect(stickAt(80, h - 80, w, h)).toBe('move');
      expect(stickAt(w - 80, h - 80, w, h)).toBe('look');
    }
  });
  it('leaves the rest for dragging the view', () => {
    expect(stickAt(195, 580, 390, 664)).toBe(null);
    expect(stickAt(80, 200, 390, 664)).toBe(null);
    expect(stickAt(700, 80, 750, 342)).toBe(null);
  });
});
