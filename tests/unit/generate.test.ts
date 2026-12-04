import { describe, expect, it } from 'vitest';
import { LIMITS, REQUESTS, requestOpen, SIZES, type Size } from '../../shared/content.ts';
import { at, boardAt, findPath, generate, height, isWater, siteDeny, siteWork, type Island } from '../../shared/island.ts';
import { tidy } from './tidy.ts';

// Checks every new island must pass, on seeds of each size: the generator is random, so it is held to rules, not looks.
// Four fixed seeds, and four more at random on each run, named in the test titles: SEED=123 runs that one again, and
// SEEDS=500 runs that many at random.
const random = () => crypto.getRandomValues(new Uint32Array(1))[0];
const SEEDS = [1, 2, 3, 4, ...(process.env.SEED ? [Number(process.env.SEED)] : Array.from({ length: Number(process.env.SEEDS ?? 4) }, random))];
const sizes = Object.keys(SIZES) as Size[];
const make = (seed: number, size: Size) => generate(seed, size, 'Test', '0123456789abcdef0123456789abcdef');
const tilesOf = (is: Island) => is.tiles.map((t, i) => ({ t, x: i % is.w, y: (i / is.w) | 0 }));

describe.each(sizes)(`a new %s island (seeds ${SEEDS.join(', ')})`, (size) => {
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

  it('has a patch for each home, a tile apart and reachable from the notice board, nearly flat: it takes a little work first', () => {
    for (const is of islands) {
      expect(is.plots).toHaveLength(SIZES[size].homes);
      const [bx, by] = boardAt(is);
      for (const p of is.plots) {
        expect(siteDeny(is, p.x, p.y)).toBe('site');
        expect(siteWork(is, p.x, p.y)!.length).toBeGreaterThanOrEqual(1);
        expect(siteWork(is, p.x, p.y)!.length).toBeLessThanOrEqual(4);
      }
      const copy = structuredClone(is);
      for (const p of copy.plots) tidy(copy, p.x, p.y);
      for (const [i, p] of copy.plots.entries()) {
        expect(siteDeny(copy, p.x, p.y)).toBeNull();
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

  it('has a pond of fresh water, at least 3 by 3, even on a small island', () => {
    for (const is of islands) {
      // fresh water: water the sea cannot reach without passing under a bridge
      const w = is.w, sea = new Uint8Array(w * w), todo = [0];
      for (sea[0] = 1; todo.length;) {
        const i = todo.pop()!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = (i % w) + dx, y = ((i / w) | 0) + dy, j = y * w + x;
          if (x >= 0 && y >= 0 && x < w && y < w && !sea[j] && isWater(is.tiles[j])) { sea[j] = 1; todo.push(j); }
        }
      }
      expect(is.tiles.filter((t, i) => isWater(t) && !sea[i]).length).toBeGreaterThanOrEqual(9);
    }
  });

  it.runIf(['large', 'huge'].includes(size))('has a nearly flat hilltop where a home can go after a little work, and a way up to it', () => {
    for (const is of islands) {
      const [bx, by] = boardAt(is);
      const S = LIMITS.plotSize;
      const work = (x: number, y: number) => siteWork(is, x, y)?.length ?? 99;
      const tops = tilesOf(is).filter(({ t, x, y }) => height(t) >= 2 && x <= is.w - S && y <= is.w - S && work(x, y) <= 4 && height(at(is, x + 2, y + 2)!) >= 2);
      expect(tops.length).toBeGreaterThan(0);
      const copy = structuredClone(is);
      tidy(copy, tops[0].x, tops[0].y);
      expect(siteDeny(copy, tops[0].x, tops[0].y)).toBeNull();
      expect(findPath(copy, [bx, by + 1], [tops[0].x + 2, tops[0].y + 2])).not.toBeNull();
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
