// The save file. It is JSON, kept by the host, and untrusted when it comes back.
//
// {
//   "game": "sofa-lobby",
//   "version": 1,
//   "island": {
//     "id": "<32 hex>",            random per island; mixes into key fingerprints
//     "name": "Sunny Isle",
//     "size": "small" | "medium" | "large",
//     "tiles": ["grass", "", "grass,stone|tree", ...],   row by row; blocks bottom first by name,
//                                                         "|" then the item; "" is water
//     "plots": [{ "x", "y", "owner": {"fp", "name", "motto"}?, "friends": ["<fp>"], "pet": false } × 6],
//     "progress": { "<request id>": count },
//     "unlocked": ["fence", ...]
//   }
// }
//
// Blocks and items are stored by name, so a save still loads after new ones are added.
// It holds names, mottos, plots and key fingerprints. It never holds chat.

import { block, item, LIMITS, REQUESTS, SIZES, type Size } from './content.ts';
import type { Island, Plot, Tile } from './island.ts';

export const SAVE_VERSION = 1;

export interface SaveFile {
  game: 'sofa-lobby';
  version: number;
  island: Omit<Island, 'tiles' | 'w'> & { tiles: string[] };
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
      tiles: is.tiles.map((t) => t.b.join(',') + (t.i ? '|' + t.i : '')),
      plots: is.plots.map((p) => structuredClone(p)),
      progress: { ...is.progress },
      unlocked: [...is.unlocked],
    },
  };
}

/** Reads an untrusted save. Returns the island, or the reason it cannot be loaded. */
export function fromSave(data: unknown): Island | string {
  const d = data as SaveFile;
  if (!d || typeof d !== 'object' || d.game !== 'sofa-lobby') return "It isn't a Sofa Lobby save file.";
  if (d.version !== SAVE_VERSION) {
    return typeof d.version === 'number' && d.version > SAVE_VERSION
      ? `It comes from a newer version of the game (save version ${d.version}).`
      : 'It has a save version this game does not know.';
  }
  const s = d.island;
  const bad = (why: string) => `The file is damaged: ${why}.`;
  if (!s || typeof s !== 'object') return bad('no island');
  if (typeof s.id !== 'string' || !/^[0-9a-f]{32}$/.test(s.id)) return bad('island id');
  if (typeof s.name !== 'string' || !s.name.trim() || s.name.length > LIMITS.islandName) return bad('island name');
  if (typeof s.size !== 'string' || !Object.hasOwn(SIZES, s.size)) return bad('island size');
  const w = SIZES[s.size as Size].grid;
  if (!Array.isArray(s.tiles) || s.tiles.length !== w * w) return bad('tile count');

  const tiles: Tile[] = [];
  for (const raw of s.tiles) {
    if (typeof raw !== 'string' || raw.length > 200) return bad('tile');
    const [blocks, it, extra] = raw.split('|');
    const b = blocks ? blocks.split(',') : [];
    if (extra !== undefined || b.length > LIMITS.stack) return bad('tile');
    if (b.some((n) => !block(n))) return bad(`unknown block in a tile`);
    if (b.slice(0, -1).some((n) => block(n)!.onWater) || (b.length > 1 && block(b[0])!.onWater)) return bad('bridge');
    const t: Tile = { b };
    if (it !== undefined) {
      if (!item(it) || !b.length) return bad('unknown item in a tile');
      t.i = it;
    }
    tiles.push(t);
  }
  if (tiles.filter((t) => t.i === 'board').length !== 1) return bad('notice board');

  if (!Array.isArray(s.plots) || s.plots.length !== LIMITS.plots) return bad('plots');
  const plots: Plot[] = [];
  for (const p of s.plots) {
    if (!p || typeof p !== 'object') return bad('plot');
    if (![p.x, p.y].every((v) => Number.isInteger(v) && v >= 0 && v <= w - LIMITS.plotSize)) return bad('plot position');
    if (!Array.isArray(p.friends) || p.friends.length > 50 || !p.friends.every((f) => typeof f === 'string' && FP.test(f))) return bad('plot friends');
    if (typeof p.pet !== 'boolean') return bad('plot pet');
    const plot: Plot = { x: p.x, y: p.y, friends: [...p.friends], pet: p.pet };
    if (p.owner !== undefined) {
      const o = p.owner;
      if (!o || typeof o.fp !== 'string' || !FP.test(o.fp)) return bad('plot owner');
      if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > LIMITS.name) return bad('plot owner name');
      if (typeof o.motto !== 'string' || o.motto.length > LIMITS.motto) return bad('plot owner motto');
      plot.owner = { fp: o.fp, name: o.name, motto: o.motto };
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

  return { id: s.id, name: s.name.trim(), size: s.size as Size, w, tiles, plots, progress, unlocked: [...new Set(s.unlocked)] };
}
