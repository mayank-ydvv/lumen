import { describe, expect, it } from 'vitest';
import { contrast, legible, mix } from './color';

describe('colour maths', () => {
  it('mixes like the browser does', () => {
    expect(mix('#14161f', '#e8eaf2', 0)).toBe('#14161f');
    expect(mix('#14161f', '#e8eaf2', 1)).toBe('#e8eaf2');
    // color-mix(in oklab, black, white 50%) in Chrome.
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#636363');
  });

  it('knows WCAG contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('changes a colour only when it is hard to read', () => {
    expect(legible('#e8eaf2', ['#14161f'], 4.5)).toBe('#e8eaf2');
    const fixed = legible('#f0717d', ['#fbfaf7'], 4.5);
    expect(contrast(fixed, '#fbfaf7')).toBeGreaterThanOrEqual(4.5);
    expect(legible('#808080', ['#7a7a7a'], 21)).toBe('#000000');
  });
});
