import { describe, expect, it } from 'vitest';
import { LIMITS, REQUESTS, requestOpen, SIZES, type Size } from '../../shared/content.ts';
import { at, boardAt, findPath, generate, height, isWater, siteDeny, type Island } from '../../shared/island.ts';

// Checks every new island must pass, on a few seeds of each size: the generator is random, so it is held to rules, not looks.
const SEEDS = [1, 2, 3, 4];
const sizes = Object.keys(SIZES) as Size[];
const make = (seed: number, size: Size) => generate(seed, size, 'Test', '0123456789abcdef0123456789abcdef');
const tilesOf = (is: Island) => is.tiles.map((t, i) => ({ t, x: i % is.w, y: (i / is.w) | 0 }));

describe.each(sizes)('a new %s island', (size) => {
  const islands = SEEDS.map((seed) => make(seed, size));

  it('is the same for the same seed', () => {
    expect(make(SEEDS[0], size)).toEqual(islands[0]);
  });

  it('has sea all along the edge of the grid', () => {
    for (const is of islands) for (let i = 0; i < is.w; i++) {
      for (const [x, y] of [[i, 0], [i, is.w - 1], [0, i], [is.w - 1, i]]) expect(isWater(at(is, x, y)!)).toBe(true);
    }
  });

  it('rises and falls one level at a time, so every slope can be walked', () => {
    for (const is of islands) for (const { t, x, y } of tilesOf(is)) {
      if (isWater(t) || t.b[0] === 'bridge') continue;
      for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
        const n = at(is, nx, ny)!;
        if (!isWater(n) && n.b[0] !== 'bridge') expect(Math.abs(height(t) - height(n))).toBeLessThanOrEqual(1);
      }
    }
  });

  it('has a patch for each home, flat, empty and a tile apart, all reachable from the notice board', () => {
    for (const is of islands) {
      expect(is.plots).toHaveLength(SIZES[size].homes);
      const [bx, by] = boardAt(is);
      for (const [i, p] of is.plots.entries()) {
        expect(siteDeny(is, p.x, p.y)).toBeNull();
        expect(findPath(is, [bx, by + 1], [p.x + 2, p.y + 2])).not.toBeNull();
        for (const q of is.plots.slice(i + 1)) {
          const gap = Math.max(q.x - p.x, p.x - q.x, q.y - p.y, p.y - q.y) - LIMITS.plotSize;
          expect(gap).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it('can be crossed on every bridge, from the notice board', () => {
    for (const is of islands) {
      const [bx, by] = boardAt(is);
      for (const { t, x, y } of tilesOf(is)) if (t.b[0] === 'bridge') expect(findPath(is, [bx, by + 1], [x, y])).not.toBeNull();
    }
  });

  it.runIf(['large', 'huge'].includes(size))('has a flat hilltop where a home can go, and a way up to it', () => {
    for (const is of islands) {
      const [bx, by] = boardAt(is);
      const S = LIMITS.plotSize;
      const tops = tilesOf(is).filter(({ t, x, y }) => height(t) >= 2 && x <= is.w - S && y <= is.w - S && !siteDeny(is, x, y));
      expect(tops.length).toBeGreaterThan(0);
      expect(findPath(is, [bx, by + 1], [tops[0].x + 2, tops[0].y + 2])).not.toBeNull();
    }
  });

  it('puts a chest on each little island, out of swimming reach, and asks for it only where there are some', () => {
    const islet = REQUESTS.find((r) => r.id === 'islet')!;
    for (const is of islands) {
      const chests = tilesOf(is).filter(({ t }) => t.i === 'chest');
      expect(chests.length > 0).toBe(requestOpen(islet, {}, size));
      const [bx, by] = boardAt(is);
      for (const { x, y } of chests) {
        const beside = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].find(([sx, sy]) => !at(is, sx, sy)!.i)!;
        expect(findPath(is, [bx, by + 1], beside as [number, number])).toBeNull();
      }
    }
  });
});

describe('island layouts', () => {
  /** Pieces of land of 30 tiles or more, bridges left out: the islands, without the little ones with a chest. */
  const pieces = (is: Island) => {
    const seen = new Set<number>();
    let n = 0;
    for (let i0 = 0; i0 < is.tiles.length; i0++) {
      const ground = (i: number) => !isWater(is.tiles[i]) && is.tiles[i].b[0] !== 'bridge';
      if (seen.has(i0) || !ground(i0)) continue;
      const cells = [i0];
      seen.add(i0);
      for (let q = 0; q < cells.length; q++) {
        const x = cells[q] % is.w, y = (cells[q] / is.w) | 0;
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          const ni = ny * is.w + nx;
          if (at(is, nx, ny) && !seen.has(ni) && ground(ni)) { seen.add(ni); cells.push(ni); }
        }
      }
      if (cells.length >= 30) n++;
    }
    return n;
  };

  it('comes as one island, or as several a swim or a bridge apart', () => {
    const counts = Array.from({ length: 12 }, (_, k) => pieces(make(k + 1, 'huge')));
    expect(counts).toContain(1);
    expect(counts.some((n) => n >= 3)).toBe(true);
    expect(Array.from({ length: 12 }, (_, k) => pieces(make(k + 1, 'small')))).toEqual(Array(12).fill(1)); // a small one is always one
  });
});
