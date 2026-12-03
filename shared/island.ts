// The island, its generation and every game rule about tiles. Server and browser both use
// these functions, so a rule exists once. Each rule has a test in tests/unit/island.test.ts.

import { block, item, LIMITS, SIZES, WATER, type Size } from './content.ts';

export interface Tile {
  b: string[]; // block names, bottom first; empty means water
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

export const height = (t: Tile) => t.b.length;
export const isWater = (t: Tile) => t.b.length === 0;
export const top = (t: Tile) => t.b[t.b.length - 1];

export function plotAt(is: Island, x: number, y: number): number {
  return is.plots.findIndex((p) => x >= p.x && y >= p.y && x < p.x + LIMITS.plotSize && y < p.y + LIMITS.plotSize);
}

/** A claimed plot's tiles are not shared land; free plot sites are. */
export function isShared(is: Island, x: number, y: number): boolean {
  const p = plotAt(is, x, y);
  return p < 0 || !is.plots[p].owner;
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
  return !plot.owner || plot.owner.fp === fp || plot.friends.includes(fp);
}

export function walkable(t: Tile | undefined): boolean {
  if (!t || isWater(t)) return false;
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
  | 'edge' | 'room-water' | 'high';

/** Which way a wall runs through (x, y) at the height of its top: 'x', 'y', or null when it is not between two wall blocks. */
export function wallLine(is: Island, x: number, y: number): 'x' | 'y' | null {
  const t = at(is, x, y);
  if (!t) return null;
  const wall = (dx: number, dy: number) => !!block(at(is, x + dx, y + dy)?.b[height(t)] ?? '')?.wall;
  return wall(1, 0) && wall(-1, 0) ? 'x' : wall(0, 1) && wall(0, -1) ? 'y' : null;
}

/** Why `thing` cannot go on (x, y), or null when it can. Plot rights and occupancy are checked by the caller. */
export function placeDeny(is: Island, x: number, y: number, thing: string): Deny | null {
  const t = at(is, x, y);
  if (!t) return 'out';
  const b = block(thing);
  const it = item(thing);
  if (!b && !it && thing !== WATER) return 'unknown';
  if (it && (it.fixed || it.of || (it.unlock && !is.unlocked.includes(it.unlock)))) return 'locked';
  if (t.i) return 'item';
  if (thing === WATER) {
    if (!is.plots.length) return 'room-water'; // gridOf gives a room no plots
    return isWater(t) ? 'empty' : height(t) > 1 ? 'high' : null;
  }
  // a block fills water, except in the outer ring: the sea around the island stays
  const edge = x === 0 || y === 0 || x === is.w - 1 || y === is.w - 1;
  if (isWater(t)) return !b ? 'water' : edge && !b.onWater ? 'edge' : null;
  if (block(top(t))?.onWater) return 'bridge';
  if (b) return b.onWater ? 'water' : height(t) >= LIMITS.stack ? 'full' : null;
  if (it?.inWall && !wallLine(is, x, y)) return 'wall';
  return null;
}

/** Why the top thing on (x, y) cannot be removed, or null. Water stays: a land tile keeps its bottom block. */
export function removeDeny(is: Island, x: number, y: number): Deny | null {
  const t = at(is, x, y);
  if (!t) return 'out';
  if (t.i) return item(t.i)?.fixed ? 'fixed' : null;
  if (isWater(t)) return 'empty';
  if (height(t) === 1 && !block(top(t))?.onWater) return 'bottom';
  return null;
}

/** Applies a place that placeDeny allowed. */
export function place(is: Island, x: number, y: number, thing: string) {
  const t = at(is, x, y)!;
  if (thing === WATER) t.b = [];
  else if (block(thing)) t.b.push(thing);
  else t.i = thing;
}

/** Removes the top thing and returns its name. */
export function remove(is: Island, x: number, y: number): string {
  const t = at(is, x, y)!;
  if (t.i) {
    const name = t.i;
    delete t.i;
    return name;
  }
  return t.b.pop()!;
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

  // six plot sites, two rows of three around a central street with the notice board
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

  // flat plot sites and a path street with the notice board in the middle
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
