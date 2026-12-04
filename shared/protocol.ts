// Every message between browser and server. JSON over one WebSocket at /ws.
//
// Browser → server. The first message must be create, load or join; nothing else is accepted before it.
//   create  {key, char, name, size}         start a new island; the sender becomes its host
//   load    {key, char, save}               start an island from a save file; the sender becomes its host
//   join    {key, char, code}               join a running island by its code
//   walk    {x, y, z?}                      walk to a tile (on the island, or in the room the sender is in), at level z:
//                                           up on a roof; none: the tile's ground
//   sit     {x, y}                          walk to a sofa or bench and sit on it
//   place   {x, y, thing}                   put a block or item on a tile
//   remove  {x, y}                          take the top block or item off a tile
//   enter   {x, y}                          go through the door at (x, y), standing next to it, into its plot's room
//   exit    {}                              leave a room by its way out, standing next to it
//   answer  {id, on}                        someone in a room opens the door to a player who rang (on), or not
//   door    {mode}                          plot owner: open, bell or locked
//   out     {id}                            plot owner: send a player out of their room
//   undo    {}                              take back the sender's own last place or remove
//   chat    {text, mode, to?}               mode: say (within 8 tiles, or the same room), shout (everyone), whisper (to one player id)
//   typing  {on}                            show or hide the typing bubble
//   act     {kind}                          wave or dance
//   char    {char}                          change name, looks or motto
//   claim   {x, y}                          make a home: the 6 by 6 square of flat, empty grass with its top-left at (x, y)
//   free    {plot}                          give up a plot: its owner, or the host
//   rights  {id, on}                        plot owner grants or removes building rights for a player
//   adopt   {kind, colour}                  adopt a pet at the notice board
//   use     {x, y}                          flip the switch at (x, y), standing next to it
//   offer   {id, give, want}                offer a player a trade of rare items; either may be "" (a gift, or a wish)
//   deal    {id, on, give, want}            accept (on) or turn down the offer from player id; an accept names the terms it saw
//   kick    {id} / ban {id}                 host only
//   nobuild {id, on}                        host only: switch building off or on for a player
//   hand    {plot, id}                      host only: hand a plot to a player (lost key)
//   relink  {}                              host only: replace the island link
//   save    {}                              host only: ask for the save file
//   weather {city}                          host only: the island's weather follows this city ("" turns it off)
//   sun     {on}                            host only: the time of day follows the sun in that city, not each player's clock
//
// Server → browser. The server stamps the sender on everything it passes on.
//   welcome {you, code, host, island, players, villager, weather, sun}   the whole island once, without the rooms' contents or anyone's
//                                                 bag (bags come with each player); after that only changes
//
//   A room is private to the players in it: only they get its tiles, its tile changes and where everyone in it
//   stands. The others see someone go through a door (moved with x 0, y 0), nothing more.
//   fail    {reason, cap?}                        joining failed or the player was removed; the socket closes
//   joined  {player} / left {id}
//   player  {player}                              a player's looks, flags or idle state changed
//   moved   {id, x, y, z, sit, room, jump?, fall?} each browser animates the walk itself; room -1 is the island;
//                                                 z: the level stood at; jump: on to the next teleporter, not walked;
//                                                 fall: the floor went from under them, and they tumble down
//   room    {room, tiles, players}                to a player coming into a room: its tiles and who is where in it
//   tile    {x, y, room, tile, by}                a tile changed, on the island (room -1) or in a room
//   ring    {id, name, on}                        to the players in a room: someone rang (on), or the ring is over
//   chat    {from, name, text, mode, to?}         only sent to players who can hear it
//   typing  {id, on} / act {id, kind}
//   plots   {plots}                               owners, friends, pets and doors; rooms' tiles are left empty
//   requests {progress, unlocked, done?}          done = a request that just finished
//   deny    {reason, x?, y?, name?}               an action was refused; reason says why
//   save    {save} / autosave {save}              to the host only
//   code    {code}                                the new island link, to everyone
//   host    {}                                    you are the host (after a reconnect)
//   villager {villager}                           a visiting villager came, moved, counted progress, or left (null)
//   gift    {item, from}                          a villager gave you a rare item
//   offer   {from, give, want}                    a player offers you a trade
//   traded  {with, got, gave}                     a trade went through
//   weather {kind, rainbow?}                      clear, clouds, fog, rain, snow or storm; null when off. rainbow: rain has just cleared
//   weather-city {city, sun}                      to the host only: the city the weather follows ("" when off), and whether the sun does
//   sun     {part}                                the part of the day in the host's city; null: each player's own clock

import { COLOURS, HATS, LIMITS, MAX_HOMES, PET_COLOURS, PETS, RARES, SIZES, SKIN_TONES, type Size } from './content.ts';
import type { DoorMode, Island, Plot, Tile } from './island.ts';
import type { Part } from './palette.ts';

export interface Char { name: string; skin: number; colour: string; hat: string; motto: string }

export interface PlayerView extends Char {
  id: string;
  fp: string; // key fingerprint on this island, to match plots; differs on every island
  x: number;
  y: number;
  z: number; // the level they stand at: the tile's ground, or a floor up on a roof
  sit: boolean;
  idle: boolean;
  host: boolean;
  noBuild: boolean;
  room: number; // -1 on the island, else the plot whose room they are in
  bag: Record<string, number>; // rare items held, for trading
}

/** A visiting villager, wandering shared land with one ask for the island. */
export interface Villager { name: string; x: number; y: number; ask: string; n: number }

export type ClientMsg =
  | { type: 'create'; key: string; char: Char; name: string; size: Size; seed?: number } // seed: the island the host saw in the preview
  | { type: 'load'; key: string; char: Char; save: unknown }
  | { type: 'join'; key: string; char: Char; code: string }
  | { type: 'walk'; x: number; y: number; z?: number }
  | { type: 'sit' | 'enter' | 'use'; x: number; y: number }
  // z: the level of the block (none: the top thing); a placed block goes there, in the air if it holds on to a neighbour
  | { type: 'remove'; x: number; y: number; z?: number }
  | { type: 'place'; x: number; y: number; thing: string; z?: number }
  | { type: 'undo' | 'relink' | 'save' | 'exit' }
  | { type: 'adopt'; kind: string; colour: string }
  | { type: 'chat'; text: string; mode: 'say' | 'shout' | 'whisper'; to?: string }
  | { type: 'typing'; on: boolean }
  | { type: 'act'; kind: 'wave' | 'dance' }
  | { type: 'char'; char: Char }
  | { type: 'claim'; x: number; y: number }
  | { type: 'free'; plot: number }
  | { type: 'rights' | 'nobuild' | 'answer'; id: string; on: boolean }
  | { type: 'kick' | 'ban' | 'out'; id: string }
  | { type: 'door'; mode: DoorMode }
  | { type: 'hand'; plot: number; id: string }
  | { type: 'offer'; id: string; give: string; want: string }
  | { type: 'deal'; id: string; on: boolean; give: string; want: string }
  | { type: 'weather'; city: string }
  | { type: 'sun'; on: boolean };

export type ServerMsg =
  | { type: 'welcome'; you: string; code: string; host: boolean; island: Island; players: PlayerView[]; villager: Villager | null; weather: string | null; rainbow?: boolean; sun: Part | null }
  | { type: 'fail'; reason: FailReason; cap?: number; detail?: string }
  | { type: 'joined' | 'player'; player: PlayerView }
  | { type: 'left'; id: string }
  | { type: 'moved'; id: string; x: number; y: number; z: number; sit: boolean; room: number; jump?: boolean; fall?: boolean }
  | { type: 'room'; room: number; tiles: Tile[]; players: PlayerView[] }
  | { type: 'tile'; x: number; y: number; room: number; tile: Tile; by: string }
  | { type: 'ring'; id: string; name: string; on: boolean }
  | { type: 'chat'; from: string; name: string; text: string; mode: 'say' | 'shout' | 'whisper'; to?: string }
  | { type: 'typing'; id: string; on: boolean }
  | { type: 'act'; id: string; kind: 'wave' | 'dance' }
  | { type: 'plots'; plots: Plot[] }
  | { type: 'requests'; progress: Record<string, number>; unlocked: string[]; done?: string }
  | { type: 'deny'; reason: string; x?: number; y?: number; name?: string }
  | { type: 'save' | 'autosave'; save: unknown }
  | { type: 'code'; code: string }
  | { type: 'host' }
  | { type: 'villager'; villager: Villager | null }
  | { type: 'gift'; item: string; from: string } // from 'chest': found in a little island's chest
  | { type: 'offer'; from: string; give: string; want: string }
  | { type: 'traded'; with: string; got: string; gave: string }
  | { type: 'weather'; kind: string | null; rainbow?: boolean }
  | { type: 'weather-city'; city: string; sun: boolean }
  | { type: 'sun'; part: Part | null };

export type FailReason = 'invalid' | 'closed' | 'full' | 'removed' | 'name' | 'save' | 'busy' | 'elsewhere' | 'restart';

const KEY_RE = /^[0-9a-f]{64}$/;
export const CODE_RE = /^[A-Za-z0-9_-]{22}$/;
const ID_RE = /^[0-9a-f]{8}$/;
export const MAX_SMALL = 2048; // bytes for every message except load
export const MAX_LOAD = 600_000;

/** Removes control characters and surrounding space, so labels and bubbles stay one clean line. */
/** Text as players may send it: no control characters or line breaks, no space round it. */
export const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim();

type V = (v: unknown) => boolean;
const str = (max: number, min = 0): V => (v) => typeof v === 'string' && clean(v).length >= min && v.length <= max * 2 && clean(v).length <= max;
const int = (min: number, max: number): V => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const bool: V = (v) => typeof v === 'boolean';
const re = (r: RegExp): V => (v) => typeof v === 'string' && r.test(v);
const oneOf = (list: () => readonly string[]): V => (v) => typeof v === 'string' && list().includes(v);
const obj: V = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const coord = int(0, 255);
const opt = (ok: V): V => (v) => v === undefined || ok(v);
const level = opt(int(0, LIMITS.stack - 1));

const validChar: V = (v) => {
  if (!obj(v)) return false;
  const c = v as Record<string, unknown>;
  return str(LIMITS.name, 1)(c.name) && int(0, SKIN_TONES.length - 1)(c.skin)
    && oneOf(() => COLOURS.map((x) => x.name))(c.colour) && oneOf(() => HATS.map((h) => h.name))(c.hat)
    && str(LIMITS.motto)(c.motto);
};

const SHAPES: Record<string, Record<string, V>> = {
  create: { key: re(KEY_RE), char: validChar, name: str(LIMITS.islandName, 1), size: oneOf(() => Object.keys(SIZES)), seed: opt(int(0, 2 ** 32 - 1)) },
  load: { key: re(KEY_RE), char: validChar, save: obj },
  join: { key: re(KEY_RE), char: validChar, code: re(CODE_RE) },
  walk: { x: coord, y: coord, z: opt(int(0, LIMITS.stack)) },
  sit: { x: coord, y: coord },
  remove: { x: coord, y: coord, z: level },
  enter: { x: coord, y: coord },
  use: { x: coord, y: coord },
  place: { x: coord, y: coord, thing: str(32, 1), z: level },
  undo: {}, relink: {}, save: {}, exit: {},
  adopt: { kind: oneOf(() => PETS.map((k) => k.name)), colour: oneOf(() => PET_COLOURS.map((c) => c.name)) },
  chat: { text: str(LIMITS.chat, 1), mode: oneOf(() => ['say', 'shout', 'whisper']) },
  typing: { on: bool },
  act: { kind: oneOf(() => ['wave', 'dance']) },
  char: { char: validChar },
  claim: { x: coord, y: coord },
  free: { plot: int(0, MAX_HOMES - 1) },
  rights: { id: re(ID_RE), on: bool },
  nobuild: { id: re(ID_RE), on: bool },
  answer: { id: re(ID_RE), on: bool },
  out: { id: re(ID_RE) },
  door: { mode: oneOf(() => ['open', 'bell', 'locked']) },
  kick: { id: re(ID_RE) },
  ban: { id: re(ID_RE) },
  hand: { plot: int(0, MAX_HOMES - 1), id: re(ID_RE) },
  offer: { id: re(ID_RE), give: oneOf(() => ['', ...RARES()]), want: oneOf(() => ['', ...RARES()]) },
  deal: { id: re(ID_RE), on: bool, give: oneOf(() => ['', ...RARES()]), want: oneOf(() => ['', ...RARES()]) },
  weather: { city: str(60) },
  sun: { on: bool },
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
    if (msg[k] !== undefined) out[k] = typeof msg[k] === 'string' ? clean(msg[k] as string) : msg[k];
  }
  if (msg.type === 'chat' && msg.mode === 'whisper') {
    if (!re(ID_RE)(msg.to)) return null;
    out.to = msg.to;
  }
  if (out.char) out.char = cleanChar(out.char as Char);
  return out as ClientMsg;
}

const cleanChar = (c: Char): Char => ({ name: clean(c.name), skin: c.skin, colour: c.colour, hat: c.hat, motto: clean(c.motto) });
