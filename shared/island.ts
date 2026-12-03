// The island, its generation and every game rule about tiles. Server and browser both use
// these functions, so a rule exists once. Each rule has a test in tests/unit/island.test.ts.

import { AIR, block, item, LIMITS, SIZES, WATER, type Size } from './content.ts';

export interface Tile {
  b: string[]; // block names, bottom first; empty means water. AIR marks a gap under an overhang, never at either end
  i?: string; // item on top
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

/** Why the 6 by 6 square with its top-left at (x, y) cannot become a home. A home takes flat, empty grass that is on no plot. */
export function siteDeny(is: Island, x: number, y: number): 'taken' | 'site' | null {
  const S = LIMITS.plotSize;
  let why: 'site' | null = null;
  for (let ty = y; ty < y + S; ty++) for (let tx = x; tx < x + S; tx++) {
    if (plotAt(is, tx, ty) >= 0) return 'taken';
    const t = at(is, tx, ty);
    if (!t || t.i || t.b.length !== 1 || t.b[0] !== 'grass') why = 'site';
  }
  return why;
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

export function walkable(t: Tile | undefined): boolean {
  if (!t || isWater(t) || headroom(t) < room()) return false;
  return !t.i || !!item(t.i)?.walk;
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
  | 'edge' | 'room-water' | 'high' | 'laid' | 'air' | 'low' | 'hang' | 'filled';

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
 * paint the ground (an undone remove). Gaps under a block in the air fill with AIR.
 */
export function place(is: Island, x: number, y: number, thing: string, z?: number, stack = false) {
  const t = at(is, x, y)!;
  if (thing === WATER) t.b = [];
  else if (!block(thing)) t.i = thing;
  else {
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
    return name;
  }
  const k = z ?? t.b.length - 1;
  const name = t.b[k];
  t.b[k] = AIR;
  while (t.b.length && t.b[t.b.length - 1] === AIR) t.b.pop();
  return name;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * Shortest path from a to b, as the tiles after a. `blocked` tiles (other characters) cannot be
 * the destination. When `seat` is set, b may be a seat item: the walk ends by stepping onto it.
 * Returns null when there is no way.
 */
export function findPath(
  is: Island, a: [number, number], b: [number, number],
  opts: { blocked?: (x: number, y: number) => boolean; seat?: boolean } = {},
): [number, number][] | null {
  const end = at(is, b[0], b[1]);
  const start = at(is, a[0], a[1]);
  if (!end || !start) return null;
  if (a[0] === b[0] && a[1] === b[1]) return [];
  const endOk = opts.seat ? !!end.i && !!item(end.i)?.seat : walkable(end);
  if (!endOk || opts.blocked?.(b[0], b[1])) return null;
  const prev = new Int32Array(is.w * is.w).fill(-1);
  const startI = a[1] * is.w + a[0];
  const endI = b[1] * is.w + b[0];
  prev[startI] = startI;
  const queue = [startI];
  for (let q = 0; q < queue.length; q++) {
    const cur = queue[q];
    const cx = cur % is.w, cy = (cur / is.w) | 0;
    const ct = is.tiles[cur];
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      const nt = at(is, nx, ny);
      const ni = ny * is.w + nx;
      if (!nt || prev[ni] >= 0) continue;
      // the start may be a seat (standing up); a seat is only entered as the last step of a sit
      const ok = (ni === endI && opts.seat ? Math.abs(height(ct) - height(nt)) <= 1 : canStep(ct, nt)) && withArrow(nt, dx, dy);
      if (!ok) continue;
      prev[ni] = cur;
      if (ni === endI) {
        const path: [number, number][] = [];
        for (let i = endI; i !== startI; i = prev[i]) path.push([i % is.w, (i / is.w) | 0]);
        return path.reverse();
      }
      queue.push(ni);
    }
  }
  return null;
}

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

// Plot layout per size: column gap and row gap between the 2×3 plot sites around the centre.
const LAYOUT: Record<Size, { colGap: number; rowGap: number; radius: number }> = {
  small: { colGap: 1, rowGap: 3, radius: 13.6 },
  medium: { colGap: 3, rowGap: 5, radius: 20.5 },
  large: { colGap: 5, rowGap: 7, radius: 28 },
};

export function generate(seed: number, size: Size, name: string, id: string): Island {
  const w = SIZES[size].grid;
  const r = rng(seed);
  const c = w / 2;
  const { colGap, rowGap, radius } = LAYOUT[size];
  const S = LIMITS.plotSize;

  // low-res noise wobbles the coast so the island is rounded but not a circle
  const wob = Array.from({ length: 16 }, () => r() * 2 - 1);
  const coast = (x: number, y: number) => {
    const a = Math.atan2(y - c, x - c);
    const f = ((a + Math.PI) / (2 * Math.PI)) * 16;
    const i = Math.floor(f) % 16, j = (i + 1) % 16, k = f - Math.floor(f);
    return radius + (wob[i] * (1 - k) + wob[j] * k) * 1.6;
  };

  const tiles: Tile[] = [];
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const edge = coast(x + 0.5, y + 0.5);
      tiles.push(d > edge ? { b: [] } : { b: [d > edge - 2 ? 'sand' : 'grass'] });
    }
  }
  const is: Island = { id, name, size, w, tiles, plots: [], progress: {}, unlocked: [], bags: {} };

  // six flat, empty patches of grass in two rows around a street with the notice board: good spots for homes.
  // They are also the six plot slots, unowned until a player makes a home, which can be on any flat, empty grass.
  const rowW = 3 * S + 2 * colGap;
  const x0 = Math.round(c - rowW / 2);
  const y0 = Math.round(c - rowGap / 2) - S;
  for (const row of [0, 1]) {
    for (const col of [0, 1, 2]) {
      is.plots.push({ x: x0 + col * (S + colGap), y: y0 + row * (S + rowGap), friends: [], pet: null, room: newRoom() });
    }
  }
  const protectedTile = (x: number, y: number, m: number) =>
    (x >= x0 - m && x < x0 + rowW + m && y >= y0 - m && y < y0 + 2 * S + rowGap + m);

  const landTiles = () => {
    const out: [number, number][] = [];
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      if (!protectedTile(x, y, 2) && top(tiles[y * w + x]) === 'grass') out.push([x, y]);
    }
    return out;
  };
  const pick = (list: [number, number][]) => list[Math.floor(r() * list.length)];

  // one or two hills; Chebyshev distance keeps neighbours within one level so they stay walkable
  const hills = 1 + Math.floor(r() * 2);
  for (let h = 0; h < hills; h++) {
    const spot = pick(landTiles());
    if (!spot) break;
    const peak = 3 + Math.floor(r() * 2);
    for (let y = spot[1] - peak; y <= spot[1] + peak; y++) {
      for (let x = spot[0] - peak; x <= spot[0] + peak; x++) {
        const t = at(is, x, y);
        if (!t || top(t) !== 'grass' || protectedTile(x, y, 1)) continue;
        const hgt = Math.max(1, peak - Math.max(Math.abs(x - spot[0]), Math.abs(y - spot[1])));
        if (hgt > height(t)) t.b = [...Array(hgt - 1).fill('stone'), 'grass'];
      }
    }
  }

  // a pond on flat grass
  const flat = landTiles().filter(([x, y]) => {
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const t = at(is, x + dx, y + dy);
      if (!t || height(t) !== 1 || top(t) !== 'grass') return false;
    }
    return true;
  });
  const pond = pick(flat);
  if (pond) {
    for (let y = pond[1] - 2; y <= pond[1] + 2; y++) for (let x = pond[0] - 2; x <= pond[0] + 2; x++) {
      if (Math.hypot(x - pond[0], y - pond[1]) <= 2.2) at(is, x, y)!.b = [];
    }
  }

  // the flat patches and a path street with the notice board in the middle
  for (const p of is.plots) for (let y = p.y; y < p.y + S; y++) for (let x = p.x; x < p.x + S; x++) at(is, x, y)!.b = ['grass'];
  for (let y = y0 + S; y < y0 + S + rowGap; y++) for (let x = x0; x < x0 + rowW; x++) at(is, x, y)!.b = ['grass'];
  const cx = Math.floor(c), cy = y0 + S + Math.floor(rowGap / 2);
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) at(is, x, y)!.b = ['path'];
  at(is, cx, cy)!.i = 'board';

  // trees and white flowers on grass outside the plots and the street
  for (const [x, y] of landTiles()) {
    const t = at(is, x, y)!;
    if (isWater(t) || t.i) continue;
    const roll = r();
    if (roll < 0.07) t.i = 'tree';
    else if (roll < 0.11) t.i = 'flower';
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
