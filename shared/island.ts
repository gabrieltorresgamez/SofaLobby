// The island, its generation and every game rule about tiles. Server and browser both use
// these functions, so a rule exists once. Each rule has a test in tests/unit/island.test.ts.

import { AIR, block, item, LIMITS, SIZES, WATER, type Size } from './content.ts';

export interface Tile {
  b: string[]; // block names, bottom first; empty means water. AIR marks a gap under an overhang, never at either end
  i?: string; // item on top
  p?: number; // a tree a player planted: the day it was planted, in whole days since 1970 (UTC), so it grows
}

/** The day, in whole days since 1970 (UTC), for planting and growing. */
export const dayOf = (ms: number) => Math.floor(ms / 86_400_000);
/**
 * How tall a tree stands, as a share of a grown one: a sapling on the day it is planted, young the next two days, and
 * grown from the third. A tree nobody planted is grown, and so is everything else.
 */
export function grown(t: Tile, day: number): number {
  if (t.i !== 'tree' || t.p === undefined) return 1;
  const age = day - t.p;
  return age >= 3 ? 1 : age >= 1 ? 0.7 : 0.45;
}

export type DoorMode = 'open' | 'bell' | 'locked';

/** The room behind a plot's door: its own small grid of tiles, and who may come in. */
export interface Room {
  tiles: Tile[];
  door: DoorMode;
}

/** A pet lives on its owner's plot and follows them. A wish is of the moment: it is not saved. */
export interface Pet { kind: string; colour: string; wish?: string }

export interface Plot {
  x: number; // top-left tile
  y: number;
  owner?: { fp: string; name: string; motto: string };
  friends: string[]; // key fingerprints with building rights
  pet: Pet | null;
  room: Room;
}

export interface Island {
  id: string; // random, mixes into key fingerprints so they differ per island
  name: string;
  size: Size;
  w: number;
  tiles: Tile[];
  plots: Plot[];
  progress: Record<string, number>;
  unlocked: string[];
  bags: Record<string, Record<string, number>>; // rare items each player holds, by key fingerprint
}

/** Where the way out stands in every room, against the left wall. */
export const EXIT: [number, number] = [0, 3];

export function newRoom(): Room {
  const tiles: Tile[] = Array.from({ length: LIMITS.room ** 2 }, () => ({ b: ['floor'] }));
  tiles[EXIT[1] * LIMITS.room + EXIT[0]].i = 'exit';
  return { tiles, door: 'bell' };
}

/**
 * The island (room -1), or the room behind plot `room`'s door, as a grid the tile rules work on.
 * Made fresh on each call, so it always reads the current plots and unlocks.
 */
export function gridOf(is: Island, room: number): Island {
  return room < 0 ? is : { ...is, w: LIMITS.room, tiles: is.plots[room].room.tiles, plots: [] };
}

export const at = (is: Island, x: number, y: number): Tile | undefined =>
  x >= 0 && y >= 0 && x < is.w && y < is.w ? is.tiles[y * is.w + x] : undefined;

/** What lies flat in which ground: a path in grass or sand, a carpet in a floor. */
const LAID: Record<string, string[]> = { path: ['grass', 'sand'], carpet: ['floor', 'marble'] };
/** How many blocks stand from the bottom up before the first gap: the ground part of the column, which people stand on. */
export const run = (t: Tile) => {
  const i = t.b.indexOf(AIR);
  return i < 0 ? t.b.length : i;
};
/** A path or carpet on its ground lies in it, flush. The ground block stays under it, so taking it up brings the ground back. */
export const laid = (t: Tile) => {
  const n = run(t);
  return n > 1 && !!LAID[t.b[n - 1]]?.includes(t.b[n - 2]);
};
/** Where people and things stand: the top of the ground part. An overhang above does not count. */
export const height = (t: Tile) => run(t) - (laid(t) ? 1 : 0);
/** Free blocks of space over where people stand, up to the overhang; Infinity with nothing above. */
export function headroom(t: Tile) {
  let k = run(t);
  while (t.b[k] === AIR) k++;
  return k < t.b.length ? k - height(t) : Infinity; // from the floor: a laid path is only the ground's top face
}
/** People need two blocks of room; a thing needs at least that, and a tree three. */
export const room = (thing?: string) => Math.max(2, Math.ceil(thing ? item(thing)?.height ?? 0 : 0));
/** A block at level k that is really there: not a gap, and not a path lying flush in the ground. */
const solidAt = (t: Tile | undefined, k: number) => !!t && k >= 0 && k < t.b.length && t.b[k] !== AIR && !(laid(t) && k === run(t) - 1);
export const isWater = (t: Tile) => t.b.length === 0;
export const top = (t: Tile) => t.b[t.b.length - 1];
/**
 * Ground placed at level z on a tile's ground takes its place (sand turns grass into sand): on the bottom block, which is the
 * ground whatever it is made of, or on any ground block, like a hill's grass top. On its own kind it stacks, so hills still grow.
 */
export function swaps(t: Tile, thing: string, z = t.b.length) {
  const under = t.b[z - 1];
  return !!block(thing)?.ground && !!under && under !== AIR && under !== thing && (z === 1 || !!block(under)?.ground)
    && (t.b[z] ?? AIR) === AIR;
}

/** The plot at (x, y), or -1. A plot is there only while someone owns it: an unowned entry is a free slot, not land. */
export function plotAt(is: Island, x: number, y: number): number {
  return is.plots.findIndex((p) => p.owner && x >= p.x && y >= p.y && x < p.x + LIMITS.plotSize && y < p.y + LIMITS.plotSize);
}

/** Shared land: every tile that is not on a plot. */
export const isShared = (is: Island, x: number, y: number) => plotAt(is, x, y) < 0;

/**
 * Why the 6 by 6 square with its top-left at (x, y) cannot become a home. A home takes flat, empty grass on no plot, at any
 * height: a flat hilltop will do. Homes keep a tile of shared land between them, corners included.
 */
export function siteDeny(is: Island, x: number, y: number): 'taken' | 'near' | 'site' | null {
  const S = LIMITS.plotSize;
  let why: 'site' | null = null;
  let level = -1;
  for (let ty = y; ty < y + S; ty++) for (let tx = x; tx < x + S; tx++) {
    if (plotAt(is, tx, ty) >= 0) return 'taken';
    const t = at(is, tx, ty);
    if (!t || t.i || isWater(t) || t.b.includes(AIR) || top(t) !== 'grass' || (level >= 0 && t.b.length !== level)) why = 'site';
    else level = t.b.length;
  }
  if (why) return why;
  for (let ty = y - 1; ty <= y + S; ty++) for (let tx = x - 1; tx <= x + S; tx++) if (plotAt(is, tx, ty) >= 0) return 'near';
  return null;
}

/**
 * The tiles of the 6 by 6 square at (x, y) that are not yet flat, empty grass at the height most of it is at: what to clear,
 * build up or dig down before it can be a home. Null when it never can be: it is on or beside a home, or off the grid.
 */
export function siteWork(is: Island, x: number, y: number): [number, number][] | null {
  const S = LIMITS.plotSize;
  for (let ty = y - 1; ty <= y + S; ty++) for (let tx = x - 1; tx <= x + S; tx++) if (plotAt(is, tx, ty) >= 0) return null;
  const tiles: [number, number, Tile][] = [];
  const count = new Map<number, number>();
  for (let ty = y; ty < y + S; ty++) for (let tx = x; tx < x + S; tx++) {
    const t = at(is, tx, ty);
    if (!t) return null;
    tiles.push([tx, ty, t]);
    if (!isWater(t)) count.set(t.b.length, (count.get(t.b.length) ?? 0) + 1);
  }
  const level = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1;
  return tiles.filter(([, , t]) => t.i || isWater(t) || t.b.includes(AIR) || top(t) !== 'grass' || t.b.length !== level).map(([tx, ty]) => [tx, ty]);
}

/** The square that takes in (x, y) with the least left to do to make it a home, when that is at most `most` tiles. */
export function siteToDo(is: Island, x: number, y: number, most: number): { at: [number, number]; work: [number, number][] } | null {
  let best: { at: [number, number]; work: [number, number][] } | null = null;
  const order = [2, 3, 1, 4, 0, 5];
  for (const oy of order) for (const ox of order) {
    const work = siteWork(is, x - ox, y - oy);
    if (work && work.length <= most && (!best || work.length < best.work.length)) best = { at: [x - ox, y - oy], work };
  }
  return best;
}

/** A square for a home that takes in (x, y), as near its middle as the land allows, or null. */
export function siteNear(is: Island, x: number, y: number): [number, number] | null {
  const order = [2, 3, 1, 4, 0, 5];
  for (const oy of order) for (const ox of order) if (!siteDeny(is, x - ox, y - oy)) return [x - ox, y - oy];
  return null;
}

/** Building rights at (x, y) on the island, or anywhere in plot `room`'s room. */
export function canBuildAt(is: Island, x: number, y: number, fp: string, room = -1): boolean {
  if (room >= 0) {
    const r = is.plots[room];
    return !!r.owner && (r.owner.fp === fp || r.friends.includes(fp));
  }
  const p = plotAt(is, x, y);
  if (p < 0) return true;
  const plot = is.plots[p];
  return plot.owner!.fp === fp || plot.friends.includes(fp);
}

/** Water within two tiles of land, bridges included, where people can swim. The open sea further out is too deep. */
export function shallow(is: Island, x: number, y: number): boolean {
  const t = at(is, x, y);
  if (!t || !isWater(t)) return false;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const n = at(is, x + dx, y + dy);
    if (n && !isWater(n)) return true;
  }
  return false;
}

export function walkable(t: Tile | undefined): boolean {
  if (!t || isWater(t) || headroom(t) < room()) return false;
  return !t.i || !!item(t.i)?.walk;
}

/** Where someone on a tile's ground stands: the top of its ground part, or 0 in the water. */
export const ground = (t: Tile) => (isWater(t) ? 0 : height(t));
/** Free levels from z up to the next block over it; Infinity with nothing above. A laid path below counts as ground. */
export function roomAbove(t: Tile, z: number) {
  let k = Math.max(z, run(t));
  while (t.b[k] === AIR) k++;
  return k < t.b.length ? k - z : Infinity;
}
/**
 * Can someone stand on a tile at level z: on its ground, or on top of a part over a gap (a roof, a balcony, an arch)
 * with two blocks of room above it? Things stand on the ground only, so only the ground can have one in the way.
 */
export function standsAt(t: Tile, z: number) {
  if (z === height(t)) return walkable(t);
  return z > run(t) && z <= t.b.length && t.b[z - 1] !== AIR && roomAbove(t, z) >= room();
}
/**
 * Would a change to a tile get in the way of people on it at levels zs: a block at level k, where they stand or have their
 * head; the tile's thing, which they stand in on the ground; or all of it, when it turns to water. The block under
 * someone's feet is not in their way: taken out, they fall.
 */
export const inTheWay = (t: Tile, zs: number[], k: number | 'thing' | 'all') =>
  zs.some((z) => k === 'all' || (k === 'thing' ? z === height(t) : k >= z && k <= z + 1));
/** The levels people can stand at on a tile, lowest first. */
export function floors(t: Tile): number[] {
  const out = walkable(t) ? [height(t)] : [];
  for (let z = run(t) + 2; z <= t.b.length; z++) if (standsAt(t, z)) out.push(z);
  return out;
}

export const canStep = (a: Tile, b: Tile) => walkable(b) && Math.abs(height(a) - height(b)) <= 1;

/** Nobody steps onto a one-way tile against its arrow. */
export const withArrow = (b: Tile, dx: number, dy: number) => {
  const d = b.i ? item(b.i)?.dir : undefined;
  return !d || d[0] !== -dx || d[1] !== -dy;
};

/** Switches and open gates count as the item they are a state of. */
export const base = (name: string) => item(name)?.of ?? name;

export type Deny = 'out' | 'water' | 'full' | 'item' | 'bridge' | 'locked' | 'unknown' | 'fixed' | 'bottom' | 'empty' | 'occupied' | 'wall'
  | 'edge' | 'room-water' | 'high' | 'laid' | 'air' | 'low' | 'hang' | 'filled' | 'lean';

/** Which way a wall runs through (x, y) at the height of its top: 'x', 'y', or null when it is not between two wall blocks. */
export function wallLine(is: Island, x: number, y: number): 'x' | 'y' | null {
  const t = at(is, x, y);
  if (!t) return null;
  const wall = (dx: number, dy: number) => !!block(at(is, x + dx, y + dy)?.b[height(t)] ?? '')?.wall;
  return wall(1, 0) && wall(-1, 0) ? 'x' : wall(0, 1) && wall(0, -1) ? 'y' : null;
}

/**
 * Why `thing` cannot go on (x, y), or null when it can. A block goes at level z (by default on top of the whole column): on
 * what is under it, or in the air, holding on to a block beside, above or below it. A thing stands on the ground part, with
 * room above it. Plot rights and occupancy are checked by the caller.
 */
export function placeDeny(is: Island, x: number, y: number, thing: string, z?: number, stack = false): Deny | null {
  const t = at(is, x, y);
  if (!t) return 'out';
  const b = block(thing);
  const it = item(thing);
  if (!b && !it && thing !== WATER) return 'unknown';
  if (it && (it.fixed || it.of || (it.unlock && !is.unlocked.includes(it.unlock)))) return 'locked';
  if (b?.unlock && !is.unlocked.includes(b.unlock)) return 'locked';
  const n = run(t), lvl = z ?? (it ? n : t.b.length);
  if (thing === WATER) {
    if (t.i) return 'item';
    if (!is.plots.length) return 'room-water'; // gridOf gives a room no plots
    return isWater(t) ? 'empty' : t.b.length > 1 ? 'high' : null;
  }
  // a block fills water, except in the outer ring: the sea around the island stays
  const edge = x === 0 || y === 0 || x === is.w - 1 || y === is.w - 1;
  if (isWater(t)) return lvl > 0 ? 'water' : !b ? 'water' : edge && !b.onWater ? 'edge' : null;
  if (block(t.b[0])?.onWater) return 'bridge';
  if (it) {
    if (t.i) return 'item';
    if (lvl > n) return 'hang'; // things stand on the ground, not on top of an overhang
    if (headroom(t) < room(thing)) return 'low';
    // a ladder leans on a block beside it at least two levels up, where a step would not do
    if (it.climb && !DIRS.some(([dx, dy]) => (at(is, x + dx, y + dy)?.b.length ?? 0) >= height(t) + 2)) return 'lean';
    return it.inWall && !wallLine(is, x, y) ? 'wall' : null;
  }
  if (b!.onWater) return 'water';
  if (!stack && swaps(t, thing, lvl)) return null;
  if (lvl >= LIMITS.stack) return 'full';
  if (laid(t) && (lvl === n || lvl === n - 1)) return 'laid'; // a block on it would lift the path out of the ground
  if (solidAt(t, lvl)) return 'filled';
  if (t.i && lvl < height(t) + room(t.i)) return 'item'; // a thing keeps its room
  const holds = solidAt(t, lvl - 1) || solidAt(t, lvl + 1)
    || DIRS.some(([dx, dy]) => solidAt(at(is, x + dx, y + dy), lvl));
  return holds ? null : 'air';
}

/**
 * Why the thing on (x, y) cannot be removed, or null. With a level, that block; without, the top thing: the item, else the
 * top block. Water stays: a land tile keeps its bottom block, and nothing under a thing is taken from under it.
 */
export function removeDeny(is: Island, x: number, y: number, z?: number): Deny | null {
  const t = at(is, x, y);
  if (!t) return 'out';
  if (z === undefined) {
    if (t.i) return item(t.i)?.fixed ? 'fixed' : null;
    z = t.b.length - 1;
  }
  if (isWater(t) || z >= t.b.length || t.b[z] === AIR) return 'empty';
  if (z === 0) return t.b.length === 1 && block(t.b[0])?.onWater ? null : 'bottom';
  if (t.i && z < run(t)) return 'item';
  return null;
}

/**
 * Applies a place that placeDeny allowed, at level z (by default on top). `stack` puts a block there even where it would
 * paint the ground (an undone remove). Gaps under a block in the air fill with AIR. A tree is planted on `day`, if given.
 */
export function place(is: Island, x: number, y: number, thing: string, z?: number, stack = false, day?: number) {
  const t = at(is, x, y)!;
  if (thing === WATER) t.b = [];
  else if (!block(thing)) {
    t.i = thing;
    if (thing === 'tree' && day !== undefined) t.p = day;
    else delete t.p;
  } else {
    const lvl = z ?? t.b.length;
    if (!stack && swaps(t, thing, lvl)) t.b[lvl - 1] = thing;
    else {
      while (t.b.length < lvl) t.b.push(AIR);
      t.b[lvl] = thing;
    }
  }
}

/** Removes a block (at level z, else the top thing) and returns its name. A block taken from the middle leaves a gap. */
export function remove(is: Island, x: number, y: number, z?: number): string {
  const t = at(is, x, y)!;
  if (z === undefined && t.i) {
    const name = t.i;
    delete t.i;
    delete t.p;
    return name;
  }
  const k = z ?? t.b.length - 1;
  const name = t.b[k];
  t.b[k] = AIR;
  while (t.b.length && t.b[t.b.length - 1] === AIR) t.b.pop();
  return name;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export type XYZ = [number, number, number];

/**
 * Shortest path from a to b, as the steps after a: a tile and the level stood at. A level left out is the tile's ground.
 * People step up or down one level, from floor to floor; swim through shallow water from ground at most one level up, a
 * step in water counting as three, so a walk keeps to land unless swimming is much shorter; climb a ladder to any floor
 * beside it; and jump down further than a level, which counts as ten, so they only do it when there is no other way
 * down. `blocked` tiles (other characters) cannot be the destination. With `seat`, b is a seat: the walk ends by stepping
 * onto it. Null: no way.
 */
export function findPath(
  is: Island, a: readonly number[], b: readonly number[],
  opts: { blocked?: (x: number, y: number, z: number) => boolean; seat?: boolean } = {},
): XYZ[] | null {
  const end = at(is, b[0], b[1]);
  const start = at(is, a[0], a[1]);
  if (!end || !start) return null;
  const az = a[2] ?? ground(start), bz = b[2] ?? ground(end);
  if (a[0] === b[0] && a[1] === b[1] && az === bz) return [];
  const endOk = opts.seat ? !!end.i && !!item(end.i)?.seat && bz === height(end) : standsAt(end, bz) || (bz === 0 && shallow(is, b[0], b[1]));
  if (!endOk || opts.blocked?.(b[0], b[1], bz)) return null;
  // the cheapest way first: places wait in a list for each cost. A place is a tile and a level, keyed level * N + tile
  const N = is.w * is.w;
  const cost = new Map<number, number>(), prev = new Map<number, number>();
  const startK = az * N + a[1] * is.w + a[0];
  const endK = bz * N + b[1] * is.w + b[0];
  cost.set(startK, 0);
  const lists: number[][] = [[startK]];
  for (let d = 0; d < lists.length; d++) {
    for (const cur of lists[d] ?? []) {
      if (cost.get(cur) !== d) continue; // reached more cheaply since
      if (cur === endK) {
        const path: XYZ[] = [];
        for (let k = endK; k !== startK; k = prev.get(k)!) path.push([k % N % is.w, ((k % N) / is.w) | 0, Math.floor(k / N)]);
        return path.reverse();
      }
      const ci = cur % N, cz = Math.floor(cur / N), cx = ci % is.w, cy = (ci / is.w) | 0;
      const ct = is.tiles[ci];
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx, ny = cy + dy;
        const nt = at(is, nx, ny);
        if (!nt) continue;
        const ni = ny * is.w + nx;
        const go = (nz: number, step: number) => {
          const k = nz * N + ni, nd = d + step;
          const c = cost.get(k);
          if (c !== undefined && c <= nd) return;
          cost.set(k, nd);
          prev.set(k, cur);
          (lists[nd] ??= []).push(k);
        };
        // the start may be a seat (standing up); a seat is only entered as the last step of a sit
        if (ni === endK % N && opts.seat) {
          if (Math.abs(cz - bz) <= 1) go(bz, 1);
          continue;
        }
        if (isWater(nt)) {
          if (cz <= 1 && shallow(is, nx, ny)) go(0, SWIM_COST);
          continue;
        }
        for (const nz of floors(nt)) {
          if (nz === height(nt) && !withArrow(nt, dx, dy)) continue;
          const kind = stepKind(ct, cz, nt, nz);
          if (kind) go(nz, kind === 'ladder' ? Math.abs(nz - cz) : stepCost[kind]);
        }
      }
    }
  }
  return null;
}

/** A jump down further than a level counts as this many steps, so walks only do it when there is no other way down. */
const FALL_COST = 10;
const climbs = (t: Tile) => !!t.i && !!item(t.i)?.climb;
/**
 * How a step from level az on tile a to level bz on the tile beside it goes, or null when it cannot: a level up or down;
 * any height up or down a ladder, from or to the ladder's ground, with room over the ladder all the way; or a jump down,
 * with room over where it lands all the way up. A jump is a fall: every browser shows it as one.
 */
export function stepKind(a: Tile, az: number, b: Tile, bz: number): 'step' | 'ladder' | 'fall' | null {
  const dz = bz - az;
  if (Math.abs(dz) <= 1) return 'step';
  const [low, lz] = dz > 0 ? [a, az] : [b, bz];
  if (climbs(low) && lz === height(low) && roomAbove(low, lz) >= Math.abs(dz) + room()) return 'ladder';
  return dz < 0 && roomAbove(b, bz) >= -dz + room() ? 'fall' : null;
}
const stepCost = { step: 1, fall: FALL_COST } as const;

// ---------- generation ----------

/** mulberry32: small, fast, and the same everywhere for the same seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise: seeded random values on a grid `cell` tiles apart, blended smoothly in between. Gives 0 to 1. */
function noise(r: () => number, w: number, cell: number) {
  const n = Math.ceil(w / cell) + 2;
  const g = Array.from({ length: n * n }, r);
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const fx = x / cell, fy = y / cell, ix = Math.floor(fx), iy = Math.floor(fy), sx = s(fx - ix), sy = s(fy - iy);
    const v = (i: number, j: number) => g[j * n + i];
    const top = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * sx;
    const bottom = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * sx;
    return top + (bottom - top) * sy;
  };
}

/** Steps to the nearest tile where `from` holds, counting diagonal steps as one; -1 where none is reachable. */
function distances(w: number, from: (i: number) => boolean): Int32Array {
  const d = new Int32Array(w * w).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < w * w; i++) if (from(i)) { d[i] = 0; queue.push(i); }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % w, y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy, ni = ny * w + nx;
      if (nx < 0 || ny < 0 || nx >= w || ny >= w || d[ni] >= 0) continue;
      d[ni] = d[i] + 1;
      queue.push(ni);
    }
  }
  return d;
}

/** Lowers (sign 1) or raises (sign -1) every tile not held until each is within one level of its neighbours, diagonals too. */
function settle(w: number, v: Int32Array, held: Uint8Array, sign: 1 | -1) {
  for (let changed = true, pass = 0; changed; pass++) {
    changed = false;
    for (let k = 0; k < w * w; k++) {
      const i = pass % 2 ? w * w - 1 - k : k; // sweeping both ways in turn, a change crosses the grid in one pass
      if (held[i]) continue;
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= w) continue;
        const n = v[ny * w + nx] + sign;
        if (sign * (v[i] - n) > 0) { v[i] = n; changed = true; }
      }
    }
  }
}

/** Every tile there is a way to from `from`, walking and swimming as players do: each tile's step back towards it, or -1. */
function flood(is: Island, from: [number, number], ignoreItems = false): Int32Array {
  const w = is.w, prev = new Int32Array(w * w).fill(-1), start = from[1] * w + from[0];
  prev[start] = start;
  const queue = [start];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], ct = is.tiles[i], x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy, nt = at(is, nx, ny), ni = ny * w + nx;
      if (!nt || prev[ni] >= 0) continue;
      const ok = isWater(nt) ? height(ct) <= 1 && shallow(is, nx, ny) : ignoreItems ? Math.abs(height(ct) - height(nt)) <= 1 : canStep(ct, nt);
      if (ok) { prev[ni] = i; queue.push(ni); }
    }
  }
  return prev;
}

// Per size: how the land lies (the seed picks one: a single island of a few lobes, two or three islands, or many small
// ones), how much land there is (as the radius of one round island), and how many flat hilltops, ponds, rivers and little
// islands with a chest it gets.
type Layout = 'one' | 'two' | 'three' | 'many';
const LAYOUT: Record<Size, { layouts: Layout[]; radius: number; tops: number; ponds: number; rivers: number; islets: number }> = {
  small: { layouts: ['one'], radius: 14, tops: 0, ponds: 1, rivers: 0, islets: 0 },
  medium: { layouts: ['one', 'two'], radius: 20.5, tops: 1, ponds: 1, rivers: 1, islets: 0 },
  large: { layouts: ['one', 'two', 'three'], radius: 25, tops: 2, ponds: 1, rivers: 1, islets: 1 },
  huge: { layouts: ['one', 'three', 'many'], radius: 38, tops: 3, ponds: 2, rivers: 2, islets: 2 },
};
const ISLANDS: Record<Layout, number> = { one: 1, two: 2, three: 3, many: 6 };
const ISLET = 2; // a little island's radius in tiles
// how near other land comes to a little island's middle: its own land reaches ISLET out, both have shallow water
// two tiles out, so at 8 a tile of deep water lies between (every walk changes the distance by at most one a step)
const ISLET_GAP = 8;
const SWIM_COST = 3; // a step through water counts as this many on land, so walks keep to land when they can
const BRIDGE_MAX = 14; // the longest bridge the generator builds to join an island to the rest

/**
 * A new island from a seed: the same seed and size always give the same island. One island of a few lobes, or a group of
 * islands a swim or a bridge apart, with coves, beaches and a stretch of rocky shore; land that rolls in terraces one level
 * at a time; a flat patch for each home here and there, some up on the hills, with paths to a little plaza with the notice
 * board; flat hilltops; ponds, and rivers from them to the sea with a bridge each; woods, meadows, rocks, bushes and reeds;
 * and little islands with a chest, out of reach.
 */
export function generate(seed: number, size: Size, name: string, id: string): Island {
  const r = rng(seed);
  // a try where something does not fit (the homes, the little islands, a way to every home) goes on with the next numbers
  for (let tries = 0; tries < 60; tries++) {
    const is = tryIsland(r, size, name, id, tries >= 30);
    if (is) return is;
  }
  throw new Error(`no ${size} island fits seed ${seed}`); // never seen: the generator checks run it over many seeds
}

function tryIsland(r: () => number, size: Size, name: string, id: string, plain: boolean): Island | null {
  const w = SIZES[size].grid;
  const c = w / 2;
  const L = LAYOUT[size];
  const S = LIMITS.plotSize;
  const N = w * w;
  const idx = (x: number, y: number) => y * w + x;
  const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < w;
  const pick = <T,>(list: T[]) => list[Math.floor(r() * list.length)];

  // the land: wobbly round lobes, overlapping into one island, or a channel apart. After many tries: one plain island.
  type Lobe = { x: number; y: number; r: number; k: number[][] };
  const lobe = (x: number, y: number, rad: number): Lobe => ({ x, y, r: rad, k: [9, 5].map((n) => Array.from({ length: n }, () => r() * 2 - 1)) });
  const fits = (x: number, y: number, rad: number) => x - rad >= 3 && y - rad >= 3 && x + rad <= w - 3 && y + rad <= w - 3;
  const layout = plain ? 'one' : pick(L.layouts);
  const lobes: Lobe[] = [];
  if (layout === 'one') {
    const R = L.radius * (plain ? 1 : 0.8);
    lobes.push(lobe(c + (r() - 0.5) * 3, c + (r() - 0.5) * 3, R));
    const more = plain ? 0 : 2 + Math.floor(r() * 2);
    for (let k = 0; k < 40 && lobes.length <= more; k++) {
      const a = r() * 2 * Math.PI, d = R * (0.45 + 0.3 * r()), rad = R * (0.4 + 0.25 * r());
      const x = lobes[0].x + Math.cos(a) * d, y = lobes[0].y + Math.sin(a) * d;
      if (fits(x, y, rad)) lobes.push(lobe(x, y, rad));
    }
  } else {
    const rad = L.radius / Math.sqrt(ISLANDS[layout]);
    lobes.push(lobe(c + (r() - 0.5) * w * 0.3, c + (r() - 0.5) * w * 0.3, rad * (0.95 + 0.2 * r())));
    for (let k = 0; k < 300 && lobes.length < ISLANDS[layout]; k++) {
      // beside one already there, a channel of one to four tiles away
      const base = pick(lobes), a = r() * 2 * Math.PI, rr = rad * (0.75 + 0.35 * r());
      const d = base.r + rr + 1 + r() * 3;
      const x = base.x + Math.cos(a) * d, y = base.y + Math.sin(a) * d;
      if (fits(x, y, rr) && lobes.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + rr + 1)) lobes.push(lobe(x, y, rr));
    }
  }
  const wave = (k: number[], a: number) => {
    const f = ((a + Math.PI) / (2 * Math.PI)) * k.length, i = Math.floor(f) % k.length, t = f - Math.floor(f);
    return k[i] * (1 - t) + k[(i + 1) % k.length] * t;
  };
  const inLobe = (o: Lobe, x: number, y: number) => {
    const a = Math.atan2(y - o.y, x - o.x);
    return Math.hypot(x - o.x, y - o.y) <= o.r * (1 + 0.08 * wave(o.k[0], a) + 0.12 * wave(o.k[1], a));
  };

  // little islands out at sea, chosen before the coast: land keeps ISLET_GAP tiles from each, curving into a bay where it
  // would come nearer, so they are out of swimming reach
  const isles: [number, number][] = [];
  for (let k = 0; k < L.islets; k++) {
    const spots: [number, number][] = [];
    for (let y = ISLET + 2; y < w - ISLET - 2; y++) for (let x = ISLET + 2; x < w - ISLET - 2; x++) {
      if (lobes.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r * 1.1 + 4)
        && isles.every(([ix, iy]) => Math.max(Math.abs(ix - x), Math.abs(iy - y)) >= 2 * ISLET + 6)) spots.push([x, y]);
    }
    if (!spots.length) return null;
    isles.push(pick(spots));
  }
  const nearIsle = (x: number, y: number) => isles.some(([ix, iy]) => Math.max(Math.abs(ix - x), Math.abs(iy - y)) < ISLET_GAP);
  const land = new Uint8Array(N);
  for (let y = 2; y < w - 2; y++) for (let x = 2; x < w - 2; x++) {
    land[idx(x, y)] = lobes.some((o) => inLobe(o, x + 0.5, y + 0.5)) && !nearIsle(x, y) ? 1 : 0;
  }
  // the pieces of land: crumbs of under 16 tiles go back to the sea; the biggest piece gets the notice board
  const piece = new Int32Array(N).fill(-1);
  let main = -1, mainSize = 0;
  for (let i0 = 0; i0 < N; i0++) {
    if (!land[i0] || piece[i0] >= 0) continue;
    const cells = [i0];
    piece[i0] = i0;
    for (let q = 0; q < cells.length; q++) for (const [dx, dy] of DIRS) {
      const x = (cells[q] % w) + dx, y = ((cells[q] / w) | 0) + dy;
      if (inGrid(x, y) && land[idx(x, y)] && piece[idx(x, y)] < 0) { piece[idx(x, y)] = i0; cells.push(idx(x, y)); }
    }
    if (cells.length < 16) for (const i of cells) land[i] = 0;
    else if (cells.length > mainSize) [main, mainSize] = [i0, cells.length];
  }
  const shore = distances(w, (i) => !land[i]); // steps to the sea

  // heights from smooth noise, in terraces
  const fA = noise(r, w, 7 + w / 12), fB = noise(r, w, (7 + w / 12) / 2);
  const roll = (x: number, y: number) => (fA(x, y) * 2 + fB(x, y)) / 3;
  const h0 = new Int32Array(N);
  for (let i = 0; i < N; i++) if (land[i]) h0[i] = 1 + Math.floor(Math.max(0, roll(i % w, (i / w) | 0) - 0.45) * 8);

  // flat squares, each at one level: a little plaza for the notice board, a patch for each home, and hilltops. A square's
  // level is at most its distance to the sea, and two squares differ by at most their distance apart, so the land between
  // can always slope one level a step.
  type Flat = { x: number; y: number; s: number; l: number };
  const flats: Flat[] = [];
  const square = (x: number, y: number, s: number) => {
    let near = Infinity;
    const hs: number[] = [];
    for (let ty = y; ty < y + s; ty++) for (let tx = x; tx < x + s; tx++) {
      if (!inGrid(tx, ty) || !land[idx(tx, ty)]) return null;
      near = Math.min(near, shore[idx(tx, ty)]);
      hs.push(h0[idx(tx, ty)]);
    }
    return { shore: near, mid: hs.sort((a, b) => a - b)[hs.length >> 1], piece: piece[idx(x, y)] };
  };
  // the ponds' squares count too, at level -1: a home at level l keeps more than l steps off, so the slope down from it
  // ends before the water
  const pools: Flat[] = [];
  const apart = (x: number, y: number, s: number, l: number, gap: number) => [...flats, ...pools].every((f) => {
    const d = Math.max(f.x - (x + s - 1), x - (f.x + f.s - 1), f.y - (y + s - 1), y - (f.y + f.s - 1)); // steps between them
    return d >= gap + 1 && d >= Math.abs(f.l - l);
  });
  const homeSquares: { x: number; y: number; shore: number; mid: number }[] = [];
  for (let y = 0; y <= w - S; y++) for (let x = 0; x <= w - S; x++) {
    const q = square(x, y, S);
    if (q) homeSquares.push({ x, y, ...q });
  }
  // a little green, 7 by 7, near the middle of the biggest piece, where players arrive: a plaza round the notice board
  let mx = 0, my = 0;
  for (let i = 0; i < N; i++) if (land[i] && piece[i] === main) { mx += i % w; my += (i / w) | 0; }
  [mx, my] = [mx / mainSize, my / mainSize];
  let green: Flat | null = null, best = Infinity;
  for (let y = 0; y < w - 6; y++) for (let x = 0; x < w - 6; x++) {
    const q = square(x, y, 7);
    if (!q || q.piece !== main || q.shore < 2) continue;
    const score = Math.hypot(x + 3 - mx, y + 3 - my) + r() * 4;
    if (score < best) [green, best] = [{ x, y, s: 7, l: 1 }, score];
  }
  if (!green) return null;
  flats.push(green);
  const [bx, by] = [green.x + 3, green.y + 3];
  // the ponds: as far inland as there is room, clear of the flats, and far apart. Kept before the homes, or the homes take
  // every spot on a small island; a home that then does not fit gets the room back, and the ponds are looked for again after
  // the homes. Where a whole pond does not fit, a little one of 3 by 3 tiles
  const RAD = size === 'huge' ? 2.8 : 2.2;
  const dig = () => {
    for (let k = pools.length; k < L.ponds; k++) {
      let pool: Flat | null = null;
      best = -Infinity;
      for (const ps of [2 * Math.floor(RAD) + 1, 3]) {
        for (let y = 0; y <= w - ps; y++) for (let x = 0; x <= w - ps; x++) {
          const q = square(x, y, ps);
          if (!q || q.shore < 2 || !apart(x, y, ps, -1, 1) || pools.some((o) => Math.hypot(o.x - x, o.y - y) <= 12)) continue;
          const score = 2 * q.shore + r() * 4;
          if (score > best) [pool, best] = [{ x, y, s: ps, l: -1 }, score];
        }
        if (pool) break;
      }
      if (!pool) return;
      pools.push(pool);
    }
  };
  dig();
  // the homes: the first half round the green at its level, the rest further off at the level of the land, up on the
  // hills. The hilltops go in between: they need a square well inland, and the homes further off fit round them
  const gap = size === 'small' || plain ? 1 : 2, minShore = size === 'small' || plain ? 1 : 2, spread = size === 'small' ? 2 : w / 5;
  const homes: Flat[] = [];
  const near = Math.ceil(SIZES[size].homes / 2);
  const placeHome = (k: number) => {
    let home: Flat | null = null;
    best = Infinity;
    for (const q of homeSquares) {
      const l = k < near ? 1 : Math.max(1, Math.min(q.shore, q.mid));
      if (q.shore < minShore || !apart(q.x, q.y, S, l, gap)) continue;
      const score = Math.hypot(q.x + S / 2 - bx, q.y + S / 2 - by) + r() * spread;
      if (score < best) [home, best] = [{ x: q.x, y: q.y, s: S, l }, score];
    }
    if (!home && pools.length) { pools.length = 0; return placeHome(k); }
    if (home) { flats.push(home); homes.push(home); }
    return !!home;
  };
  for (let k = 0; k < near; k++) if (!placeHome(k)) return null;
  // hilltops a level above the land around them, as high as the sea lets them
  const tops: Flat[] = [];
  for (let k = 0; k < L.tops; k++) {
    let top: Flat | null = null;
    best = -Infinity;
    for (const q of homeSquares) {
      const l = Math.min(q.shore, Math.max(2, q.mid + 1));
      if (q.shore < 3 || !apart(q.x, q.y, S, l, 2)) continue;
      if (l + r() > best) [top, best] = [{ x: q.x, y: q.y, s: S, l }, l + r()];
    }
    if (!top && pools.length) { pools.length = 0; k--; continue; }
    if (!top && !plain) return null;
    if (top) { flats.push(top); tops.push(top); }
  }
  for (let k = near; k < SIZES[size].homes; k++) if (!placeHome(k)) return null;
  dig();
  const held = new Uint8Array(N), level = new Int32Array(N);
  for (const f of flats) for (let y = f.y; y < f.y + f.s; y++) for (let x = f.x; x < f.x + f.s; x++) { held[idx(x, y)] = 1; level[idx(x, y)] = f.l; }
  // how high the flats make the land around them: water goes only where this is below 0, out of their way
  const lift = new Int32Array(N).fill(-99);
  for (let i = 0; i < N; i++) if (held[i]) lift[i] = level[i];
  settle(w, lift, held, -1);

  // ponds, and a river from a pond to the sea, at sea level: water has no height
  const fresh = new Uint8Array(N);
  const ponds: [number, number][] = pools.map((o) => [o.x + (o.s >> 1), o.y + (o.s >> 1)]);
  pools.forEach(({ s }, k) => {
    const [px, py] = ponds[k], rad = s === 3 ? 1.5 : RAD;
    for (let y = py - 3; y <= py + 3; y++) for (let x = px - 3; x <= px + 3; x++) if (Math.hypot(x - px, y - py) <= rad) fresh[idx(x, y)] = 1;
  });
  const rivers: [number, number][][] = [];
  const meander = noise(r, w, 5);
  for (let k = 0; k < L.rivers && k < ponds.length; k++) {
    // the cheapest way to the sea through low land, winding with the noise, round the flats
    const cost = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
    const open: number[] = [];
    for (let i = 0; i < N; i++) if (fresh[i] && Math.hypot((i % w) - ponds[k][0], ((i / w) | 0) - ponds[k][1]) < 4) { cost[i] = 0; open.push(i); }
    let end = -1;
    while (open.length) {
      let bi = 0;
      for (let j = 1; j < open.length; j++) if (cost[open[j]] < cost[open[bi]]) bi = j;
      const i = open.splice(bi, 1)[0], x = i % w, y = (i / w) | 0;
      if (!land[i]) { end = i; break; }
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy, ni = idx(nx, ny);
        if (!inGrid(nx, ny) || lift[ni] >= 0) continue;
        const nc = cost[i] + 1 + 14 * meander(nx, ny) ** 2 + 2 * h0[ni]; // winding through the low parts of the noise
        if (nc < cost[ni]) { cost[ni] = nc; prev[ni] = i; open.push(ni); }
      }
    }
    if (end < 0) continue;
    const path: [number, number][] = [];
    for (let i = prev[end]; i >= 0 && !fresh[i]; i = prev[i]) path.push([i % w, (i / w) | 0]);
    if (!path.length) continue; // the pond opens straight into the sea
    for (const [x, y] of path) {
      fresh[idx(x, y)] = 1;
      if (w >= 64) for (const [dx, dy] of [[1, 0], [0, 1]]) if (land[idx(x + dx, y + dy)] && lift[idx(x + dx, y + dy)] < 0) fresh[idx(x + dx, y + dy)] = 1; // two wide
    }
    rivers.push(path.reverse());
  }

  // the heights: water at 0, the flats at their level, beaches one to three tiles wide at 1, and the rest from the noise,
  // lowered and raised until no step is more than a level
  const beachW = noise(r, w, 6);
  const beach = (i: number) => shore[i] <= 1 + Math.floor(beachW(i % w, (i / w) | 0) * 3);
  const water = (i: number) => !land[i] || !!fresh[i];
  const h = new Int32Array(N);
  const fixed = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    fixed[i] = water(i) || held[i] ? 1 : 0;
    h[i] = water(i) ? 0 : held[i] ? level[i] : beach(i) ? 1 : h0[i];
  }
  settle(w, h, fixed, 1);
  for (let i = 0; i < N; i++) if (!fixed[i]) h[i] = Math.max(h[i], lift[i]);

  // the tiles: sand on beaches, stone on the rocky stretch of shore, grass on stone on the hills, and grass on every flat
  const rocky = r() * 2 * Math.PI;
  const isRocky = (x: number, y: number) => {
    const a = Math.atan2(y - c, x - c);
    return Math.abs(Math.atan2(Math.sin(a - rocky), Math.cos(a - rocky))) < 0.35;
  };
  const tiles: Tile[] = [];
  for (let i = 0; i < N; i++) {
    const x = i % w, y = (i / w) | 0;
    if (!h[i]) { tiles.push({ b: [] }); continue; }
    const ground = held[i] ? 'grass' : shore[i] <= 2 && isRocky(x, y) ? 'stone' : h[i] === 1 && beach(i) ? 'sand' : 'grass';
    tiles.push({ b: h[i] === 1 ? [ground] : [...Array(h[i] - 1).fill('stone'), 'grass'] });
  }
  const is: Island = { id, name, size, w, tiles, plots: [], progress: {}, unlocked: [], bags: {} };
  for (const f of homes) is.plots.push({ x: f.x, y: f.y, friends: [], pet: null, room: newRoom() });

  // a bridge over each river, near its middle, from bank to bank
  const bridges: [number, number][] = [];
  const lay = (span: [number, number][]) => { for (const [x, y] of span) at(is, x, y)!.b = ['bridge']; bridges.push(span[0]); };
  for (const path of rivers) {
    const order = path.map((_, k) => k).sort((a, b) => Math.abs(a - path.length / 2) - Math.abs(b - path.length / 2));
    const span = (k: number) => {
      const [x, y] = path[k];
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        let a = 0, b = 0;
        while (a < 3 && isWater(at(is, x - (a + 1) * dx, y - (a + 1) * dy) ?? { b: ['x'] })) a++;
        while (b < 3 && isWater(at(is, x + (b + 1) * dx, y + (b + 1) * dy) ?? { b: ['x'] })) b++;
        const ends = [at(is, x - (a + 1) * dx, y - (a + 1) * dy), at(is, x + (b + 1) * dx, y + (b + 1) * dy)];
        if (ends.every((t) => t && !isWater(t) && height(t) === 1)) {
          return Array.from({ length: a + b + 1 }, (_, j) => [x + (j - a) * dx, y + (j - a) * dy] as [number, number]);
        }
      }
      return null;
    };
    for (const k of order) {
      const sp = span(k);
      if (sp) { lay(sp); break; }
    }
  }
  // land there is no way to yet, swimming included, gets the shortest straight bridge from land there is a way to
  for (;;) {
    const seen = flood(is, [bx, by]);
    if (!land.some((on, i) => on && seen[i] < 0)) break;
    let span: [number, number][] | null = null;
    for (let i = 0; i < N; i++) {
      if (seen[i] < 0 || !land[i] || h[i] !== 1 || is.tiles[i].b[0] === 'bridge') continue;
      for (const [dx, dy] of DIRS) {
        const run: [number, number][] = [];
        let x = i % w + dx, y = ((i / w) | 0) + dy;
        while (run.length <= BRIDGE_MAX && inGrid(x, y) && isWater(at(is, x, y)!)) { run.push([x, y]); x += dx; y += dy; }
        if (run.length && (!span || run.length < span.length) && inGrid(x, y) && land[idx(x, y)] && seen[idx(x, y)] < 0 && h[idx(x, y)] === 1) span = run;
      }
    }
    if (!span) return null;
    lay(span);
  }

  // footpaths from the edge of the green to each home, laid into the grass and sand on the way
  for (const f of homes) {
    for (const [x, y] of findPath(is, [bx, by], [f.x + 2, f.y + 2]) ?? []) {
      const t = at(is, x, y)!;
      if (!held[idx(x, y)] && !isWater(t) && (top(t) === 'grass' || top(t) === 'sand')) t.b.push('path');
    }
  }
  for (let y = by - 1; y <= by + 1; y++) for (let x = bx - 1; x <= bx + 1; x++) if (top(at(is, x, y)!) !== 'path') at(is, x, y)!.b.push('path');
  at(is, bx, by)!.i = 'board';

  // the little islands: sand round grass, a tree, and a chest in the middle
  for (const [ix, iy] of isles) {
    for (let y = iy - ISLET; y <= iy + ISLET; y++) for (let x = ix - ISLET; x <= ix + ISLET; x++) {
      const d = Math.hypot(x - ix, y - iy);
      if (d <= ISLET + 0.3) at(is, x, y)!.b = [d > ISLET - 0.8 ? 'sand' : 'grass'];
    }
    at(is, ix, iy)!.i = 'chest';
    const [tx, ty] = pick([[ix - 1, iy], [ix + 1, iy], [ix, iy - 1], [ix, iy + 1]]);
    at(is, tx, ty)!.i = 'tree';
  }

  // woods and meadows where the noise says so, a few of each elsewhere, rocks on stone, reeds by fresh water
  const wood = noise(r, w, 6), meadow = noise(r, w, 5);
  const byFresh = (x: number, y: number) => DIRS.some(([dx, dy]) => !!fresh[idx(x + dx, y + dy)] && isWater(at(is, x + dx, y + dy)!));
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const t = at(is, x, y)!;
    if (!land[idx(x, y)] || isWater(t) || t.i || held[idx(x, y)] || t.b[0] === 'bridge' || top(t) === 'path') continue;
    const ground = top(t), roll = r();
    if (ground === 'stone') { if (roll < 0.22) t.i = 'rock'; continue; }
    if (byFresh(x, y)) { if (roll < 0.35) t.i = 'reeds'; continue; } // on a sandy bank too
    if (ground === 'sand') { if (roll < 0.02) t.i = 'rock'; continue; }
    // the chance of each, one after the other: a roll below the first gives a tree, below the next a bush, and so on
    const chances: [string, number][] = [
      ['tree', wood(x, y) > 0.62 ? 0.32 : 0.04], ['bush', wood(x, y) > 0.52 ? 0.08 : 0.005],
      ['flower', meadow(x, y) > 0.63 ? 0.28 : 0.04], ['rock', height(t) >= 3 ? 0.04 : 0.003],
    ];
    let sum = 0;
    for (const [thing, p] of chances) if (roll < (sum += p)) { t.i = thing; break; }
  }
  // no wood shuts anyone out: what stands on the way to a home, a hilltop or a bridge is cleared
  const free = flood(is, [bx, by], true);
  for (const [x, y] of [...[...homes, ...tops].map((f) => [f.x + 2, f.y + 2]), ...bridges]) {
    for (let i = free[idx(x, y)]; i >= 0 && i !== idx(bx, by); i = free[i]) {
      const t = is.tiles[i];
      if (t.i && !item(t.i)?.walk) delete t.i;
    }
  }
  // and the little islands stay out of reach
  const seen = flood(is, [bx, by]);
  for (const [ix, iy] of isles) for (let y = iy - ISLET; y <= iy + ISLET; y++) for (let x = ix - ISLET; x <= ix + ISLET; x++) if (seen[idx(x, y)] >= 0) return null;
  // the patches for homes and the hilltops are nearly flat, not quite: a bump, a dip, a rock, a bush or a flower or two to
  // tidy away first, so a home starts with a little work on the land
  for (const f of [...homes, ...tops]) {
    for (let n = 2 + Math.floor(r() * 3), tries = 0; n > 0 && tries < 40; tries++) {
      const x = f.x + Math.floor(r() * f.s), y = f.y + Math.floor(r() * f.s), t = at(is, x, y)!;
      // only among tiles at the patch's level, a laid path included, so no slope gets steeper than a step; and never in
      // the middle, where the footpath leads
      if (t.i || (x === f.x + 2 && y === f.y + 2) || [[0, 0], ...DIRS].some(([dx, dy]) => { const u = at(is, x + dx, y + dy)!; return isWater(u) || height(u) !== f.l; })) continue;
      n--;
      const what = pick(['bump', 'bump', 'dip', 'rock', 'bush', 'flower']);
      if (what === 'bump') t.b.push('grass');
      else if (what === 'dip' && t.b.length > 1) t.b.splice(-2, 2, 'grass');
      else t.i = what === 'dip' ? 'rock' : what; // no dip in a patch at the sea's level: it would be water
    }
  }
  return is;
}

/** The notice board's tile. */
export function boardAt(is: Island): [number, number] {
  const i = is.tiles.findIndex((t) => t.i === 'board');
  return [i % is.w, (i / is.w) | 0];
}

/** The free walkable tile nearest to `near` (the notice board unless given), for players to arrive on. */
export function spawnTile(is: Island, taken: (x: number, y: number) => boolean, near = boardAt(is)): [number, number] {
  const [bx, by] = near;
  for (let r = 0; r < is.w; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = bx + dx, y = by + dy;
      if (walkable(at(is, x, y)) && !taken(x, y)) return [x, y];
    }
  }
  return [bx, by + 1];
}
