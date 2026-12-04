// Running islands and every server check, in one place. Players' devices are never trusted:
// each message is parsed, rate limited, stamped with its sender and checked against the rules.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import { AIR, ASKS, BAG_MAX, item, LIMITS, placeables, RARES, REQUESTS, requestMatches, requestOpen, VILLAGERS, WATER, WISHES, type Size } from '../shared/content.ts';
import {
  at, base, canBuildAt, canStep, dayOf, EXIT, findPath, floors, generate, gridOf, ground, height, inTheWay, isShared, isWater, newRoom, placeDeny, place, plotAt, remove, removeDeny, run,
  shallow, siteDeny, siteToDo, siteWork, spawnTile, standsAt, stepKind, swaps,
  type Island, type Plot,
} from '../shared/island.ts';
import { dayPart, type Part } from '../shared/palette.ts';
import { parse, type Char, type ClientMsg, type FailReason, type PlayerView, type ServerMsg, type Villager } from '../shared/protocol.ts';
import { fromSave, toSave } from '../shared/save.ts';

export interface Settings {
  maxPlayers: number;
  maxIslands: number;
  expiryMs: number;
  autosaveMs: number;
  idleMs: number;
  ratePerSec: number;
  rateBurst: number;
  wishMs: number; // how long a pet waits before its next wish
  villagerMs: number; // how long until the next villager visits
}

// the only place the defaults are written: a setting left out, or undefined, keeps its default here
const DEFAULTS: Settings = {
  maxPlayers: 10, maxIslands: 20, expiryMs: 10 * 60_000, autosaveMs: 60_000, idleMs: 120_000, ratePerSec: 15, rateBurst: 40, wishMs: 120_000, villagerMs: 300_000,
};

export interface Conn { send(text: string): void; close(): void }

// z: the block's level (none for a thing); swap: ground painted over `was`; above: what was on the placed block then
interface Undo { kind: 'place' | 'remove' | 'swap'; room: number; x: number; y: number; thing: string; z?: number; was?: string; above?: string; planted?: number }

interface Player {
  id: string;
  conn: Conn;
  fp: string;
  char: Char;
  x: number;
  y: number;
  z: number; // the level they stand at: the tile's ground, or a floor up on a roof
  room: number; // -1 on the island, else the plot whose room they are in; x and y are in that grid
  back: [number, number]; // where they stood on the island before going into a room
  sit: boolean;
  idle: boolean;
  noBuild: boolean;
  lastActive: number;
  undo: Undo[];
  danced?: number; // when they last danced, for dancing together
}

/** Beside (x, y), on about the level of its ground: not up on a roof over it. */
const near = (p: Player, g: Island, x: number, y: number) =>
  Math.abs(p.x - x) + Math.abs(p.y - y) === 1 && Math.abs(p.z - ground(at(g, x, y)!)) <= 1;
const SWITCH_REACH = 5; // a switch moves the gates up to this many tiles away, across and along

const hex = (n: number) => randomBytes(n).toString('hex');

/** Weather comes from Open-Meteo, asked by this server: never by the players' browsers. */
async function fetchJson(url: string): Promise<unknown> {
  const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const WEATHER_MS = 15 * 60_000; // Open-Meteo updates current weather every 15 minutes
const SIT_MS = 60_000; // a player who does nothing for a minute sits down where they stand
/** A WMO weather code, as the few kinds of weather the island shows. */
export function weatherKind(code: number): string {
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code === 45 || code === 48) return 'fog';
  if (code === 2 || code === 3) return 'clouds';
  return 'clear';
}
const newCode = () => randomBytes(16).toString('base64url');
const fingerprint = (islandId: string, key: string) => createHash('sha256').update(`${islandId}:${key}`).digest('hex');
const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

export class Lobby {
  islands = new Map<string, Game>();
  closed = new Set<string>();
  cfg: Settings;
  now: () => number;
  log: (event: string) => void;

  getJson: (url: string) => Promise<unknown>;

  constructor(cfg: Partial<Settings> = {}, now = Date.now, log = (e: string) => console.log(`${new Date().toISOString()} ${e}`), getJson = fetchJson) {
    this.cfg = { ...DEFAULTS, ...Object.fromEntries(Object.entries(cfg).filter(([, v]) => v !== undefined)) };
    this.now = now;
    this.log = log;
    this.getJson = getJson;
  }

  connect(conn: Conn) {
    return new Session(this, conn);
  }

  /** Idle markers, autosaves and dropping empty islands. Called every second. */
  tick() {
    const now = this.now();
    for (const g of new Set(this.islands.values())) {
      if (!g.players.size && g.emptySince !== null && now - g.emptySince >= this.cfg.expiryMs) {
        this.islands.delete(g.code);
        this.closed.add(g.code);
        this.log('island dropped');
        continue;
      }
      for (const p of g.players.values()) {
        if (!p.idle && now - p.lastActive >= this.cfg.idleMs) {
          p.idle = true;
          g.tellPlayer(p);
        }
        if (!p.sit && now - p.lastActive >= SIT_MS) g.sitHere(p);
      }
      g.wishes(now);
      g.villagerTick(now);
      if (g.weather && g.players.size && now - g.weather.at >= WEATHER_MS) void g.refreshWeather();
      g.sunTick(now);
      if (now - g.lastAutosave >= this.cfg.autosaveMs) {
        g.lastAutosave = now;
        const host = [...g.players.values()].find((p) => p.fp === g.hostFp);
        if (host) g.send(host, { type: 'autosave', save: toSave(g.island) });
      }
    }
  }

  /** The server is stopping: each host present gets a fresh autosave first, then everyone is told and let go. */
  shutdown() {
    for (const g of new Set(this.islands.values())) {
      const host = [...g.players.values()].find((p) => p.fp === g.hostFp);
      if (host) g.send(host, { type: 'autosave', save: toSave(g.island) });
      for (const p of [...g.players.values()]) g.remove(p, 'restart');
    }
    this.log('server stopping: autosaves sent');
  }

  open(island: Island, key: string): Game | null {
    if (this.islands.size >= this.cfg.maxIslands) return null;
    const g = new Game(this, island, fingerprint(island.id, key));
    this.islands.set(g.code, g);
    this.log('island created');
    return g;
  }
}

class Session {
  lobby: Lobby;
  conn: Conn;
  game: Game | null = null;
  player: Player | null = null;
  tokens: number;
  last: number;
  done = false;

  constructor(lobby: Lobby, conn: Conn) {
    this.lobby = lobby;
    this.conn = conn;
    this.tokens = lobby.cfg.rateBurst;
    this.last = lobby.now();
  }

  receive(raw: string) {
    if (this.done) return;
    const now = this.lobby.now();
    this.tokens = Math.min(this.lobby.cfg.rateBurst, this.tokens + ((now - this.last) / 1000) * this.lobby.cfg.ratePerSec);
    this.last = now;
    if (this.tokens < 1) return this.reject('rate');
    this.tokens -= 1;
    const msg = parse(raw);
    if (!msg) return this.reject('shape');
    if (!this.player) return this.start(msg);
    if (msg.type === 'create' || msg.type === 'load' || msg.type === 'join') return this.reject('state');
    this.game!.handle(this.player, msg);
  }

  closed() {
    if (this.done) return;
    this.done = true;
    if (this.player && this.game?.players.get(this.player.id) === this.player) this.game.leave(this.player);
  }

  reject(why: string) {
    this.lobby.log(`message rejected (${why})`);
  }

  fail(reason: FailReason, extra: { cap?: number; detail?: string } = {}) {
    this.conn.send(JSON.stringify({ type: 'fail', reason, ...extra } satisfies ServerMsg));
    this.done = true;
    this.conn.close();
  }

  start(msg: ClientMsg) {
    const L = this.lobby;
    let game: Game | undefined | null;
    if (msg.type === 'create' || msg.type === 'load') {
      let island: Island | string;
      if (msg.type === 'create') {
        island = generate(msg.seed ?? randomBytes(4).readUInt32LE(), msg.size as Size, msg.name, hex(16));
      } else {
        island = fromSave(msg.save);
        if (typeof island === 'string') return this.fail('save', { detail: island });
      }
      game = L.open(island, msg.key);
      if (!game) return this.fail('busy');
    } else if (msg.type === 'join') {
      game = L.islands.get(msg.code);
      if (!game) return this.fail(L.closed.has(msg.code) ? 'closed' : 'invalid');
    } else {
      return this.reject('state');
    }
    const res = game.join(this, msg.key, msg.char);
    if (typeof res === 'string') return this.fail(res, res === 'full' ? { cap: game.cap() } : {});
    this.game = game;
    this.player = res;
  }
}

export class Game {
  lobby: Lobby;
  island: Island;
  code: string;
  hostFp: string;
  players = new Map<string, Player>();
  sessions = new Map<string, Session>();
  bans = new Set<string>();
  rings = new Map<string, { plot: number; t0: number }>(); // who rang at which room's door
  emptySince: number | null = null;
  lastAutosave: number;
  nextWish = new Map<number, number>(); // when each plot's pet makes its next wish
  villager: (Villager & { movedAt: number }) | null = null;
  nextVillager: number;
  offers = new Map<string, { give: string; want: string }>(); // trade offers, by "from>to" player ids
  // the host's city for the weather: kept here only, never sent to anyone but the host, and not saved
  weather: { city: string; lat: number; lon: number; kind: string; at: number; days?: [number, number][]; rainbow?: boolean } | null = null;
  // with sunOn, the time of day follows the sun in that city: only the part of the day is sent, never the times
  sunOn = false;
  part: Part | null = null;
  weatherAsked = -1e9; // when the host last looked up a city, to keep lookups rare

  constructor(lobby: Lobby, island: Island, hostFp: string) {
    this.lobby = lobby;
    this.island = island;
    this.hostFp = hostFp;
    this.code = newCode();
    this.lastAutosave = lobby.now();
    this.emptySince = lobby.now();
    this.nextVillager = lobby.now() + lobby.cfg.villagerMs / 5; // the first one comes soon
  }

  send(p: Player, msg: ServerMsg) {
    p.conn.send(JSON.stringify(msg));
  }

  broadcast(msg: ServerMsg, to: (p: Player) => boolean = () => true) {
    const text = JSON.stringify(msg);
    for (const p of this.players.values()) if (to(p)) p.conn.send(text);
  }

  /** A message made for each player, for news that not everyone may see in full. */
  each(make: (q: Player) => ServerMsg | null) {
    for (const q of this.players.values()) {
      const m = make(q);
      if (m) q.conn.send(JSON.stringify(m));
    }
  }

  /** Player p as `to` sees them. Inside a room, only the players in that room know where someone stands. */
  view(p: Player, to: Player): PlayerView {
    const hidden = p.room >= 0 && to.room !== p.room;
    return {
      id: p.id, fp: p.fp, ...p.char, x: hidden ? 0 : p.x, y: hidden ? 0 : p.y, z: hidden ? 0 : p.z, sit: hidden ? false : p.sit,
      idle: p.idle, host: p.fp === this.hostFp, noBuild: p.noBuild, room: p.room, bag: this.island.bags[p.fp] ?? {},
    };
  }

  tellPlayer(p: Player) {
    this.each((q) => ({ type: 'player', player: this.view(p, q) }));
  }

  /** The plots without their rooms' contents: those go only to the players inside (see goIn). */
  publicPlots(): Plot[] {
    return this.island.plots.map((pl) => ({ ...pl, room: { door: pl.room.door, tiles: [] } }));
  }

  plotOf(fp: string) {
    return this.island.plots.find((pl) => pl.owner?.fp === fp);
  }

  /** Someone on (x, y): at level z, or at any level when z is left out. The villager keeps to the ground. */
  occupied(x: number, y: number, room = -1, except?: Player, z?: number) {
    for (const p of this.players.values()) if (p !== except && p.room === room && p.x === x && p.y === y && (z === undefined || p.z === z)) return true;
    return room < 0 && this.villager?.x === x && this.villager.y === y && (z === undefined || z === ground(at(this.island, x, y)!));
  }

  /** Is someone in the way of a change on (x, y) (see inTheWay)? The villager's tile stays as it is. */
  inTheWay(room: number, x: number, y: number, k: number | 'thing' | 'all') {
    if (room < 0 && this.villager?.x === x && this.villager.y === y) return true;
    const zs = [...this.players.values()].filter((q) => q.room === room && q.x === x && q.y === y).map((q) => q.z);
    return inTheWay(at(gridOf(this.island, room), x, y)!, zs, k);
  }

  /** Saying and typing reach the same room, or 8 tiles on the island. */
  hears(a: Player, b: Player) {
    return a.room === b.room && (a.room >= 0 || Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= LIMITS.hearing);
  }

  inRoom(room: number) {
    return [...this.players.values()].filter((q) => q.room === room);
  }

  /** The most players at once: one per home on this size of island, and never more than the server allows. */
  cap() {
    return Math.min(this.lobby.cfg.maxPlayers, this.island.plots.length); // one home each
  }

  join(s: Session, key: string, char: Char): Player | FailReason {
    const fp = fingerprint(this.island.id, key);
    if (this.bans.has(fp)) return 'removed';
    const same = [...this.players.values()].find((p) => p.fp === fp);
    // the same device again (another tab, or a reconnect before the old socket closed)
    if (same) this.remove(same, 'elsewhere');
    if (this.players.size >= this.cap()) return 'full';
    if ([...this.players.values()].some((p) => sameName(p.char.name, char.name))) return 'name';
    const [x, y] = spawnTile(this.island, (tx, ty) => this.occupied(tx, ty, -1));
    const p: Player = {
      id: hex(4), conn: s.conn, fp, char, x, y, z: ground(at(this.island, x, y)!), room: -1, back: [x, y], sit: false, idle: false, noBuild: false,
      lastActive: this.lobby.now(), undo: [],
    };
    const plot = this.plotOf(fp);
    if (plot) plot.owner = { fp, name: char.name, motto: char.motto };
    this.players.set(p.id, p);
    this.sessions.set(p.id, s);
    this.emptySince = null;
    this.send(p, {
      type: 'welcome', you: p.id, code: this.code, host: fp === this.hostFp,
      island: { ...this.island, plots: this.publicPlots(), bags: {} },
      players: [...this.players.values()].map((q) => this.view(q, p)),
      villager: this.villagerView(), weather: this.weather?.kind || null, ...(this.weather?.rainbow ? { rainbow: true } : {}), sun: this.part,
    });
    if (fp === this.hostFp && this.weather) this.send(p, { type: 'weather-city', city: this.weather.city, sun: this.sunOn });
    this.each((q) => (q === p ? null : { type: 'joined', player: this.view(p, q) }));
    if (plot) this.broadcast({ type: 'plots', plots: this.publicPlots() });
    return p;
  }

  leave(p: Player) {
    this.dropRing(p.id);
    for (const k of this.offers.keys()) if (k.split('>').includes(p.id)) this.offers.delete(k);
    this.players.delete(p.id);
    this.sessions.delete(p.id);
    this.broadcast({ type: 'left', id: p.id });
    if (!this.players.size) this.emptySince = this.lobby.now();
  }

  remove(p: Player, reason: FailReason = 'removed') {
    const s = this.sessions.get(p.id);
    this.leave(p);
    s?.fail(reason);
  }

  deny(p: Player, reason: string, extra: { x?: number; y?: number; name?: string } = {}) {
    this.send(p, { type: 'deny', reason, ...extra });
  }

  handle(p: Player, m: ClientMsg) {
    p.lastActive = this.lobby.now();
    if (p.idle) {
      p.idle = false;
      this.tellPlayer(p);
    }
    const is = this.island;
    const g = gridOf(is, p.room); // the grid the player stands in
    switch (m.type) {
      case 'walk': {
        const t = at(g, m.x, m.y);
        const z = m.z ?? (t ? ground(t) : 0);
        const path = findPath(g, [p.x, p.y, p.z], [m.x, m.y, z], { blocked: (x, y, k) => this.occupied(x, y, p.room, p, k) });
        if (!path) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        // jumps down on the way: each a tumble, as a fall is
        const jumps = path.filter(([x, y, k], i) => {
          const [px, py, pk] = i ? path[i - 1] : [p.x, p.y, p.z];
          return stepKind(at(g, px, py)!, pk, at(g, x, y)!, k) === 'fall';
        }).length;
        this.moveTo(p, m.x, m.y, z, false);
        for (let k = 0; k < jumps; k++) this.progress({ event: 'fall' });
        if (z !== ground(t!)) this.progress({ event: 'roof' }); // up on a floor over a gap
        if (t!.b[z === height(t!) ? run(t!) - 1 : z - 1] === 'sand') this.petWish(p, { event: 'sand' });
        if (path.length) this.teleport(p);
        return;
      }
      case 'offer': {
        // a trade of rare items: give one of mine, ask for one of theirs, or both
        const to = this.players.get(m.id);
        if (!to || to === p || (!m.give && !m.want)) return this.deny(p, 'offer');
        if (m.give && !(is.bags[p.fp]?.[m.give] > 0)) return this.deny(p, 'rare-none');
        if (m.want && !(is.bags[to.fp]?.[m.want] > 0)) return this.deny(p, 'offer-gone', { name: to.char.name });
        this.offers.set(`${p.id}>${to.id}`, { give: m.give, want: m.want });
        return this.send(to, { type: 'offer', from: p.id, give: m.give, want: m.want });
      }
      case 'deal': {
        const from = this.players.get(m.id);
        const o = this.offers.get(`${m.id}>${p.id}`);
        this.offers.delete(`${m.id}>${p.id}`);
        // an accept counts only for the terms its sender saw: a swapped offer is gone
        if (!from || !o || (m.on && (o.give !== m.give || o.want !== m.want))) return this.deny(p, 'offer-gone', { name: from?.char.name ?? '' });
        if (!m.on) return this.deny(from, 'offer-no', { name: p.char.name });
        // both still hold what the offer named
        if ((o.give && !(is.bags[from.fp]?.[o.give] > 0)) || (o.want && !(is.bags[p.fp]?.[o.want] > 0))) {
          return this.deny(p, 'offer-gone', { name: from.char.name });
        }
        if (o.give) { this.bagAdd(from.fp, o.give, -1); this.bagAdd(p.fp, o.give); }
        if (o.want) { this.bagAdd(p.fp, o.want, -1); this.bagAdd(from.fp, o.want); }
        this.send(from, { type: 'traded', with: p.char.name, got: o.want, gave: o.give });
        this.send(p, { type: 'traded', with: from.char.name, got: o.give, gave: o.want });
        return;
      }
      case 'use': {
        // a switch: it flips, and the gates near it in the same area open or close with it
        const t = at(g, m.x, m.y);
        const shape = t?.i ? item(t.i)?.shape : undefined;
        if (!t?.i || (shape !== 'switch' && shape !== 'chest')) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        if (!near(p, g, m.x, m.y)) return this.deny(p, 'far', { x: m.x, y: m.y });
        if (shape === 'chest') {
          // a little island's chest opens once, for whoever gets there first: a rare item for their bag
          if (t.i !== 'chest') return this.deny(p, 'chest-empty', { x: m.x, y: m.y });
          t.i = 'chest-open';
          this.tileChanged(p, p.room, m.x, m.y);
          const rares = RARES();
          const prize = rares[randomInt(rares.length)];
          this.bagAdd(p.fp, prize);
          this.send(p, { type: 'gift', item: prize, from: 'chest' });
          return this.progress({ event: 'chest' });
        }
        const on = t.i === 'switch';
        t.i = on ? 'switch-on' : 'switch';
        this.tileChanged(p, p.room, m.x, m.y);
        const area = p.room < 0 ? plotAt(is, m.x, m.y) : -1;
        for (let y = m.y - SWITCH_REACH; y <= m.y + SWITCH_REACH; y++) for (let x = m.x - SWITCH_REACH; x <= m.x + SWITCH_REACH; x++) {
          const gt = at(g, x, y);
          if (!gt?.i || base(gt.i) !== 'gate' || (p.room < 0 && plotAt(is, x, y) !== area)) continue;
          const want = on ? 'gate-open' : 'gate';
          if (gt.i === want || this.occupied(x, y, p.room)) continue; // a gate with someone in it stays open
          gt.i = want;
          this.tileChanged(p, p.room, x, y);
        }
        return;
      }
      case 'sit': {
        const t = at(g, m.x, m.y);
        if (m.x === p.x && m.y === p.y && !(t?.i && item(t.i)?.seat)) return this.sitHere(p);
        if (!t?.i || !item(t.i)?.seat) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        if (this.occupied(m.x, m.y, p.room, p, height(t))) return this.deny(p, 'seat', { x: m.x, y: m.y });
        if (!findPath(g, [p.x, p.y, p.z], [m.x, m.y], { seat: true })) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        this.moveTo(p, m.x, m.y, height(t), true);
        this.petWish(p, { event: 'sit' });
        if (t.i === 'sofa' && this.sofaFriend(p)) this.progress({ event: 'sofa-together' });
        return;
      }
      case 'place':
      case 'remove': {
        if (!this.mayBuild(p, p.room, m.x, m.y)) return;
        const t = at(g, m.x, m.y)!;
        const k = m.type === 'place' ? (m.thing === WATER ? 'all' : item(m.thing) ? 'thing' : m.z ?? t.b.length) : m.z ?? (t.i ? 'thing' : t.b.length - 1);
        if (this.blocked(p, p.room, m.x, m.y, k)) return;
        if (m.type === 'place') {
          const why = placeDeny(g, m.x, m.y, m.thing, m.z);
          if (why) return this.deny(p, why, { x: m.x, y: m.y });
          const lvl = m.z ?? t.b.length, swap = swaps(t, m.thing, lvl), was = t.b[m.thing === WATER ? 0 : lvl - 1];
          if (item(m.thing)?.rare && !this.takeRare(p, p.room, m.x, m.y, m.thing)) return;
          const mark = this.marked(p.room, m.x, m.y);
          place(g, m.x, m.y, m.thing, m.z, false, dayOf(this.lobby.now())); // a tree starts as a sapling
          this.tidied(mark, m.x, m.y);
          // turning land into water is undone by putting its block back; painted ground by painting the old one back
          const u = { room: p.room, x: m.x, y: m.y };
          this.pushUndo(p, m.thing === WATER ? { ...u, kind: 'remove', thing: was, z: 0 }
            : item(m.thing) ? { ...u, kind: 'place', thing: m.thing }
              : swap ? { ...u, kind: 'swap', thing: m.thing, z: lvl - 1, was } : { ...u, kind: 'place', thing: m.thing, z: lvl, above: t.b[lvl + 1] ?? AIR });
          this.tileChanged(p, p.room, m.x, m.y);
          this.petWish(p, { place: m.thing });
          return this.progress({ place: m.thing, shared: p.room < 0 && isShared(is, m.x, m.y), room: p.room >= 0 });
        }
        const why = removeDeny(g, m.x, m.y, m.z);
        if (why) return this.deny(p, why, { x: m.x, y: m.y });
        const z = m.z ?? (t.i ? undefined : t.b.length - 1), planted = z === undefined ? t.p : undefined;
        const mark = this.marked(p.room, m.x, m.y);
        const thing = remove(g, m.x, m.y, m.z);
        this.tidied(mark, m.x, m.y);
        this.giveRare(p, p.room, m.x, m.y, thing);
        this.pushUndo(p, { kind: 'remove', room: p.room, x: m.x, y: m.y, thing, z, planted }); // an undone tree keeps its age
        return this.tileChanged(p, p.room, m.x, m.y);
      }
      case 'undo': {
        const u = p.undo.pop();
        if (!u) return this.deny(p, 'undo');
        if (!this.mayBuild(p, u.room, u.x, u.y) || this.blocked(p, u.room, u.x, u.y, u.kind === 'swap' ? u.z! + 1 : u.z ?? 'thing')) return;
        const ug = gridOf(is, u.room);
        const t = at(ug, u.x, u.y)!;
        if (u.kind === 'swap') {
          if (t.b[u.z!] !== u.thing) return this.deny(p, 'undo');
          t.b[u.z!] = u.was!;
        } else if (u.kind === 'place') {
          if ((u.z === undefined ? base(t.i ?? '') : t.b[u.z]) !== u.thing) return this.deny(p, 'undo');
          if (u.z !== undefined && (t.b[u.z + 1] ?? AIR) !== (u.above ?? AIR)) return this.deny(p, 'undo'); // someone built on it since
          if (!removeDeny(ug, u.x, u.y, u.z)) this.giveRare(p, u.room, u.x, u.y, remove(ug, u.x, u.y, u.z));
          else if (u.z === 0 && t.b.length === 1 && !placeDeny(ug, u.x, u.y, WATER)) place(ug, u.x, u.y, WATER); // it filled water
          else return this.deny(p, 'undo');
        } else {
          // back where it was taken from: at its level, not painted over the ground
          if (placeDeny(ug, u.x, u.y, u.thing, u.z, true)) return this.deny(p, 'undo');
          if (item(u.thing)?.rare && !this.takeRare(p, u.room, u.x, u.y, u.thing)) return;
          place(ug, u.x, u.y, u.thing, u.z, true, u.planted);
        }
        return this.tileChanged(p, u.room, u.x, u.y);
      }
      case 'enter': {
        if (p.room >= 0 || at(is, m.x, m.y)?.i !== 'door') return this.deny(p, 'blocked', { x: m.x, y: m.y });
        const r = plotAt(is, m.x, m.y);
        const plot = is.plots[r];
        if (!plot?.owner) return this.deny(p, 'door-plot', { x: m.x, y: m.y });
        if (!near(p, g, m.x, m.y)) return this.deny(p, 'door-far', { x: m.x, y: m.y });
        // the owner and friends with building rights always come in; the host gets no key
        if (plot.owner.fp === p.fp || plot.friends.includes(p.fp) || plot.room.door === 'open') return this.goIn(p, r);
        if (plot.room.door === 'locked') return this.deny(p, 'room-locked');
        const inside = this.inRoom(r);
        if (!inside.length) return this.deny(p, 'bell-empty');
        const ring = this.rings.get(p.id);
        if (ring && this.lobby.now() - ring.t0 < 30_000) return this.deny(p, 'bell-wait');
        this.dropRing(p.id);
        this.rings.set(p.id, { plot: r, t0: this.lobby.now() });
        for (const q of inside) this.send(q, { type: 'ring', id: p.id, name: p.char.name, on: true });
        return this.deny(p, 'bell-rang');
      }
      case 'exit':
        if (p.room < 0) return this.deny(p, 'blocked');
        if (!near(p, g, ...EXIT)) return this.deny(p, 'door-far', { x: EXIT[0], y: EXIT[1] });
        return this.goOut(p);
      case 'answer': {
        const ring = this.rings.get(m.id);
        const to = this.players.get(m.id);
        if (!ring || !to || p.room !== ring.plot) return this.deny(p, 'answer');
        this.dropRing(m.id);
        if (!m.on) return this.deny(to, 'bell-no');
        return this.goIn(to, ring.plot);
      }
      case 'door': {
        const plot = this.plotOf(p.fp);
        if (!plot) return this.deny(p, 'rights');
        plot.room.door = m.mode;
        return this.broadcast({ type: 'plots', plots: this.publicPlots() });
      }
      case 'out': {
        const r = is.plots.findIndex((pl) => pl.owner?.fp === p.fp);
        const to = this.players.get(m.id);
        if (r < 0 || !to || to === p || to.room !== r) return this.deny(p, 'rights');
        this.goOut(to);
        return this.deny(to, 'sent-out');
      }
      case 'chat': {
        const base = { type: 'chat', from: p.id, name: p.char.name, text: m.text, mode: m.mode } as const;
        if (m.mode === 'whisper') {
          const to = this.players.get(m.to!);
          if (!to || to === p) return this.deny(p, 'whisper');
          return this.broadcast({ ...base, to: to.id }, (q) => q === p || q === to);
        }
        return this.broadcast(base, (q) => m.mode === 'shout' || this.hears(p, q));
      }
      case 'typing':
        return this.broadcast({ type: 'typing', id: p.id, on: m.on }, (q) => q !== p && this.hears(p, q));
      case 'act': {
        this.broadcast({ type: 'act', id: p.id, kind: m.kind }, (q) => p.room < 0 || q.room === p.room);
        if (m.kind === 'dance') {
          // dancing together: someone in earshot danced in the last 5 seconds
          const now = this.lobby.now();
          if ([...this.players.values()].some((q) => q !== p && q.danced !== undefined && now - q.danced < 5000 && this.hears(p, q))) this.progress({ event: 'dance-together' });
          p.danced = now;
        }
        return this.petWish(p, { event: m.kind });
      }
      case 'char': {
        if ([...this.players.values()].some((q) => q !== p && sameName(q.char.name, m.char.name))) return this.deny(p, 'name');
        p.char = m.char;
        const plot = this.plotOf(p.fp);
        if (plot) {
          plot.owner = { fp: p.fp, name: m.char.name, motto: m.char.motto };
          this.broadcast({ type: 'plots', plots: this.publicPlots() });
        }
        return this.tellPlayer(p);
      }
      case 'claim': {
        // a home on any flat, empty grass, in the first free one of the island's plot slots
        if (this.plotOf(p.fp)) return this.deny(p, 'hasplot');
        const i = is.plots.findIndex((pl) => !pl.owner);
        if (i < 0) return this.deny(p, 'plots-full');
        const why = siteDeny(is, m.x, m.y);
        if (why) return this.deny(p, why);
        is.plots[i] = { x: m.x, y: m.y, friends: [], pet: null, room: newRoom(), owner: { fp: p.fp, name: p.char.name, motto: p.char.motto } };
        this.broadcast({ type: 'plots', plots: this.publicPlots() });
        this.progress({ event: 'tidy' }); // a patch that was flat already, or tidied before the request was there, counts as tidy
        return this.progress({ event: 'home' });
      }
      case 'rights': {
        const plot = this.plotOf(p.fp);
        const to = this.players.get(m.id);
        if (!plot || !to || to === p) return this.deny(p, 'rights');
        plot.friends = plot.friends.filter((f) => f !== to.fp);
        if (m.on) plot.friends.push(to.fp);
        return this.broadcast({ type: 'plots', plots: this.publicPlots() });
      }
      case 'adopt': {
        const plot = this.plotOf(p.fp);
        if (!is.unlocked.includes('pet')) return this.deny(p, 'pet-locked');
        if (!plot) return this.deny(p, 'pet-home');
        if (plot.pet) return this.deny(p, 'pet-has');
        plot.pet = { kind: m.kind, colour: m.colour };
        this.nextWish.set(is.plots.indexOf(plot), this.lobby.now() + this.lobby.cfg.wishMs / 4);
        return this.broadcast({ type: 'plots', plots: this.publicPlots() });
      }
      case 'free': {
        // the owner gives up their home, or the host frees it. What stands on it becomes shared land.
        const plot = is.plots[m.plot];
        if (!plot?.owner || (plot.owner.fp !== p.fp && p.fp !== this.hostFp)) return this.deny(p, 'host');
        // rare items on the plot and in its room go back into the old owner's bag
        const owner = plot.owner.fp;
        const back = (g2: Island, x: number, y: number) => {
          const t = at(g2, x, y)!;
          if (!t.i || !item(t.i)?.rare) return;
          this.bagAdd(owner, t.i);
          delete t.i;
          return true;
        };
        for (let y = plot.y; y < plot.y + LIMITS.plotSize; y++) for (let x = plot.x; x < plot.x + LIMITS.plotSize; x++) {
          if (back(is, x, y)) this.broadcast({ type: 'tile', x, y, room: -1, tile: at(is, x, y)!, by: p.id });
        }
        const rg = gridOf(is, m.plot);
        for (let i = 0; i < rg.tiles.length; i++) back(rg, i % rg.w, (i / rg.w) | 0);
        delete plot.owner;
        plot.friends = [];
        plot.pet = null;
        this.nextWish.delete(m.plot);
        plot.room = newRoom();
        for (const [id, ring] of this.rings) if (ring.plot === m.plot) this.dropRing(id);
        for (const q of this.inRoom(m.plot)) this.goOut(q);
        return this.broadcast({ type: 'plots', plots: this.publicPlots() });
      }
    }
    // everything below is for the host only
    if (p.fp !== this.hostFp) {
      this.lobby.log('message rejected (not host)');
      return this.deny(p, 'host');
    }
    switch (m.type) {
      case 'kick':
      case 'ban': {
        const to = this.players.get(m.id);
        if (!to || to === p) return;
        if (m.type === 'ban') this.bans.add(to.fp);
        return this.remove(to);
      }
      case 'nobuild': {
        const to = this.players.get(m.id);
        if (!to || to === p) return;
        to.noBuild = m.on;
        return this.tellPlayer(to);
      }
      case 'hand': {
        const plot = is.plots[m.plot];
        const to = this.players.get(m.id);
        if (!plot?.owner || !to || this.plotOf(to.fp)) return this.deny(p, 'hand'); // a free slot is no land to hand over
        plot.owner = { fp: to.fp, name: to.char.name, motto: to.char.motto };
        return this.broadcast({ type: 'plots', plots: this.publicPlots() });
      }
      case 'relink': {
        this.lobby.islands.delete(this.code);
        this.code = newCode();
        this.lobby.islands.set(this.code, this);
        return this.broadcast({ type: 'code', code: this.code });
      }
      case 'save':
        return this.send(p, { type: 'save', save: toSave(is) });
      case 'weather': {
        if (!m.city) {
          this.weather = null;
          this.sunOn = false;
          this.send(p, { type: 'weather-city', city: '', sun: false });
          this.sunTick(this.lobby.now());
          return this.broadcast({ type: 'weather', kind: null });
        }
        const now = this.lobby.now();
        if (now - this.weatherAsked < 10_000) return this.deny(p, 'weather-wait');
        this.weatherAsked = now;
        return void this.findCity(p, m.city);
      }
      case 'sun': {
        if (!this.weather) return;
        this.sunOn = m.on;
        this.send(p, { type: 'weather-city', city: this.weather.city, sun: m.on });
        return this.sunTick(this.lobby.now());
      }
    }
  }

  /** Looks the host's city up with Open-Meteo's geocoding, then gets its weather. */
  async findCity(p: Player, name: string) {
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(name)}`;
      const r = ((await this.lobby.getJson(url)) as { results?: { name: string; country?: string; latitude: number; longitude: number }[] }).results?.[0];
      if (!r || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return this.deny(p, 'weather-city');
      const city = [r.name, r.country].filter(Boolean).join(', ').slice(0, 80);
      this.weather = { city, lat: r.latitude, lon: r.longitude, kind: '', at: 0 };
      this.send(p, { type: 'weather-city', city, sun: this.sunOn });
      await this.refreshWeather();
    } catch {
      this.lobby.log('weather lookup failed');
      this.deny(p, 'weather-down');
    }
  }

  async refreshWeather() {
    const w = this.weather;
    if (!w) return;
    w.at = this.lobby.now(); // also while asking, so the tick does not ask twice
    try {
      // with sunrise and sunset of yesterday, today and tomorrow there, as Unix times: for the parts of the day
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${w.lat.toFixed(2)}&longitude=${w.lon.toFixed(2)}&current=weather_code`
        + '&daily=sunrise,sunset&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=2';
      const res = (await this.lobby.getJson(url)) as { current?: { weather_code?: number }; daily?: { sunrise?: unknown[]; sunset?: unknown[] } };
      const code = res.current?.weather_code;
      if (typeof code !== 'number' || this.weather !== w) return;
      const rise = res.daily?.sunrise ?? [], set = res.daily?.sunset ?? [];
      w.days = rise.flatMap((r, i): [number, number][] => (typeof r === 'number' && typeof set[i] === 'number' ? [[r * 1000, (set[i] as number) * 1000]] : []));
      this.sunTick(this.lobby.now());
      const kind = weatherKind(code);
      // rain that has just cleared leaves a rainbow, until the next reading
      const rainbow = kind === 'clear' && (w.kind === 'rain' || w.kind === 'storm');
      if (kind === w.kind && rainbow === !!w.rainbow) return;
      w.kind = kind;
      w.rainbow = rainbow;
      this.broadcast({ type: 'weather', kind, ...(rainbow ? { rainbow } : {}) });
    } catch {
      this.lobby.log('weather lookup failed');
    }
  }

  /** Tells everyone when the part of the day in the host's city changes, or that it no longer follows it. Every second. */
  sunTick(now: number) {
    const days = this.sunOn ? this.weather?.days : undefined;
    const part = days?.length ? dayPart(now, days) : null;
    if (part === this.part) return;
    this.part = part;
    this.broadcast({ type: 'sun', part });
  }

  /** A move inside a room reaches only that room; the others learn only that someone went through a door. */
  // fall: their floor went from under them, and they drop to (x, y, z)
  moveTo(p: Player, x: number, y: number, z: number, sit: boolean, through = false, fall = false) {
    p.x = x;
    p.y = y;
    p.z = z;
    p.sit = sit;
    this.each((q) => {
      if (p.room < 0 || q.room === p.room) return { type: 'moved', id: p.id, x, y, z, sit, room: p.room, ...(fall && { fall }) };
      return through ? { type: 'moved', id: p.id, x: 0, y: 0, z: 0, sit: false, room: p.room } : null;
    });
    if (fall) this.progress({ event: 'fall' }); // a tumble, for the request
  }

  /** Adds (or takes, with n -1) a rare item to a bag, and tells everyone what that player now holds. */
  bagAdd(fp: string, name: string, n = 1) {
    const bag = (this.island.bags[fp] ??= {});
    bag[name] = Math.max(0, Math.min(BAG_MAX, (bag[name] ?? 0) + n));
    if (!bag[name]) delete bag[name];
    for (const q of this.players.values()) if (q.fp === fp) this.tellPlayer(q);
  }

  /** A rare item comes out of the builder's bag, and goes only on their own plot or in their own room. */
  takeRare(p: Player, room: number, x: number, y: number, name: string) {
    const owner = this.island.plots[room >= 0 ? room : plotAt(this.island, x, y)]?.owner?.fp;
    if (owner !== p.fp) return this.deny(p, 'rare-plot', { x, y }), false;
    if (!(this.island.bags[p.fp]?.[name] > 0)) return this.deny(p, 'rare-none', { x, y }), false;
    this.bagAdd(p.fp, name, -1);
    return true;
  }

  /** A rare item taken off goes back to the bag of the plot's owner (or of whoever took it, on a free plot). */
  giveRare(p: Player, room: number, x: number, y: number, name: string) {
    if (!item(name)?.rare) return;
    this.bagAdd(this.island.plots[room >= 0 ? room : plotAt(this.island, x, y)]?.owner?.fp ?? p.fp, name);
  }

  villagerView(): Villager | null {
    if (!this.villager) return null;
    const { name, x, y, ask, n } = this.villager;
    return { name, x, y, ask, n };
  }

  /** A villager comes now and then while someone is here, wanders shared land, and waits for its ask. */
  villagerTick(now: number) {
    if (!this.players.size) return;
    const is = this.island;
    const v = this.villager;
    if (!v) {
      if (now < this.nextVillager) return;
      const [x, y] = spawnTile(is, (tx, ty) => this.occupied(tx, ty));
      const can = placeables(this.island.unlocked);
      const asks = ASKS.filter((a) => !a.when.place || can.includes(a.when.place)); // nothing the island cannot build yet
      const ask = asks[Math.floor(Math.random() * asks.length)];
      this.villager = { name: VILLAGERS[Math.floor(Math.random() * VILLAGERS.length)], x, y, ask: ask.id, n: 0, movedAt: now };
      return this.broadcast({ type: 'villager', villager: this.villagerView() });
    }
    if (now - v.movedAt < 3000) return;
    v.movedAt = now;
    const steps = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => [v.x + dx, v.y + dy] as const).filter(([x, y]) => {
      const t = at(is, x, y);
      return t && canStep(at(is, v.x, v.y)!, t) && plotAt(is, x, y) < 0 && !this.occupied(x, y);
    });
    if (!steps.length) return;
    [v.x, v.y] = steps[Math.floor(Math.random() * steps.length)];
    this.broadcast({ type: 'villager', villager: this.villagerView() });
  }

  /** The villager's ask is done: everyone here gets a rare item, and the villager goes home. */
  villagerDone() {
    const v = this.villager!;
    for (const q of this.players.values()) {
      const rares = RARES();
      const gift = rares[Math.floor(Math.random() * rares.length)];
      this.bagAdd(q.fp, gift);
      this.send(q, { type: 'gift', item: gift, from: v.name });
    }
    this.villager = null;
    this.nextVillager = this.lobby.now() + this.lobby.cfg.villagerMs;
    this.broadcast({ type: 'villager', villager: null });
  }

  /** A walk that ends on a teleporter goes on to the next free one in the same grid, in reading order. */
  teleport(p: Player) {
    const g = gridOf(this.island, p.room);
    const t = at(g, p.x, p.y);
    if (t?.i !== 'teleporter' || p.z !== height(t)) return; // not from up on a roof over one
    const here = p.y * g.w + p.x;
    for (let k = 1; k < g.tiles.length; k++) {
      const i = (here + k) % g.tiles.length;
      const x = i % g.w, y = (i / g.w) | 0;
      if (g.tiles[i].i !== 'teleporter' || this.occupied(x, y, p.room)) continue;
      p.x = x;
      p.y = y;
      p.z = height(g.tiles[i]);
      return this.each((q) => (p.room < 0 || q.room === p.room ? { type: 'moved', id: p.id, x, y, z: p.z, sit: false, room: p.room, jump: true } : null));
    }
  }

  /** Into plot r's room, in front of its way out. The room's contents and who is where come only now. */
  goIn(p: Player, r: number) {
    this.dropRing(p.id);
    if (p.room < 0) p.back = [p.x, p.y];
    const g = gridOf(this.island, r);
    const [x, y] = spawnTile(g, (tx, ty) => this.occupied(tx, ty, r, p), [EXIT[0] + 1, EXIT[1]]);
    p.room = r;
    this.send(p, { type: 'room', room: r, tiles: g.tiles, players: this.inRoom(r).filter((q) => q !== p).map((q) => this.view(q, p)) });
    this.moveTo(p, x, y, ground(at(g, x, y)!), false, true);
    if (this.inRoom(r).length >= 2) this.progress({ event: 'visit' });
  }

  /** Back onto the island, where the player stood before going in. */
  goOut(p: Player) {
    p.room = -1;
    const [x, y] = spawnTile(this.island, (tx, ty) => this.occupied(tx, ty, -1, p), p.back);
    this.moveTo(p, x, y, ground(at(this.island, x, y)!), false, true);
  }

  /** Ends a ring at a door, and tells the players in that room. */
  dropRing(id: string) {
    const ring = this.rings.get(id);
    if (!ring) return;
    this.rings.delete(id);
    for (const q of this.inRoom(ring.plot)) this.send(q, { type: 'ring', id, name: '', on: false });
  }

  /** Building rights, the host's building switch and occupied tiles. */
  mayBuild(p: Player, room: number, x: number, y: number) {
    const is = this.island;
    if (p.noBuild) return this.deny(p, 'nobuild'), false;
    if (!at(gridOf(is, room), x, y)) return this.deny(p, 'out'), false;
    if (!canBuildAt(is, x, y, p.fp, room)) {
      const owner = is.plots[room >= 0 ? room : plotAt(is, x, y)]?.owner;
      return this.deny(p, 'plot', { x, y, name: owner?.name ?? '' }), false;
    }
    return true;
  }

  /** The change to (x, y) would go where someone is (see inTheWay): refused, and said so. */
  blocked(p: Player, room: number, x: number, y: number, k: number | 'thing' | 'all') {
    if (!this.inTheWay(room, x, y, k)) return false;
    this.deny(p, 'occupied', { x, y });
    return true;
  }

  pushUndo(p: Player, u: Undo) {
    p.undo.push(u);
    if (p.undo.length > 20) p.undo.shift();
  }

  /** Tells everyone in sight that a tile changed. */
  tileChanged(p: Player, room: number, x: number, y: number) {
    this.broadcast({ type: 'tile', x, y, room, tile: at(gridOf(this.island, room), x, y)!, by: p.id }, (q) => room < 0 || q.room === room);
    for (const q of this.players.values()) if (q.room === room && q.x === x && q.y === y) this.settle(q);
  }

  /** Sits p down on the ground where it stands: on open ground, at a ledge, by the water or round a campfire. Not while swimming. */
  sitHere(p: Player) {
    const t = at(gridOf(this.island, p.room), p.x, p.y);
    if (p.sit || !t || (t.i && item(t.i)?.seat) || !standsAt(t, p.z)) return;
    this.moveTo(p, p.x, p.y, p.z, true);
    this.petWish(p, { event: 'sit' });
    const fire = this.fireside(p);
    if (fire) {
      this.progress({ event: 'campfire' });
      if ([...this.players.values()].some((q) => q !== p && this.fireside(q) === fire)) this.progress({ event: 'campfire-together' });
    }
  }

  /**
   * Someone whose floor went from under them falls: to the floor below, onto a seat there, into the water where a bridge
   * was, or, with none free, off to the nearest free tile. Falling does them no harm; each browser shows a tumble.
   */
  settle(q: Player) {
    const g = gridOf(this.island, q.room);
    const t = at(g, q.x, q.y)!;
    const water = isWater(t) && shallow(g, q.x, q.y);
    if (q.sit && t.i && item(t.i)?.seat ? q.z === height(t) : standsAt(t, q.z) || (water && q.z === 0)) return;
    const free = (z: number) => !this.occupied(q.x, q.y, q.room, q, z);
    const below = floors(t).filter((z) => z < q.z && free(z)).pop();
    if (below !== undefined) return this.moveTo(q, q.x, q.y, below, false, false, true);
    if (t.i && item(t.i)?.seat && height(t) < q.z && free(height(t))) return this.moveTo(q, q.x, q.y, height(t), true, false, true);
    if (water && free(0)) return this.moveTo(q, q.x, q.y, 0, false, false, true);
    const [x, y] = spawnTile(g, (tx, ty) => this.occupied(tx, ty, q.room, q), [q.x, q.y]);
    this.moveTo(q, x, y, ground(at(g, x, y)!), false, false, true);
  }

  /** Is (x, y) a tile marked to tidy where a home could go? Then the square it is marked in, to check again after a change. */
  marked(room: number, x: number, y: number) {
    if (room >= 0) return null;
    const s = siteToDo(this.island, x, y, 6);
    return s?.work.some(([a, b]) => a === x && b === y) ? s.at : null;
  }

  /** A marked tile that a change made flat, empty grass counts for the request to tidy a place for a home. */
  tidied(mark: [number, number] | null, x: number, y: number) {
    if (mark && !siteWork(this.island, ...mark)?.some(([a, b]) => a === x && b === y)) this.progress({ event: 'tidy' });
  }

  /** The campfire someone sits beside on the ground, as "x,y" so two can be compared, or null. */
  fireside(p: Player) {
    if (!p.sit) return null;
    const g = gridOf(this.island, p.room);
    if (item(at(g, p.x, p.y)?.i ?? '')?.seat) return null;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (item(at(g, p.x + dx, p.y + dy)?.i ?? '')?.shape === 'campfire') return `${p.room},${p.x + dx},${p.y + dy}`;
    }
    return null;
  }

  /** Is someone else sitting on the same (joined) sofa? */
  sofaFriend(p: Player) {
    const g = gridOf(this.island, p.room);
    const seen = new Set<string>();
    const stack = [[p.x, p.y]];
    while (stack.length) {
      const [x, y] = stack.pop()!;
      const k = `${x},${y}`;
      if (seen.has(k) || at(g, x, y)?.i !== 'sofa') continue;
      seen.add(k);
      for (const q of this.players.values()) if (q !== p && q.room === p.room && q.sit && q.x === x && q.y === y) return true;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return false;
  }

  /** Pets whose owner is here make a wish now and then. Called every second. */
  wishes(now: number) {
    this.island.plots.forEach((plot, i) => {
      if (!plot.pet || plot.pet.wish || !plot.owner) return;
      const owner = plot.owner.fp;
      if (![...this.players.values()].some((q) => q.fp === owner)) return;
      const due = this.nextWish.get(i);
      if (due === undefined) return void this.nextWish.set(i, now + this.lobby.cfg.wishMs / 4);
      if (now < due) return;
      plot.pet.wish = WISHES[Math.floor(Math.random() * WISHES.length)].id;
      this.broadcast({ type: 'plots', plots: this.publicPlots() });
    });
  }

  /** The owner did what their pet wished for. */
  petWish(p: Player, ev: { place?: string; event?: string }) {
    const plot = this.plotOf(p.fp);
    const wish = WISHES.find((w) => w.id === plot?.pet?.wish);
    if (!plot?.pet || !wish || !requestMatches(wish, ev)) return;
    delete plot.pet.wish;
    this.nextWish.set(this.island.plots.indexOf(plot), this.lobby.now() + this.lobby.cfg.wishMs);
    this.broadcast({ type: 'plots', plots: this.publicPlots() });
  }

  progress(ev: { place?: string; shared?: boolean; room?: boolean; event?: string }) {
    const is = this.island;
    let changed = false;
    let done: string | undefined;
    for (const r of REQUESTS) {
      const n = is.progress[r.id] ?? 0;
      if (n >= r.goal || !requestOpen(r, is.progress, is.size) || !requestMatches(r, ev)) continue;
      is.progress[r.id] = n + 1;
      changed = true;
      if (n + 1 >= r.goal) {
        done = r.id;
        for (const u of r.unlocks) if (!is.unlocked.includes(u)) is.unlocked.push(u);
        if (r.rare) for (const q of this.players.values()) {
          this.bagAdd(q.fp, r.rare);
          this.send(q, { type: 'gift', item: r.rare, from: 'The island' });
        }
      }
    }
    if (changed) this.broadcast({ type: 'requests', progress: is.progress, unlocked: is.unlocked, done });
    const v = this.villager;
    const ask = ASKS.find((a) => a.id === v?.ask);
    if (v && ask && requestMatches(ask, ev)) {
      v.n++;
      if (v.n >= ask.goal) this.villagerDone();
      else this.broadcast({ type: 'villager', villager: this.villagerView() });
    }
  }
}
