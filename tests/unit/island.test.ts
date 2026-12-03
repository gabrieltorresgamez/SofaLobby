import { describe, expect, it } from 'vitest';
import { BLOCKS, ITEMS, LIMITS, SIZES } from '../../shared/content.ts';
import {
  at, boardAt, canBuildAt, canStep, findPath, generate, height, isShared, isWater, place, placeDeny, remove, removeDeny, walkable,
  type Island,
} from '../../shared/island.ts';

const ID = '0123456789abcdef0123456789abcdef';
const island = (seed = 7, size: 'small' | 'medium' | 'large' = 'medium') => generate(seed, size, 'Test', ID);

/** A flat island of grass, for rules that need exact tiles. */
function flat(w = 12): Island {
  return {
    id: ID, name: 'Flat', size: 'small', w,
    tiles: Array.from({ length: w * w }, () => ({ b: ['grass'] })),
    plots: [{ x: 0, y: 0, friends: [], pet: false }], progress: {}, unlocked: [],
  };
}

describe('generation', () => {
  it('gives the same island for the same seed, and another for another seed', () => {
    expect(island(42)).toEqual(island(42));
    expect(island(42).tiles).not.toEqual(island(43).tiles);
  });

  it.each(Object.keys(SIZES) as (keyof typeof SIZES)[])('makes a %s island with six flat plot sites and a notice board', (size) => {
    const is = island(3, size);
    expect(is.w).toBe(SIZES[size].grid);
    expect(is.plots).toHaveLength(6);
    for (const p of is.plots) {
      for (let y = p.y; y < p.y + LIMITS.plotSize; y++) for (let x = p.x; x < p.x + LIMITS.plotSize; x++) {
        expect(at(is, x, y)).toEqual({ b: ['grass'] });
      }
    }
    expect(is.tiles.filter((t) => t.i === 'board')).toHaveLength(1);
    const land = is.tiles.filter((t) => !isWater(t)).length;
    expect(land).toBeGreaterThan(6 * 36);
    // water all round the edge
    for (let i = 0; i < is.w; i++) expect(isWater(at(is, i, 0)!)).toBe(true);
  });

  it('has a beach, a pond, trees and flowers, and hills that can be walked up', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const is = island(seed);
      expect(is.tiles.some((t) => t.b[0] === 'sand')).toBe(true);
      expect(is.tiles.some((t) => t.i === 'tree')).toBe(true);
      expect(is.tiles.some((t) => t.i === 'flower')).toBe(true);
      expect(Math.max(...is.tiles.map(height))).toBeGreaterThanOrEqual(2);
      // every plot site can be reached from the board
      const [bx, by] = boardAt(is);
      for (const p of is.plots) expect(findPath(is, [bx, by + 1], [p.x + 2, p.y + 2])).not.toBeNull();
    }
  });

  it('ships 7 blocks and 6 kinds of item', () => {
    expect(BLOCKS).toHaveLength(7);
    expect(new Set(ITEMS.filter((i) => !i.fixed).map((i) => i.group ?? i.name)).size).toBe(6);
  });
});

describe('walking', () => {
  it('steps one level up or down, not two', () => {
    const is = flat();
    at(is, 1, 0)!.b = ['grass', 'grass'];
    at(is, 2, 0)!.b = ['grass', 'grass', 'grass', 'grass'];
    expect(canStep(at(is, 0, 0)!, at(is, 1, 0)!)).toBe(true);
    expect(canStep(at(is, 1, 0)!, at(is, 2, 0)!)).toBe(false);
  });

  it('is blocked by water and items, except flowers and bridges', () => {
    const is = flat();
    at(is, 1, 1)!.b = [];
    expect(walkable(at(is, 1, 1))).toBe(false);
    at(is, 1, 1)!.b = ['bridge'];
    expect(walkable(at(is, 1, 1))).toBe(true);
    at(is, 2, 2)!.i = 'tree';
    expect(walkable(at(is, 2, 2))).toBe(false);
    at(is, 3, 3)!.i = 'flower';
    expect(walkable(at(is, 3, 3))).toBe(true);
  });

  it('finds the shortest way around, avoids other characters at the end, and sits on seats', () => {
    const is = flat();
    for (let y = 0; y < 5; y++) at(is, 3, y)!.i = 'tree';
    const path = findPath(is, [0, 0], [6, 0])!;
    expect(path.at(-1)).toEqual([6, 0]);
    expect(path.some(([x, y]) => x === 3 && y < 5)).toBe(false);
    expect(findPath(is, [0, 0], [6, 0], { blocked: (x, y) => x === 6 && y === 0 })).toBeNull();
    at(is, 8, 8)!.i = 'sofa';
    expect(findPath(is, [0, 0], [8, 8])).toBeNull();
    expect(findPath(is, [0, 0], [8, 8], { seat: true })?.at(-1)).toEqual([8, 8]);
  });
});

describe('building', () => {
  it('stacks up to 6 blocks', () => {
    const is = flat();
    for (let i = 1; i < 6; i++) {
      expect(placeDeny(is, 0, 5, 'stone')).toBeNull();
      place(is, 0, 5, 'stone');
    }
    expect(height(at(is, 0, 5)!)).toBe(6);
    expect(placeDeny(is, 0, 5, 'stone')).toBe('full');
  });

  it('puts only bridges on water and nothing on bridges', () => {
    const is = flat();
    at(is, 4, 4)!.b = [];
    expect(placeDeny(is, 4, 4, 'grass')).toBe('water');
    expect(placeDeny(is, 4, 4, 'flower')).toBe('water');
    expect(placeDeny(is, 4, 4, 'bridge')).toBeNull();
    expect(placeDeny(is, 5, 5, 'bridge')).toBe('water');
    place(is, 4, 4, 'bridge');
    expect(placeDeny(is, 4, 4, 'wood')).toBe('bridge');
    expect(removeDeny(is, 4, 4)).toBeNull();
    remove(is, 4, 4);
    expect(isWater(at(is, 4, 4)!)).toBe(true);
    expect(removeDeny(is, 4, 4)).toBe('empty');
  });

  it('keeps one item on top, and keeps the bottom block so water cannot be made', () => {
    const is = flat();
    expect(placeDeny(is, 6, 6, 'tree')).toBeNull();
    place(is, 6, 6, 'tree');
    expect(placeDeny(is, 6, 6, 'sofa')).toBe('item');
    expect(placeDeny(is, 6, 6, 'grass')).toBe('item');
    expect(remove(is, 6, 6)).toBe('tree');
    expect(removeDeny(is, 6, 6)).toBe('bottom');
  });

  it('refuses locked items, the notice board and unknown names', () => {
    const is = flat();
    expect(placeDeny(is, 7, 7, 'fence')).toBe('locked');
    is.unlocked.push('fence');
    expect(placeDeny(is, 7, 7, 'fence')).toBeNull();
    expect(placeDeny(is, 7, 7, 'board')).toBe('locked');
    expect(placeDeny(is, 7, 7, 'lava')).toBe('unknown');
    at(is, 8, 8)!.i = 'board';
    expect(removeDeny(is, 8, 8)).toBe('fixed');
  });

  it('protects claimed plots; free sites are shared land', () => {
    const is = flat();
    expect(isShared(is, 1, 1)).toBe(true);
    expect(canBuildAt(is, 1, 1, 'someone')).toBe(true);
    is.plots[0].owner = { fp: 'owner', name: 'Mika', motto: '' };
    expect(isShared(is, 1, 1)).toBe(false);
    expect(canBuildAt(is, 1, 1, 'owner')).toBe(true);
    expect(canBuildAt(is, 1, 1, 'friend')).toBe(false);
    is.plots[0].friends.push('friend');
    expect(canBuildAt(is, 1, 1, 'friend')).toBe(true);
    expect(canBuildAt(is, 7, 7, 'anyone')).toBe(true);
  });
});
