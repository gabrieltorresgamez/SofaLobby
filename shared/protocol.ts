// Every message between browser and server. JSON over one WebSocket at /ws.
//
// Browser → server. The first message must be create, load or join; nothing else is accepted before it.
//   create  {key, char, name, size}         start a new island; the sender becomes its host
//   load    {key, char, save}               start an island from a save file; the sender becomes its host
//   join    {key, char, code}               join a running island by its code
//   walk    {x, y}                          walk to a tile
//   sit     {x, y}                          walk to a sofa or bench and sit on it
//   place   {x, y, thing}                   put a block or item on a tile
//   remove  {x, y}                          take the top block or item off a tile
//   undo    {}                              take back the sender's own last place or remove
//   chat    {text, mode, to?}               mode: say (within 8 tiles), shout (everyone), whisper (to one player id)
//   typing  {on}                            show or hide the typing bubble
//   act     {kind}                          wave or dance
//   char    {char}                          change name, looks or motto
//   claim   {plot}                          claim a free plot site as home
//   rights  {id, on}                        plot owner grants or removes building rights for a player
//   adopt   {}                              adopt the pet at the notice board
//   kick    {id} / ban {id}                 host only
//   nobuild {id, on}                        host only: switch building off or on for a player
//   free    {plot}                          host only: free a plot
//   hand    {plot, id}                      host only: hand a plot to a player (lost key)
//   relink  {}                              host only: replace the island link
//   save    {}                              host only: ask for the save file
//
// Server → browser. The server stamps the sender on everything it passes on.
//   welcome {you, code, host, island, players}   the whole island once; after that only changes
//   fail    {reason, cap?}                        joining failed or the player was removed; the socket closes
//   joined  {player} / left {id}
//   player  {player}                              a player's looks, flags or idle state changed
//   moved   {id, x, y, sit}                       each browser animates the walk itself
//   tile    {x, y, tile, by}                      a tile changed
//   chat    {from, name, text, mode, to?}         only sent to players who can hear it
//   typing  {id, on} / act {id, kind}
//   plots   {plots}
//   requests {progress, unlocked, done?}          done = a request that just finished
//   deny    {reason, x?, y?, name?}               an action was refused; reason says why
//   save    {save} / autosave {save}              to the host only
//   code    {code}                                the new island link, to everyone
//   host    {}                                    you are the host (after a reconnect)

import { COLOURS, HATS, LIMITS, SIZES, SKIN_TONES, type Size } from './content.ts';
import type { Island, Plot, Tile } from './island.ts';

export interface Char { name: string; skin: number; colour: string; hat: string; motto: string }

export interface PlayerView extends Char {
  id: string;
  fp: string; // key fingerprint on this island, to match plots; differs on every island
  x: number;
  y: number;
  sit: boolean;
  idle: boolean;
  host: boolean;
  noBuild: boolean;
}

export type ClientMsg =
  | { type: 'create'; key: string; char: Char; name: string; size: Size }
  | { type: 'load'; key: string; char: Char; save: unknown }
  | { type: 'join'; key: string; char: Char; code: string }
  | { type: 'walk' | 'sit' | 'remove'; x: number; y: number }
  | { type: 'place'; x: number; y: number; thing: string }
  | { type: 'undo' | 'adopt' | 'relink' | 'save' }
  | { type: 'chat'; text: string; mode: 'say' | 'shout' | 'whisper'; to?: string }
  | { type: 'typing'; on: boolean }
  | { type: 'act'; kind: 'wave' | 'dance' }
  | { type: 'char'; char: Char }
  | { type: 'claim' | 'free'; plot: number }
  | { type: 'rights' | 'nobuild'; id: string; on: boolean }
  | { type: 'kick' | 'ban'; id: string }
  | { type: 'hand'; plot: number; id: string };

export type ServerMsg =
  | { type: 'welcome'; you: string; code: string; host: boolean; island: Island; players: PlayerView[] }
  | { type: 'fail'; reason: FailReason; cap?: number; detail?: string }
  | { type: 'joined' | 'player'; player: PlayerView }
  | { type: 'left'; id: string }
  | { type: 'moved'; id: string; x: number; y: number; sit: boolean }
  | { type: 'tile'; x: number; y: number; tile: Tile; by: string }
  | { type: 'chat'; from: string; name: string; text: string; mode: 'say' | 'shout' | 'whisper'; to?: string }
  | { type: 'typing'; id: string; on: boolean }
  | { type: 'act'; id: string; kind: 'wave' | 'dance' }
  | { type: 'plots'; plots: Plot[] }
  | { type: 'requests'; progress: Record<string, number>; unlocked: string[]; done?: string }
  | { type: 'deny'; reason: string; x?: number; y?: number; name?: string }
  | { type: 'save' | 'autosave'; save: unknown }
  | { type: 'code'; code: string }
  | { type: 'host' };

export type FailReason = 'invalid' | 'closed' | 'full' | 'removed' | 'name' | 'save' | 'busy' | 'elsewhere';

const KEY_RE = /^[0-9a-f]{64}$/;
export const CODE_RE = /^[A-Za-z0-9_-]{22}$/;
const ID_RE = /^[0-9a-f]{8}$/;
export const MAX_SMALL = 2048; // bytes for every message except load
export const MAX_LOAD = 600_000;

/** Removes control characters and surrounding space, so labels and bubbles stay one clean line. */
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim();

type V = (v: unknown) => boolean;
const str = (max: number, min = 0): V => (v) => typeof v === 'string' && clean(v).length >= min && v.length <= max * 2 && clean(v).length <= max;
const int = (min: number, max: number): V => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const bool: V = (v) => typeof v === 'boolean';
const re = (r: RegExp): V => (v) => typeof v === 'string' && r.test(v);
const oneOf = (list: () => readonly string[]): V => (v) => typeof v === 'string' && list().includes(v);
const obj: V = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const coord = int(0, 255);

const validChar: V = (v) => {
  if (!obj(v)) return false;
  const c = v as Record<string, unknown>;
  return str(LIMITS.name, 1)(c.name) && int(0, SKIN_TONES.length - 1)(c.skin)
    && oneOf(() => COLOURS.map((x) => x.name))(c.colour) && oneOf(() => HATS.map((h) => h.name))(c.hat)
    && str(LIMITS.motto)(c.motto);
};

const SHAPES: Record<string, Record<string, V>> = {
  create: { key: re(KEY_RE), char: validChar, name: str(LIMITS.islandName, 1), size: oneOf(() => Object.keys(SIZES)) },
  load: { key: re(KEY_RE), char: validChar, save: obj },
  join: { key: re(KEY_RE), char: validChar, code: re(CODE_RE) },
  walk: { x: coord, y: coord },
  sit: { x: coord, y: coord },
  remove: { x: coord, y: coord },
  place: { x: coord, y: coord, thing: str(32, 1) },
  undo: {}, adopt: {}, relink: {}, save: {},
  chat: { text: str(LIMITS.chat, 1), mode: oneOf(() => ['say', 'shout', 'whisper']) },
  typing: { on: bool },
  act: { kind: oneOf(() => ['wave', 'dance']) },
  char: { char: validChar },
  claim: { plot: int(0, LIMITS.plots - 1) },
  free: { plot: int(0, LIMITS.plots - 1) },
  rights: { id: re(ID_RE), on: bool },
  nobuild: { id: re(ID_RE), on: bool },
  kick: { id: re(ID_RE) },
  ban: { id: re(ID_RE) },
  hand: { plot: int(0, LIMITS.plots - 1), id: re(ID_RE) },
};

/**
 * Turns raw text from a socket into a known message with the right fields, or null.
 * Unknown fields are dropped, so a message cannot carry a sender or any other extra.
 */
export function parse(raw: string): ClientMsg | null {
  if (raw.length > MAX_LOAD) return null;
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!obj(m)) return null;
  const msg = m as Record<string, unknown>;
  const shape = typeof msg.type === 'string' && Object.hasOwn(SHAPES, msg.type) ? SHAPES[msg.type] : null;
  if (!shape) return null;
  if (msg.type !== 'load' && raw.length > MAX_SMALL) return null;
  const out: Record<string, unknown> = { type: msg.type };
  for (const [k, ok] of Object.entries(shape)) {
    if (!ok(msg[k])) return null;
    out[k] = typeof msg[k] === 'string' ? clean(msg[k] as string) : msg[k];
  }
  if (msg.type === 'chat' && msg.mode === 'whisper') {
    if (!re(ID_RE)(msg.to)) return null;
    out.to = msg.to;
  }
  if (out.char) out.char = cleanChar(out.char as Char);
  return out as ClientMsg;
}

const cleanChar = (c: Char): Char => ({ name: clean(c.name), skin: c.skin, colour: c.colour, hat: c.hat, motto: clean(c.motto) });
