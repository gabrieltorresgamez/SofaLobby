// The save file. It is JSON, kept by the host, and untrusted when it comes back.
//
// {
//   "game": "sofa-lobby",
//   "version": 1,
//   "island": {
//     "id": "<32 hex>",            random per island; mixes into key fingerprints
//     "name": "Sunny Isle",
//     "size": "small" | "medium" | "large",
//     "tiles": ["grass", "", "grass,stone*3|tree", ...], row by row; blocks bottom first by name, a run of the
//                                                         same block as name*count, "|" then the item; "" is water;
//                                                         "air" is a gap under an overhang, never first or last;
//                                                         a planted tree "|tree@20426": the day it was planted
//     "plots": [{ "x", "y", "owner": {"fp", "name", "motto"}?, "friends": ["<fp>"], "pet": null | {"kind", "colour"},
//                 "room": { "tiles": [8 × 8 tiles as above, never water], "door": "open" | "bell" | "locked" } } × 6],
//     "progress": { "<request id>": count },
//     "unlocked": ["fence", ...],
//     "bags": { "<fp>": { "<rare item>": count } }    rare items each player holds
//   }
// }
//
// Blocks and items are stored by name, so a save still loads after new ones are added.
// Older versions still load: UPGRADES lifts a file one version at a time, then it is checked as the current one.
// Version 1 (before rooms) gets an empty room with a doorbell on each plot. Version 2 had a yes-or-no pet (now an
// orange dog) and no bags. Version 3 wrote every block out, at most 6 to a tile; version 4 packs runs as name*count.
// Version 5 adds air: a gap in a column, under an overhang. Version 6 adds the day a player planted a tree, so it grows.
// It holds names, mottos, plots and key fingerprints. It never holds chat.

import { AIR, BAG_MAX, block, item, LIMITS, MAX_HOMES, PET_COLOURS, PETS, REQUESTS, SIZES, type Size } from './content.ts';
import { EXIT, newRoom, type DoorMode, type Island, type Plot, type Tile } from './island.ts';
import { clean } from './protocol.ts';

export const SAVE_VERSION = 6;

export interface SaveFile {
  game: 'sofa-lobby';
  version: number;
  island: Omit<Island, 'tiles' | 'w' | 'plots'> & { tiles: string[]; plots: (Omit<Plot, 'room'> & { room?: { tiles: string[]; door: DoorMode } })[] };
}

/** A tile as stored: runs of the same block packed as name*count, so a tall tower stays a short string. */
function enc(t: Tile) {
  const runs: string[] = [];
  for (let i = 0; i < t.b.length;) {
    let n = 1;
    while (t.b[i + n] === t.b[i]) n++;
    runs.push(n > 1 ? `${t.b[i]}*${n}` : t.b[i]);
    i += n;
  }
  return runs.join(',') + (t.i ? '|' + t.i : '') + (t.i === 'tree' && t.p !== undefined ? '@' + t.p : '');
}

/**
 * Each step takes an island from the version it is keyed by to the next. Steps run on untrusted data before any
 * check, so they only add what the next version needs, and leave anything odd for the checks to refuse.
 */
const UPGRADES: Record<number, (island: Record<string, unknown>) => void> = {
  1: (s) => {
    for (const p of Array.isArray(s.plots) ? s.plots : []) {
      if (p && typeof p === 'object') p.room = { tiles: newRoom().tiles.map(enc), door: 'bell' };
    }
  },
  2: (s) => {
    for (const p of Array.isArray(s.plots) ? s.plots : []) {
      if (p && typeof p === 'object' && typeof p.pet === 'boolean') p.pet = p.pet ? { kind: 'dog', colour: 'orange' } : null;
    }
    s.bags = {};
  },
  3: () => {}, // version 4 only packs runs, and reads unpacked tiles as they are
  4: () => {}, // version 5 only allows air in a column
  5: () => {}, // version 6 only adds planting days: trees from before are grown
};

/** Files from before stacks stopped at LIMITS.stack hold up to this many blocks in a tile. */
const FILE_STACK = 256;

/** One stored tile, or what is damaged about it. */
function dec(raw: unknown): Tile | string {
  if (typeof raw !== 'string' || raw.length > 4000) return 'tile';
  const [blocks, it, extra] = raw.split('|');
  if (extra !== undefined) return 'tile';
  const b: string[] = [];
  for (const run of blocks ? blocks.split(',') : []) {
    const [name, count, more] = run.split('*');
    const n = count === undefined ? 1 : /^[1-9]\d{0,2}$/.test(count) ? Number(count) : 0;
    if (!n || more !== undefined || b.length + n > FILE_STACK) return 'tile';
    for (let k = 0; k < n; k++) b.push(name);
  }
  if (b.some((n) => n !== AIR && !block(n))) return 'unknown block in a tile';
  if (b[0] === AIR || b[b.length - 1] === AIR) return 'air at the end of a tile';
  if (b.slice(0, -1).some((n) => block(n)?.onWater) || (b.length > 1 && block(b[0])!.onWater)) return 'bridge';
  // built before the limit: what is above it goes, and a gap left at the top with it
  b.length = Math.min(b.length, LIMITS.stack);
  while (b[b.length - 1] === AIR) b.pop();
  const t: Tile = { b };
  if (it !== undefined) {
    const [name, planted, more] = it.split('@');
    if (!item(name) || !b.length) return 'unknown item in a tile';
    t.i = name;
    if (planted !== undefined) {
      if (name !== 'tree' || more !== undefined || !/^\d{1,6}$/.test(planted)) return 'planting day';
      t.p = Number(planted);
    }
  }
  return t;
}

const FP = /^[0-9a-f]{64}$/;

export function toSave(is: Island): SaveFile {
  return {
    game: 'sofa-lobby',
    version: SAVE_VERSION,
    island: {
      id: is.id,
      name: is.name,
      size: is.size,
      tiles: is.tiles.map(enc),
      plots: is.plots.map((p) => ({
        ...structuredClone(p), pet: p.pet && { kind: p.pet.kind, colour: p.pet.colour }, room: { tiles: p.room.tiles.map(enc), door: p.room.door },
      })),
      progress: { ...is.progress },
      unlocked: [...is.unlocked],
      bags: structuredClone(is.bags),
    },
  };
}

/** Reads an untrusted save. Returns the island, or the reason it cannot be loaded. */
export function fromSave(data: unknown): Island | string {
  const d = data as SaveFile;
  if (!d || typeof d !== 'object' || d.game !== 'sofa-lobby') return "It isn't a Sofa Lobby save file.";
  if (!Number.isInteger(d.version) || d.version < 1 || d.version > SAVE_VERSION) {
    return typeof d.version === 'number' && d.version > SAVE_VERSION
      ? `It comes from a newer version of the game (save version ${d.version}).`
      : 'It has a save version this game does not know.';
  }
  const bad = (why: string) => `The file is damaged: ${why}.`;
  if (!d.island || typeof d.island !== 'object') return bad('no island');
  let s: SaveFile['island'];
  try {
    s = structuredClone(d.island); // upgraded on a copy: the caller's file stays as it was
  } catch {
    return bad('nested too deep'); // the copy recurses, and JSON.parse takes a nesting deep enough to overflow it
  }
  for (let v = d.version; v < SAVE_VERSION; v++) UPGRADES[v](s as unknown as Record<string, unknown>);
  if (typeof s.id !== 'string' || !/^[0-9a-f]{32}$/.test(s.id)) return bad('island id');
  // names and mottos are cleaned as typed ones are: a file brings in nothing a player could not type
  const name = typeof s.name === 'string' ? clean(s.name) : '';
  if (!name || name.length > LIMITS.islandName) return bad('island name');
  if (typeof s.size !== 'string' || !Object.hasOwn(SIZES, s.size)) return bad('island size');
  const w = SIZES[s.size as Size].grid;
  if (!Array.isArray(s.tiles) || s.tiles.length !== w * w) return bad('tile count');

  const tiles: Tile[] = [];
  for (const raw of s.tiles) {
    const t = dec(raw);
    if (typeof t === 'string') return bad(t);
    tiles.push(t);
  }
  if (tiles.filter((t) => t.i === 'board').length !== 1) return bad('notice board');
  if (tiles.some((t) => t.i === 'exit')) return bad('way out on the island');

  // an island keeps the homes it was made with: small islands made before they had four have six
  if (!Array.isArray(s.plots) || s.plots.length < SIZES[s.size as Size].homes || s.plots.length > MAX_HOMES) return bad('plots');
  const plots: Plot[] = [];
  for (const p of s.plots) {
    if (!p || typeof p !== 'object') return bad('plot');
    if (![p.x, p.y].every((v) => Number.isInteger(v) && v >= 0 && v <= w - LIMITS.plotSize)) return bad('plot position');
    if (!Array.isArray(p.friends) || p.friends.length > 50 || !p.friends.every((f) => typeof f === 'string' && FP.test(f))) return bad('plot friends');
    const pet = p.pet as unknown as Record<string, unknown> | null;
    if (pet !== null && (!pet || typeof pet !== 'object' || !PETS.some((k) => k.name === pet.kind) || !PET_COLOURS.some((c) => c.name === pet.colour))) return bad('plot pet');
    const r = p.room;
    if (!r || typeof r !== 'object' || !['open', 'bell', 'locked'].includes(r.door)) return bad('room door');
    if (!Array.isArray(r.tiles) || r.tiles.length !== LIMITS.room ** 2) return bad('room tile count');
    const rt: Tile[] = [];
    for (const raw of r.tiles) {
      const t = dec(raw);
      if (typeof t === 'string') return bad(`room ${t}`);
      if (!t.b.length || t.i === 'board') return bad('room tile');
      rt.push(t);
    }
    const exit = EXIT[1] * LIMITS.room + EXIT[0];
    if (rt.some((t, i) => (t.i === 'exit') !== (i === exit))) return bad('room way out');
    const room = { tiles: rt, door: r.door };
    const plot: Plot = { x: p.x, y: p.y, friends: [...p.friends], pet: pet && { kind: pet.kind as string, colour: pet.colour as string }, room };
    if (p.owner !== undefined) {
      const o = p.owner;
      if (!o || typeof o.fp !== 'string' || !FP.test(o.fp)) return bad('plot owner');
      const [who, motto] = [o.name, o.motto].map((v) => (typeof v === 'string' ? clean(v) : null));
      if (!who || who.length > LIMITS.name) return bad('plot owner name');
      if (motto === null || motto.length > LIMITS.motto) return bad('plot owner motto');
      plot.owner = { fp: o.fp, name: who, motto };
    }
    plots.push(plot);
  }

  const progress: Record<string, number> = {};
  if (!s.progress || typeof s.progress !== 'object' || Array.isArray(s.progress)) return bad('progress');
  for (const r of REQUESTS) {
    const v = (s.progress as Record<string, unknown>)[r.id];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 1e6) return bad('progress');
    progress[r.id] = v as number;
  }
  if (!Array.isArray(s.unlocked) || s.unlocked.length > 100 || !s.unlocked.every((u) => typeof u === 'string' && u.length <= 32)) return bad('unlocked');

  const bags: Island['bags'] = {};
  const raw = s.bags as unknown;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 500) return bad('bags');
  for (const [fp, bag] of Object.entries(raw)) {
    if (!FP.test(fp) || !bag || typeof bag !== 'object' || Array.isArray(bag)) return bad('bags');
    const clean: Record<string, number> = {};
    for (const [name, n] of Object.entries(bag as Record<string, number>)) {
      if (!item(name)?.rare || !Number.isInteger(n) || n < 1 || n > BAG_MAX) return bad('bags');
      clean[name] = n;
    }
    bags[fp] = clean;
  }

  return { id: s.id, name, size: s.size as Size, w, tiles, plots, progress, unlocked: [...new Set(s.unlocked)], bags };
}
