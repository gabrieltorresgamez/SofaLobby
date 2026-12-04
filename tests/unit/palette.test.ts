import { describe, expect, it } from 'vitest';
import { BLOCKS, COLOURS, ITEMS, SKIN_TONES } from '../../shared/content.ts';
import { AUTUMN, BLOSSOM, CHECKS, clockPart, contrast, dayPart, GROUNDS, INK, MIN_CHECKS, night, NIGHT_SIDES, PARTS, seasonOf, shade, sideTint, sunOf, tint, tintOf, WEATHERS } from '../../shared/palette.ts';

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

  it('keeps every top face at 3:1 or more against the ink at every time of day and in every weather', () => {
    let low = Infinity;
    for (const part of PARTS) for (const w of WEATHERS) {
      const t = tintOf(part, w);
      for (const b of [...BLOCKS.map((x) => x.colour), '#4a9fd8', '#b9e58c', '#f4f6fb', ...AUTUMN, ...BLOSSOM]) {
        const top = contrast(tint(b, t), INK);
        low = Math.min(low, top);
        expect(top, `${b} at ${part} in ${w}`).toBeGreaterThanOrEqual(3);
        const sides = part === 'day' ? [0.85, 0.72] : NIGHT_SIDES;
        for (const f of sides) expect(contrast(shade(tint(b, t), f), INK), `${b} side at ${part} in ${w}`).toBeGreaterThanOrEqual(2.45); // lowest: roof coral's side on a rainy night, 2.48
      }
    }
    expect(low).toBeLessThan(3.5); // dusk under clouds is the darkest
  });

  it('keeps sunlit sides and what lies in a shadow readable, with no sun from dusk on or in grey weather', () => {
    for (const part of PARTS) for (const w of WEATHERS) {
      const sun = sunOf(part, w);
      if (!sun) continue;
      for (const b of [...BLOCKS.map((x) => x.colour), '#4a9fd8', '#b9e58c', '#f4f6fb', ...AUTUMN, ...BLOSSOM]) {
        const top = tint(b, tintOf(part, w));
        // lowest: the water in a golden-hour shadow, 2.56
        expect(contrast(tint(top, sun.shadow), INK), `${b} in a shadow at ${part}`).toBeGreaterThanOrEqual(part === 'golden' ? 2.45 : 3);
        for (const a of sun.sides ? [0, 0.5, 1] : []) expect(contrast(tint(top, sideTint(sun.sides!, a)), INK), `${b} side at ${part}`).toBeGreaterThanOrEqual(2.45);
      }
    }
    expect(PARTS.filter((p) => sunOf(p, 'clear'))).toEqual(['morning', 'day', 'golden']);
    expect(WEATHERS.filter((w) => sunOf('golden', w))).toEqual([null, 'clear']);
  });

  it('turns the day round by the clock: night 20:00 to 6:00, the golden hour before sunset at 19:15, dusk after it', () => {
    const at = (h: number, m = 0) => clockPart(new Date(2026, 11, 4, h, m));
    expect([at(5, 59), at(6), at(8, 59), at(9), at(17, 44), at(17, 45), at(19, 14), at(19, 15), at(19, 59), at(20), at(23), at(0, 30)])
      .toEqual(['night', 'morning', 'morning', 'day', 'day', 'golden', 'golden', 'dusk', 'dusk', 'night', 'night', 'night']);
    // by a city's sun: a dusk that runs on past midnight still counts, from the day before
    const H = 3_600_000, set = 24 * H - 10 * 60_000;
    expect(dayPart(set + 30 * 60_000, [[4 * H, set], [28 * H, set + 24 * H]])).toBe('dusk');
    expect(dayPart(12 * H, [])).toBe('night'); // no sun times: night
  });

  it('turns the seasons by the clock, from the first of March, June, September and December', () => {
    const at = (m: number) => seasonOf(new Date(2026, m, 1, 12));
    expect(Array.from({ length: 12 }, (_, m) => at(m))).toEqual(['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter']);
    expect(seasonOf(new Date(2026, 1, 28, 23, 59))).toBe('winter');
  });

  it('uses only listed colours for content', () => {
    const listed = new Set(CHECKS.map((c) => c[1]));
    for (const c of [...BLOCKS.map((b) => b.colour), ...ITEMS.map((i) => i.colour), ...COLOURS.map((c) => c.hex), ...SKIN_TONES, ...AUTUMN, ...BLOSSOM]) {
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
