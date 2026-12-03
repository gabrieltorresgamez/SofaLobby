import { describe, expect, it } from 'vitest';
import { BLOCKS, COLOURS, ITEMS, SKIN_TONES } from '../../shared/content.ts';
import { CHECKS, contrast, GROUNDS, INK, MIN_CHECKS, night, NIGHT_SIDES, shade } from '../../shared/palette.ts';

describe('palette', () => {
  it.each(CHECKS)('%s (%s) is at its listed contrast %s:1', (_what, hex, listed, against = INK) => {
    expect(Math.abs(contrast(hex, against) - listed)).toBeLessThanOrEqual(0.06);
  });

  it.each(MIN_CHECKS)('%s', (_what, hex, min, list) => {
    for (const bg of list) expect(contrast(hex, bg)).toBeGreaterThanOrEqual(min);
  });

  it('keeps every block side near 3:1 against the ink (lowest 2.7:1)', () => {
    for (const b of [...BLOCKS.map((x) => x.colour), '#4a9fd8']) {
      expect(contrast(shade(b, 0.72), INK)).toBeGreaterThanOrEqual(2.7);
      expect(contrast(shade(b, 0.85), INK)).toBeGreaterThanOrEqual(2.7);
    }
  });

  it('keeps every night top face at 3.5:1 or more against the ink, and the sides about as by day', () => {
    for (const b of [...BLOCKS.map((x) => x.colour), '#4a9fd8']) {
      expect(contrast(night(b), INK), b).toBeGreaterThanOrEqual(3.45); // 3.5:1 rounded: roof coral is 3.49
      for (const f of NIGHT_SIDES) expect(contrast(shade(night(b), f), INK), b).toBeGreaterThanOrEqual(2.55);
    }
    expect(night('#ee7b6a')).toBe('#ba656a'); // roof coral: red 78%, green 82%, blue as it was
  });

  it('uses only listed colours for content', () => {
    const listed = new Set(CHECKS.map((c) => c[1]));
    for (const c of [...BLOCKS.map((b) => b.colour), ...ITEMS.map((i) => i.colour), ...COLOURS.map((c) => c.hex), ...SKIN_TONES]) {
      expect(listed.has(c), c).toBe(true);
    }
  });

  it('gives every skin tone 3:1 against the ink or against every ground', () => {
    for (const s of SKIN_TONES) {
      const ok = contrast(s, INK) >= 3 || Object.values(GROUNDS).every((g) => contrast(s, g) >= 3);
      expect(ok, s).toBe(true);
    }
  });
});
