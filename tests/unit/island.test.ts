import { describe, expect, it } from 'vitest';
import { BLOCKS, ITEMS, LIMITS, SIZES } from '../../shared/content.ts';
import {
  at, boardAt, canBuildAt, canStep, dayOf, EXIT, findPath, grown, floors, generate, gridOf, headroom, height, inTheWay, isShared, isWater, laid, newRoom, place,
  placeDeny, remove, plotAt, removeDeny, shallow, siteDeny, siteNear, siteWork, standsAt, stepKind, walkable, wallLine, type Island,
} from '../../shared/island.ts';

const ID = '0123456789abcdef0123456789abcdef';
const island = (seed = 7, size: keyof typeof SIZES = 'medium') => generate(seed, size, 'Test', ID);

/** A flat island of grass, for rules that need exact tiles. */
function flat(w = 12): Island {
  return {
    id: ID, name: 'Flat', size: 'small', w,
    tiles: Array.from({ length: w * w }, () => ({ b: ['grass'] })),
    plots: [{ x: 0, y: 0, friends: [], pet: null, room: newRoom() }], progress: {}, unlocked: [], bags: {},
  };
}

describe('generation', () => {
  it('gives the same island for the same seed, and another for another seed', () => {
    expect(island(42)).toEqual(island(42));
    expect(island(42).tiles).not.toEqual(island(43).tiles);
  });

  it.each(Object.keys(SIZES) as (keyof typeof SIZES)[])('makes a %s island with a nearly flat patch for each of its homes and a notice board', (size) => {
    const is = island(3, size);
    expect(is.w).toBe(SIZES[size].grid);
    expect(is.plots).toHaveLength(SIZES[size].homes); // the plot slots, unowned: no plot is on the land yet
    expect(is.tiles.every((_, i) => plotAt(is, i % is.w, (i / is.w) | 0) < 0)).toBe(true);
    for (const p of is.plots) expect(siteWork(is, p.x, p.y)!.length).toBeGreaterThan(0); // nearly flat, empty grass: a little work first
    expect(is.tiles.filter((t) => t.i === 'board')).toHaveLength(1);
    const land = is.tiles.filter((t) => !isWater(t)).length;
    expect(land).toBeGreaterThan(SIZES[size].homes * 36);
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

  it('ships the first version\'s 7 blocks and 6 kinds of item, plus room wall, floor, the door, the lantern, game parts, wild things and what requests unlock', () => {
    expect(BLOCKS.filter((b) => !b.unlock).map((b) => b.name)).toEqual(['grass', 'sand', 'stone', 'path', 'wood', 'roof', 'window', 'bridge', 'wall', 'floor']);
    expect(BLOCKS.filter((b) => b.unlock).map((b) => b.name)).toEqual(['hedge', 'brick', 'carpet', 'marble', 'speaker']);
    expect(new Set(ITEMS.filter((i) => !i.fixed && !i.rare).map((i) => i.group ?? i.name)).size).toBe(17); // game parts count as one
  });
});

describe('growing', () => {
  it('grows a planted tree from a sapling to grown over three days; a wild tree, and anything else, is grown', () => {
    const is = flat(), day = dayOf(Date.UTC(2026, 11, 4, 23, 59));
    expect(dayOf(Date.UTC(2026, 11, 5))).toBe(day + 1); // a day turns at midnight UTC
    place(is, 3, 3, 'tree', undefined, false, day);
    const t = at(is, 3, 3)!;
    expect(t).toEqual({ b: ['grass'], i: 'tree', p: day });
    expect([-1, 0, 1, 2, 3, 30].map((k) => grown(t, day + k))).toEqual([0.45, 0.45, 0.7, 0.7, 1, 1]);
    expect(grown({ b: ['grass'], i: 'tree' }, day)).toBe(1);
    place(is, 4, 3, 'bench', undefined, false, day);
    expect(at(is, 4, 3)!.p).toBeUndefined(); // only trees grow
    expect(remove(is, 3, 3)).toBe('tree');
    expect(at(is, 3, 3)).toEqual({ b: ['grass'] });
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
    expect(path.at(-1)).toEqual([6, 0, 1]);
    expect(path.some(([x, y]) => x === 3 && y < 5)).toBe(false);
    expect(findPath(is, [0, 0], [6, 0], { blocked: (x, y) => x === 6 && y === 0 })).toBeNull();
    at(is, 8, 8)!.i = 'sofa';
    expect(findPath(is, [0, 0], [8, 8])).toBeNull();
    expect(findPath(is, [0, 0], [8, 8], { seat: true })?.at(-1)).toEqual([8, 8, 1]);
  });

  it('swims through shallow water near land, never the open sea, and keeps to land when it is not much longer', () => {
    const is = flat(16);
    for (let y = 0; y < 16; y++) for (let x = 6; x < 16; x++) at(is, x, y)!.b = []; // land on the left, sea on the right
    expect(shallow(is, 7, 3)).toBe(true);
    expect(shallow(is, 8, 3)).toBe(false); // three tiles out
    expect(findPath(is, [5, 3], [7, 3])).toEqual([[6, 3, 0], [7, 3, 0]]);
    expect(findPath(is, [5, 3], [8, 3])).toBeNull();
    // a pool in the way: three steps through it cost seven, five round it on land cost five
    const pool = flat(12);
    at(pool, 5, 1)!.b = [];
    at(pool, 5, 2)!.b = [];
    expect(findPath(pool, [5, 0], [5, 3])).toHaveLength(5);
    expect(findPath(pool, [5, 0], [5, 3])!.every(([x, y]) => !isWater(at(pool, x, y)!))).toBe(true);
    // a long inlet: across it costs four, round it ten
    for (let y = 0; y < 4; y++) at(pool, 5, y)!.b = [];
    expect(findPath(pool, [4, 0], [6, 0])).toEqual([[5, 0, 0], [6, 0, 1]]);
    // no diving off a cliff
    for (let y = 0; y < 16; y++) at(is, 5, y)!.b = ['stone', 'grass'];
    expect(findPath(is, [5, 3], [6, 3])).toBeNull();
  });
});

describe('roofs, ladders and falls', () => {
  /** A wall three high at (4, 4), a roof over (5, 4) beside it, and stairs up to the wall's top from the west. */
  const house = () => {
    const is = flat();
    for (let k = 0; k < 3; k++) place(is, 4, 4, 'wood');
    place(is, 5, 4, 'roof', 3);
    place(is, 3, 4, 'wood');
    place(is, 3, 4, 'wood');
    place(is, 2, 4, 'wood');
    return is;
  };

  it('stands people on the ground and on top of each part over a gap with two blocks of room', () => {
    const is = house();
    const roof = at(is, 5, 4)!;
    expect(floors(roof)).toEqual([1, 4]); // under the roof, and on it
    expect([standsAt(roof, 2), standsAt(roof, 3), standsAt(roof, 4)]).toEqual([false, false, true]);
    expect(floors(at(is, 4, 4)!)).toEqual([4]); // a solid wall: its top only
    place(is, 6, 4, 'roof', 2); // one block up: no room under it, but its top is a floor
    expect(floors(at(is, 6, 4)!)).toEqual([3]);
    place(is, 5, 4, 'stone', 5); // a block a level over the roof leaves no room on it; its own top is a floor
    expect(floors(roof)).toEqual([1, 6]);
  });

  it('walks up stairs onto a roof and down under it, a level at a time, and lets two stand on one tile at two levels', () => {
    const is = house();
    expect(findPath(is, [1, 4], [5, 4, 4])).toEqual([[2, 4, 2], [3, 4, 3], [4, 4, 4], [5, 4, 4]]);
    expect(findPath(is, [6, 4], [5, 4])).toEqual([[5, 4, 1]]);
    expect(findPath(is, [6, 4], [5, 4, 2])).toBeNull(); // no floor there
    const someoneOnTheRoof = (x: number, y: number, z: number) => x === 5 && y === 4 && z === 4;
    expect(findPath(is, [6, 4], [5, 4], { blocked: someoneOnTheRoof })).toEqual([[5, 4, 1]]);
    expect(findPath(is, [1, 4], [5, 4, 4], { blocked: someoneOnTheRoof })).toBeNull();
  });

  it('climbs a ladder against a wall to any height, with room over it, and puts a ladder only where it can lean', () => {
    const is = house();
    expect(placeDeny(is, 9, 9, 'ladder')).toBe('lean'); // nothing beside it
    place(is, 9, 10, 'wood');
    expect(placeDeny(is, 9, 9, 'ladder')).toBe('lean'); // a step up needs no ladder
    expect(placeDeny(is, 6, 4, 'ladder')).toBeNull(); // the roof beside it is three levels up
    place(is, 6, 4, 'ladder');
    expect(walkable(at(is, 6, 4))).toBe(true);
    expect(stepKind(at(is, 6, 4)!, 1, at(is, 5, 4)!, 4)).toBe('ladder');
    expect(findPath(is, [7, 4], [5, 4, 4])).toEqual([[6, 4, 1], [5, 4, 4]]);
    expect(findPath(is, [5, 4, 4], [7, 4])).toEqual([[6, 4, 1], [7, 4, 1]]); // and down it
    expect(stepKind(at(is, 7, 4)!, 1, at(is, 5, 4)!, 4)).toBeNull(); // only from the ladder's own tile
    place(is, 6, 4, 'roof', 4); // a block over the ladder: no room to climb past it, so the way up is the stairs
    expect(stepKind(at(is, 6, 4)!, 1, at(is, 5, 4)!, 4)).toBeNull();
    expect(findPath(is, [7, 4], [5, 4, 4])!.length).toBeGreaterThan(2);
  });

  it('jumps down further than a level only when there is no other way down, with room where it lands', () => {
    const is = house();
    expect(findPath(is, [5, 4, 4], [7, 4])!.some(([x, y, z]) => z >= 2 && x > 5)).toBe(false); // stairs, not a jump
    at(is, 2, 4)!.b = ['grass']; // no stairs: a jump
    at(is, 3, 4)!.b = ['grass'];
    expect(findPath(is, [5, 4, 4], [5, 5])).toEqual([[5, 5, 1]]);
    expect(stepKind(at(is, 5, 4)!, 4, at(is, 5, 5)!, 1)).toBe('fall');
    place(is, 5, 5, 'stone', 3); // an overhang over where it would land
    expect(stepKind(at(is, 5, 4)!, 4, at(is, 5, 5)!, 1)).toBeNull();
    // no jumping into water: down onto land, then in
    at(is, 6, 3)!.b = [];
    const [first] = findPath(is, [5, 4, 4], [6, 3])!;
    expect(isWater(at(is, first[0], first[1])!)).toBe(false);
  });

  it('keeps a change out of where someone stands and has their head, but not out of the block under their feet', () => {
    const is = house();
    const roof = at(is, 5, 4)!;
    expect(inTheWay(roof, [4], 4)).toBe(true); // a block where they stand
    expect(inTheWay(roof, [4], 5)).toBe(true); // or at their head
    expect(inTheWay(roof, [4], 6)).toBe(false);
    expect(inTheWay(roof, [4], 3)).toBe(false); // the roof block itself: taken out, they fall
    expect(inTheWay(roof, [4], 'thing')).toBe(false); // a flower on the ground under the roof
    expect(inTheWay(roof, [1], 'thing')).toBe(true);
    expect(inTheWay(roof, [4], 'all')).toBe(true);
  });
});

describe('building', () => {
  it('stacks up to 16 blocks', () => {
    const is = flat();
    for (let i = 1; i < 16; i++) {
      expect(placeDeny(is, 0, 5, 'stone')).toBeNull();
      place(is, 0, 5, 'stone');
    }
    expect(height(at(is, 0, 5)!)).toBe(16);
    expect(LIMITS.stack).toBe(16);
    expect(placeDeny(is, 1, 5, 'roof', 16)).toBe('full'); // nor in the air beside it
    expect(placeDeny(is, 0, 5, 'stone')).toBe('full');
  });

  it('lays a path into grass or sand, flush with the ground, and gives the ground back when it is taken up', () => {
    const is = flat();
    const t = at(is, 2, 2)!;
    place(is, 2, 2, 'path');
    expect(t.b).toEqual(['grass', 'path']);
    expect(laid(t)).toBe(true);
    expect(height(t)).toBe(1);
    expect(canStep(at(is, 3, 2)!, t)).toBe(true);
    expect(placeDeny(is, 2, 2, 'wood')).toBe('laid'); // building on it would lift the path out of the ground
    expect(placeDeny(is, 2, 2, 'flower')).toBeNull(); // items stand on it
    expect(removeDeny(is, 2, 2)).toBeNull();
    expect(remove(is, 2, 2)).toBe('path');
    expect(t.b).toEqual(['grass']);
    at(is, 4, 4)!.b = ['sand', 'path'];
    expect(height(at(is, 4, 4)!)).toBe(1);
    at(is, 5, 5)!.b = ['grass', 'stone', 'path']; // on anything else a path is a block like any other
    expect(laid(at(is, 5, 5)!)).toBe(false);
    expect(height(at(is, 5, 5)!)).toBe(3);
  });

  it('puts blocks but no items on water, and nothing on bridges', () => {
    const is = flat();
    at(is, 4, 4)!.b = [];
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

  it('keeps walkers from stepping onto a one-way tile against its arrow, and builds no gate state directly', () => {
    const is = flat();
    at(is, 5, 5)!.i = 'arrow-e';
    expect(findPath(is, [4, 5], [6, 5])).toEqual([[5, 5, 1], [6, 5, 1]]); // along the arrow, over it
    expect(findPath(is, [6, 5], [4, 5])!.some(([x, y]) => x === 5 && y === 5)).toBe(false); // against it: around
    for (const [x, y] of [[5, 4], [5, 6]]) at(is, x, y)!.i = 'gate';
    expect(findPath(is, [6, 5], [4, 5])!.length).toBeGreaterThan(4);
    expect(findPath(is, [5, 5], [4, 5])).not.toBeNull(); // standing on it, any way off is fine
    expect(placeDeny(is, 7, 7, 'gate-open')).toBe('locked');
    expect(placeDeny(is, 7, 7, 'gate')).toBeNull();
    expect(walkable(at(is, 5, 4))).toBe(false);
    at(is, 5, 4)!.i = 'gate-open';
    expect(walkable(at(is, 5, 4))).toBe(true);
  });

  it('builds overhangs: a block in the air holds on to another, and there is room to walk under it', () => {
    const is = flat();
    for (let k = 0; k < 3; k++) place(is, 4, 4, 'wood'); // a wall three high: wood at levels 1 to 3
    expect(placeDeny(is, 5, 4, 'roof', 4)).toBe('air'); // nothing beside it at level 4
    expect(placeDeny(is, 4, 4, 'roof', 2)).toBe('filled');
    place(is, 5, 4, 'roof', 3); // beside the wall's top block
    expect(at(is, 5, 4)!.b).toEqual(['grass', 'air', 'air', 'roof']);
    expect([height(at(is, 5, 4)!), headroom(at(is, 5, 4)!)]).toEqual([1, 2]);
    expect(walkable(at(is, 5, 4))).toBe(true); // two blocks of room: people walk under it
    expect(findPath(is, [6, 4], [5, 4])).toEqual([[5, 4, 1]]);
    expect(placeDeny(is, 6, 4, 'roof', 3)).toBeNull(); // holds on to the roof beside it
    expect(placeDeny(is, 5, 4, 'flower', 4)).toBe('hang'); // things stand on the ground, not on the roof
    expect(placeDeny(is, 5, 4, 'flower')).toBeNull();
    expect(placeDeny(is, 5, 4, 'tree')).toBe('low'); // a tree needs three blocks of room
    place(is, 5, 4, 'flower');
    expect(placeDeny(is, 5, 4, 'wood', 1)).toBe('item'); // the flower keeps its room
    place(is, 6, 4, 'roof', 2); // one block up: too low to walk under
    expect(walkable(at(is, 6, 4))).toBe(false);
    // taking a block from the middle leaves a gap; from the top, the gap under it goes too
    expect(removeDeny(is, 4, 4, 2)).toBeNull();
    expect(remove(is, 4, 4, 2)).toBe('wood');
    expect(at(is, 4, 4)!.b).toEqual(['grass', 'wood', 'air', 'wood']);
    expect(removeDeny(is, 4, 4, 0)).toBe('bottom');
    expect(removeDeny(is, 4, 4, 2)).toBe('empty');
    remove(is, 6, 4, 2);
    expect(at(is, 6, 4)!.b).toEqual(['grass']);
    // a path laid under a porch roof is only the ground's top face: the room under the roof stays two blocks
    place(is, 6, 4, 'roof', 3);
    expect(placeDeny(is, 6, 4, 'path', 1)).toBeNull();
    place(is, 6, 4, 'path', 1);
    expect(at(is, 6, 4)!.b).toEqual(['grass', 'path', 'air', 'roof']);
    expect(headroom(at(is, 6, 4)!)).toBe(2);
    expect(walkable(at(is, 6, 4))).toBe(true);
    expect(placeDeny(is, 6, 4, 'sofa')).toBeNull();
    // ground under a roof is still painted, and a door stands under a lintel
    place(is, 5, 4, 'sand', 1);
    expect(at(is, 5, 4)!.b).toEqual(['sand', 'air', 'air', 'roof']);
    for (const x of [7, 9]) for (let k = 0; k < 3; k++) place(is, x, 8, 'stone');
    place(is, 8, 8, 'stone', 3);
    expect(placeDeny(is, 8, 8, 'door')).toBeNull();
    at(is, 8, 7)!.b = ['grass', 'wood'];
    at(is, 8, 7)!.i = 'flower';
    expect(removeDeny(is, 8, 7, 1)).toBe('item'); // nothing comes out from under a thing
  });

  it('paints ground over other ground in one go, and stacks it on its own kind', () => {
    const is = flat();
    is.unlocked.push('marble');
    place(is, 4, 4, 'sand');
    expect(at(is, 4, 4)!.b).toEqual(['sand']); // grass turned into sand
    place(is, 4, 4, 'sand');
    expect(at(is, 4, 4)!.b).toEqual(['sand', 'sand']); // on sand, sand builds up
    place(is, 4, 4, 'grass');
    expect(at(is, 4, 4)!.b).toEqual(['sand', 'grass']); // the top of a hill is painted too
    place(is, 5, 5, 'wood');
    expect(at(is, 5, 5)!.b).toEqual(['grass', 'wood']); // other blocks stack as ever
    place(is, 5, 5, 'sand');
    expect(at(is, 5, 5)!.b).toEqual(['grass', 'wood', 'sand']);
    at(is, 6, 6)!.b = Array(LIMITS.stack).fill('grass');
    expect(placeDeny(is, 6, 6, 'grass')).toBe('full');
    expect(placeDeny(is, 6, 6, 'sand')).toBeNull(); // painting adds no height
    at(is, 8, 8)!.b = ['path']; // the board's plaza: a bottom block is ground whatever it is made of
    place(is, 8, 8, 'sand');
    expect(at(is, 8, 8)!.b).toEqual(['sand']);
    at(is, 8, 8)!.b = ['stone', 'grass'];
    place(is, 8, 8, 'stone');
    expect(at(is, 8, 8)!.b).toEqual(['stone', 'grass', 'stone']); // stone is a building block: it stacks
    at(is, 7, 7)!.b = ['floor'];
    place(is, 7, 7, 'marble');
    place(is, 7, 7, 'carpet');
    expect(laid(at(is, 7, 7)!)).toBe(true); // a carpet lies in marble as in a floor
  });

  it('turns a tile with one block into water, fills water with a block, and keeps the sea around the island', () => {
    const is = flat();
    expect(placeDeny(is, 4, 4, 'water')).toBeNull();
    place(is, 4, 4, 'water');
    expect(isWater(at(is, 4, 4)!)).toBe(true);
    expect(placeDeny(is, 4, 4, 'water')).toBe('empty');
    expect(placeDeny(is, 4, 4, 'sand')).toBeNull();
    place(is, 4, 4, 'sand');
    expect(at(is, 4, 4)!.b).toEqual(['sand']);
    place(is, 4, 4, 'wood');
    expect(placeDeny(is, 4, 4, 'water')).toBe('high'); // blocks on top come off first
    at(is, 5, 5)!.i = 'tree';
    expect(placeDeny(is, 5, 5, 'water')).toBe('item');
    at(is, 0, 3)!.b = [];
    expect(placeDeny(is, 0, 3, 'grass')).toBe('edge');
    expect(placeDeny(is, 0, 3, 'bridge')).toBeNull();
    expect(placeDeny(gridOf(is, 0), 4, 4, 'water')).toBe('room-water');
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

  it('protects plots; an unowned slot is no land at all, so it is shared', () => {
    const is = flat();
    expect(plotAt(is, 1, 1)).toBe(-1);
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

  it('makes a home only on flat, empty grass that is on no plot, a tile from other homes, and finds one around where I stand', () => {
    const is = flat(14);
    expect(siteDeny(is, 6, 6)).toBeNull();
    expect(siteDeny(is, 9, 9)).toBe('site'); // runs off the island
    is.plots[0].owner = { fp: 'owner', name: 'Mika', motto: '' };
    expect(siteDeny(is, 3, 3)).toBe('taken'); // overlaps the plot at 0,0
    expect(siteDeny(is, 6, 0)).toBe('near'); // right beside it
    expect(siteDeny(is, 6, 6)).toBe('near'); // corner to corner
    expect(siteNear(is, 7, 7)).toEqual([7, 5]); // as near the middle as it goes, a tile away from the plot
    at(is, 8, 8)!.i = 'tree';
    expect(siteDeny(is, 6, 6)).toBe('site');
    at(is, 8, 8)!.i = undefined;
    at(is, 8, 8)!.b = ['grass', 'stone'];
    expect(siteDeny(is, 6, 6)).toBe('site');
    at(is, 8, 8)!.b = ['sand'];
    expect(siteDeny(is, 6, 6)).toBe('site');
    at(is, 8, 8)!.b = [];
    expect(siteDeny(is, 6, 6)).toBe('site');
    const [sx, sy] = siteNear(is, 7, 7)!; // another square with 7,7 in it, clear of the water and the plot
    expect(siteDeny(is, sx, sy)).toBeNull();
    expect(8 < sx || 8 > sx + 5 || 8 < sy || 8 > sy + 5).toBe(true);
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) if (Math.max(Math.abs(x - 7), Math.abs(y - 7)) < 6) at(is, x, y)!.i = 'flower';
    expect(siteNear(is, 7, 7)).toBeNull();
    // a flat hilltop will do; a square on two levels will not
    const hill = flat(8);
    for (const t of hill.tiles) t.b = ['stone', 'grass'];
    expect(siteDeny(hill, 1, 1)).toBeNull();
    at(hill, 3, 3)!.b = ['grass'];
    expect(siteDeny(hill, 1, 1)).toBe('site');
  });

  it('lays a carpet into a room floor, and keeps marble and the other request blocks locked until unlocked', () => {
    const r = gridOf({ ...flat(), plots: [{ x: 0, y: 0, friends: [], pet: null, room: newRoom() }] }, 0);
    expect(placeDeny(r, 3, 3, 'carpet')).toBe('locked');
    r.unlocked.push('carpet');
    place(r, 3, 3, 'carpet');
    expect(laid(at(r, 3, 3)!)).toBe(true);
    expect(height(at(r, 3, 3)!)).toBe(1);
    expect(placeDeny(r, 3, 3, 'wall')).toBe('laid');
    expect(placeDeny(r, 4, 4, 'marble')).toBe('locked');
  });
});

describe('doors and rooms', () => {
  it('puts a door only between two wood, stone or room wall blocks at its own height', () => {
    const is = flat();
    expect(placeDeny(is, 5, 5, 'door')).toBe('wall');
    at(is, 4, 5)!.b.push('wood');
    expect(placeDeny(is, 5, 5, 'door')).toBe('wall'); // one side is not a wall
    at(is, 6, 5)!.b.push('wall');
    expect(placeDeny(is, 5, 5, 'door')).toBeNull();
    expect(wallLine(is, 5, 5)).toBe('x');
    at(is, 5, 5)!.b.push('stone'); // now the door would stand above the walls
    expect(placeDeny(is, 5, 5, 'door')).toBe('wall');
    at(is, 5, 5)!.b.pop();
    at(is, 6, 5)!.b = ['grass', 'window'];
    expect(placeDeny(is, 5, 5, 'door')).toBeNull(); // a window is a wall too
    at(is, 6, 5)!.b = ['grass', 'roof'];
    expect(placeDeny(is, 5, 5, 'door')).toBe('wall'); // roof is not a wall
    at(is, 5, 4)!.b.push('stone');
    at(is, 5, 6)!.b.push('stone');
    expect(wallLine(is, 5, 5)).toBe('y');
    place(is, 5, 5, 'door');
    expect(walkable(at(is, 5, 5))).toBe(false);
  });

  it('gives every plot an 8 by 8 room of floor with a way out that stays', () => {
    const is = generate(3, 'small', 'Rooms', ID);
    for (const p of is.plots) expect(p.room.door).toBe('bell');
    const g = gridOf(is, 2);
    expect(g.w).toBe(LIMITS.room);
    expect(g.tiles).toBe(is.plots[2].room.tiles);
    expect(g.tiles.filter((t) => t.i === 'exit')).toHaveLength(1);
    expect(at(g, ...EXIT)!.i).toBe('exit');
    expect(removeDeny(g, ...EXIT)).toBe('fixed');
    expect(placeDeny(g, 4, 4, 'exit')).toBe('locked');
    expect(removeDeny(g, 4, 4)).toBe('bottom'); // the floor stays
    expect(placeDeny(g, 4, 4, 'sofa')).toBeNull();
    expect(findPath(g, [1, 3], [7, 7])).toHaveLength(10);
    expect(gridOf(is, -1)).toBe(is);
  });

  it('lets only the owner and friends build in a room, and nobody in a free plot\'s room', () => {
    const is = flat();
    expect(canBuildAt(is, 1, 1, 'owner', 0)).toBe(false);
    is.plots[0].owner = { fp: 'owner', name: 'O', motto: '' };
    is.plots[0].friends = ['friend'];
    expect(canBuildAt(is, 1, 1, 'owner', 0)).toBe(true);
    expect(canBuildAt(is, 1, 1, 'friend', 0)).toBe(true);
    expect(canBuildAt(is, 1, 1, 'visitor', 0)).toBe(false);
  });
});
