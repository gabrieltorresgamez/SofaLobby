// Running islands and every server check, in one place. Players' devices are never trusted:
// each message is parsed, rate limited, stamped with its sender and checked against the rules.

import { createHash, randomBytes } from 'node:crypto';
import { item, LIMITS, REQUESTS, requestMatches, type Size } from '../shared/content.ts';
import {
  at, canBuildAt, findPath, generate, isShared, placeDeny, place, remove, removeDeny, spawnTile, top, type Island,
} from '../shared/island.ts';
import { parse, type Char, type ClientMsg, type FailReason, type PlayerView, type ServerMsg } from '../shared/protocol.ts';
import { fromSave, toSave } from '../shared/save.ts';

export interface Settings {
  maxPlayers: number;
  maxIslands: number;
  expiryMs: number;
  autosaveMs: number;
  idleMs: number;
  ratePerSec: number;
  rateBurst: number;
}

const DEFAULTS: Settings = {
  maxPlayers: 6, maxIslands: 20, expiryMs: 10 * 60_000, autosaveMs: 60_000, idleMs: 120_000, ratePerSec: 15, rateBurst: 40,
};

export interface Conn { send(text: string): void; close(): void }

interface Undo { kind: 'place' | 'remove'; x: number; y: number; thing: string }

interface Player {
  id: string;
  conn: Conn;
  fp: string;
  char: Char;
  x: number;
  y: number;
  sit: boolean;
  idle: boolean;
  noBuild: boolean;
  lastActive: number;
  undo: Undo[];
}

const hex = (n: number) => randomBytes(n).toString('hex');
const newCode = () => randomBytes(16).toString('base64url');
const fingerprint = (islandId: string, key: string) => createHash('sha256').update(`${islandId}:${key}`).digest('hex');
const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

export class Lobby {
  islands = new Map<string, Game>();
  closed = new Set<string>();
  cfg: Settings;
  now: () => number;
  log: (event: string) => void;

  constructor(cfg: Partial<Settings> = {}, now = Date.now, log = (e: string) => console.log(`${new Date().toISOString()} ${e}`)) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.now = now;
    this.log = log;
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
          g.broadcast({ type: 'player', player: g.view(p) });
        }
      }
      if (now - g.lastAutosave >= this.cfg.autosaveMs) {
        g.lastAutosave = now;
        const host = [...g.players.values()].find((p) => p.fp === g.hostFp);
        if (host) g.send(host, { type: 'autosave', save: toSave(g.island) });
      }
    }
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
        island = generate(randomBytes(4).readUInt32LE(), msg.size as Size, msg.name, hex(16));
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
    if (typeof res === 'string') return this.fail(res, res === 'full' ? { cap: L.cfg.maxPlayers } : {});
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
  emptySince: number | null = null;
  lastAutosave: number;

  constructor(lobby: Lobby, island: Island, hostFp: string) {
    this.lobby = lobby;
    this.island = island;
    this.hostFp = hostFp;
    this.code = newCode();
    this.lastAutosave = lobby.now();
    this.emptySince = lobby.now();
  }

  send(p: Player, msg: ServerMsg) {
    p.conn.send(JSON.stringify(msg));
  }

  broadcast(msg: ServerMsg, to: (p: Player) => boolean = () => true) {
    const text = JSON.stringify(msg);
    for (const p of this.players.values()) if (to(p)) p.conn.send(text);
  }

  view(p: Player): PlayerView {
    return {
      id: p.id, fp: p.fp, ...p.char, x: p.x, y: p.y, sit: p.sit, idle: p.idle, host: p.fp === this.hostFp, noBuild: p.noBuild,
    };
  }

  plotOf(fp: string) {
    return this.island.plots.find((pl) => pl.owner?.fp === fp);
  }

  occupied(x: number, y: number, except?: Player) {
    for (const p of this.players.values()) if (p !== except && p.x === x && p.y === y) return true;
    return false;
  }

  hears(a: Player, b: Player) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= LIMITS.hearing;
  }

  join(s: Session, key: string, char: Char): Player | FailReason {
    const fp = fingerprint(this.island.id, key);
    if (this.bans.has(fp)) return 'removed';
    const same = [...this.players.values()].find((p) => p.fp === fp);
    // the same device again (another tab, or a reconnect before the old socket closed)
    if (same) this.remove(same, 'elsewhere');
    if (this.players.size >= this.lobby.cfg.maxPlayers) return 'full';
    if ([...this.players.values()].some((p) => sameName(p.char.name, char.name))) return 'name';
    const [x, y] = spawnTile(this.island, (tx, ty) => this.occupied(tx, ty));
    const p: Player = {
      id: hex(4), conn: s.conn, fp, char, x, y, sit: false, idle: false, noBuild: false,
      lastActive: this.lobby.now(), undo: [],
    };
    const plot = this.plotOf(fp);
    if (plot) plot.owner = { fp, name: char.name, motto: char.motto };
    this.players.set(p.id, p);
    this.sessions.set(p.id, s);
    this.emptySince = null;
    this.send(p, {
      type: 'welcome', you: p.id, code: this.code, host: fp === this.hostFp, island: this.island,
      players: [...this.players.values()].map((q) => this.view(q)),
    });
    this.broadcast({ type: 'joined', player: this.view(p) }, (q) => q !== p);
    if (plot) this.broadcast({ type: 'plots', plots: this.island.plots });
    return p;
  }

  leave(p: Player) {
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
      this.broadcast({ type: 'player', player: this.view(p) });
    }
    const is = this.island;
    switch (m.type) {
      case 'walk': {
        const path = findPath(is, [p.x, p.y], [m.x, m.y], { blocked: (x, y) => this.occupied(x, y, p) });
        if (!path) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        return this.moveTo(p, m.x, m.y, false);
      }
      case 'sit': {
        const t = at(is, m.x, m.y);
        if (!t?.i || !item(t.i)?.seat) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        if (this.occupied(m.x, m.y, p)) return this.deny(p, 'seat', { x: m.x, y: m.y });
        if (!findPath(is, [p.x, p.y], [m.x, m.y], { seat: true })) return this.deny(p, 'blocked', { x: m.x, y: m.y });
        this.moveTo(p, m.x, m.y, true);
        if (t.i === 'sofa' && this.sofaFriend(p)) this.progress({ event: 'sofa-together' });
        return;
      }
      case 'place':
      case 'remove': {
        if (!this.mayBuild(p, m.x, m.y)) return;
        const t = at(is, m.x, m.y)!;
        if (m.type === 'place') {
          const why = placeDeny(is, m.x, m.y, m.thing);
          if (why) return this.deny(p, why, { x: m.x, y: m.y });
          place(is, m.x, m.y, m.thing);
          this.pushUndo(p, { kind: 'place', x: m.x, y: m.y, thing: m.thing });
          this.tileChanged(p, m.x, m.y);
          return this.progress({ place: m.thing, shared: isShared(is, m.x, m.y) });
        }
        const why = removeDeny(is, m.x, m.y);
        if (why) return this.deny(p, why, { x: m.x, y: m.y });
        const thing = t.i ?? top(t);
        remove(is, m.x, m.y);
        this.pushUndo(p, { kind: 'remove', x: m.x, y: m.y, thing });
        return this.tileChanged(p, m.x, m.y);
      }
      case 'undo': {
        const u = p.undo.pop();
        if (!u) return this.deny(p, 'undo');
        if (!this.mayBuild(p, u.x, u.y)) return;
        const t = at(is, u.x, u.y)!;
        if (u.kind === 'place') {
          if ((t.i ?? top(t)) !== u.thing || removeDeny(is, u.x, u.y)) return this.deny(p, 'undo');
          remove(is, u.x, u.y);
        } else {
          if (placeDeny(is, u.x, u.y, u.thing)) return this.deny(p, 'undo');
          place(is, u.x, u.y, u.thing);
        }
        return this.tileChanged(p, u.x, u.y);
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
      case 'act':
        return this.broadcast({ type: 'act', id: p.id, kind: m.kind });
      case 'char': {
        if ([...this.players.values()].some((q) => q !== p && sameName(q.char.name, m.char.name))) return this.deny(p, 'name');
        p.char = m.char;
        const plot = this.plotOf(p.fp);
        if (plot) {
          plot.owner = { fp: p.fp, name: m.char.name, motto: m.char.motto };
          this.broadcast({ type: 'plots', plots: is.plots });
        }
        return this.broadcast({ type: 'player', player: this.view(p) });
      }
      case 'claim': {
        const plot = is.plots[m.plot];
        if (this.plotOf(p.fp)) return this.deny(p, 'hasplot');
        if (plot.owner) return this.deny(p, is.plots.every((pl) => pl.owner) ? 'plots-full' : 'taken');
        plot.owner = { fp: p.fp, name: p.char.name, motto: p.char.motto };
        return this.broadcast({ type: 'plots', plots: is.plots });
      }
      case 'rights': {
        const plot = this.plotOf(p.fp);
        const to = this.players.get(m.id);
        if (!plot || !to || to === p) return this.deny(p, 'rights');
        plot.friends = plot.friends.filter((f) => f !== to.fp);
        if (m.on) plot.friends.push(to.fp);
        return this.broadcast({ type: 'plots', plots: is.plots });
      }
      case 'adopt': {
        const plot = this.plotOf(p.fp);
        if (!is.unlocked.includes('pet')) return this.deny(p, 'pet-locked');
        if (!plot) return this.deny(p, 'pet-home');
        if (plot.pet) return this.deny(p, 'pet-has');
        plot.pet = true;
        return this.broadcast({ type: 'plots', plots: is.plots });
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
        return this.broadcast({ type: 'player', player: this.view(to) });
      }
      case 'free': {
        const plot = is.plots[m.plot];
        delete plot.owner;
        plot.friends = [];
        plot.pet = false;
        return this.broadcast({ type: 'plots', plots: is.plots });
      }
      case 'hand': {
        const plot = is.plots[m.plot];
        const to = this.players.get(m.id);
        if (!to || this.plotOf(to.fp)) return this.deny(p, 'hand');
        plot.owner = { fp: to.fp, name: to.char.name, motto: to.char.motto };
        return this.broadcast({ type: 'plots', plots: is.plots });
      }
      case 'relink': {
        this.lobby.islands.delete(this.code);
        this.code = newCode();
        this.lobby.islands.set(this.code, this);
        return this.broadcast({ type: 'code', code: this.code });
      }
      case 'save':
        return this.send(p, { type: 'save', save: toSave(is) });
    }
  }

  moveTo(p: Player, x: number, y: number, sit: boolean) {
    p.x = x;
    p.y = y;
    p.sit = sit;
    this.broadcast({ type: 'moved', id: p.id, x, y, sit });
  }

  /** Building rights, the host's building switch and occupied tiles. */
  mayBuild(p: Player, x: number, y: number) {
    if (p.noBuild) return this.deny(p, 'nobuild'), false;
    if (!at(this.island, x, y)) return this.deny(p, 'out'), false;
    if (!canBuildAt(this.island, x, y, p.fp)) {
      const owner = this.island.plots.find((pl) => pl.owner && x >= pl.x && y >= pl.y && x < pl.x + LIMITS.plotSize && y < pl.y + LIMITS.plotSize)!.owner!;
      return this.deny(p, 'plot', { x, y, name: owner.name }), false;
    }
    if (this.occupied(x, y)) return this.deny(p, 'occupied', { x, y }), false;
    return true;
  }

  pushUndo(p: Player, u: Undo) {
    p.undo.push(u);
    if (p.undo.length > 20) p.undo.shift();
  }

  tileChanged(p: Player, x: number, y: number) {
    this.broadcast({ type: 'tile', x, y, tile: at(this.island, x, y)!, by: p.id });
  }

  /** Is someone else sitting on the same (joined) sofa? */
  sofaFriend(p: Player) {
    const seen = new Set<string>();
    const stack = [[p.x, p.y]];
    while (stack.length) {
      const [x, y] = stack.pop()!;
      const k = `${x},${y}`;
      if (seen.has(k) || at(this.island, x, y)?.i !== 'sofa') continue;
      seen.add(k);
      for (const q of this.players.values()) if (q !== p && q.sit && q.x === x && q.y === y) return true;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return false;
  }

  progress(ev: { place?: string; shared?: boolean; event?: string }) {
    const is = this.island;
    let changed = false;
    let done: string | undefined;
    for (const r of REQUESTS) {
      const n = is.progress[r.id] ?? 0;
      if (n >= r.goal || !requestMatches(r, ev)) continue;
      is.progress[r.id] = n + 1;
      changed = true;
      if (n + 1 >= r.goal) {
        done = r.id;
        for (const u of r.unlocks) if (!is.unlocked.includes(u)) is.unlocked.push(u);
      }
    }
    if (changed) this.broadcast({ type: 'requests', progress: is.progress, unlocked: is.unlocked, done });
  }
}
