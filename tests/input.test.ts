import { describe, expect, it } from 'vitest';
import { inStickArea } from '../src/player/input.ts';

describe('touch areas', () => {
  it('gives the lower left to the stick, on upright and on turned phones', () => {
    expect(inStickArea(80, 580, 390, 664)).toBe(true);
    expect(inStickArea(80, 270, 750, 342)).toBe(true);
  });
  it('leaves the rest for looking around', () => {
    expect(inStickArea(300, 580, 390, 664)).toBe(false);
    expect(inStickArea(80, 200, 390, 664)).toBe(false);
    expect(inStickArea(600, 270, 750, 342)).toBe(false);
  });
});
