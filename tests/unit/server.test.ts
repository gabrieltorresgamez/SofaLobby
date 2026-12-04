import { describe, expect, it } from 'vitest';
import { at, dayOf, EXIT, findPath, generate, gridOf, ground, isShared, isWater, plotAt, shallow, siteWork, walkable, type Island } from '../../shared/island.ts';
import type { Char, ServerMsg } from '../../shared/protocol.ts';
import { toSave } from '../../shared/save.ts';
import { LIMITS, VILLAGERS, WISHES } from '../../shared/content.ts';
import { Lobby, weatherKind, type Game, type Settings } from '../../server/game.ts';
import { tidy } from './tidy.ts';

const key = (c: string) => c.repeat(64);
const ch = (name: string): Char => ({ name, skin: 1, colour: 'aqua', hat: 'none', motto: `${name}'s motto` });

/** Make a home on the i-th flat patch of a new island. A home takes the first free plot slot, which then moves to it. */
// a claim on the i-th patch, tidied first as a player would: the patches come with a little work to do
const home = (g: Game, i: number) => {
  tidy(g.island, g.island.plots[i].x, g.island.plots[i].y);
  return { type: 'claim', x: g.island.plots[i].x, y: g.island.plots[i].y };
};

function world(cfg: Partial<Settings> = {}, getJson = async (_url: string): Promise<unknown> => { throw new Error('no network in tests'); }) {
  let t = 1_000_000;
  const logs: string[] = [];
  const lobby = new Lobby(cfg, () => t, (e) => logs.push(e), getJson);
  const client = () => {
    const c = {
      inbox: [] as ServerMsg[],
      closed: false,
      session: null as unknown as ReturnType<Lobby['connect']>,
      send(m: object) { c.session.receive(JSON.stringify(m)); },
      raw(s: string) { c.session.receive(s); },
      last<T extends ServerMsg['type']>(type: T) { return c.inbox.filter((m) => m.type === type).at(-1) as (ServerMsg & { type: T }) | undefined; },
      all<T extends ServerMsg['type']>(type: T) { return c.inbox.filter((m) => m.type === type) as Extract<ServerMsg, { type: T }>[]; },
      get id() { return c.last('welcome')!.you; },
    };
    c.session = lobby.connect({ send: (s) => c.inbox.push(JSON.parse(s)), close: () => { c.closed = true; c.session.closed(); } });
    return c;
  };
  const host = (k = 'a', name = 'Host', size = 'small') => {
    const c = client();
    c.send({ type: 'create', key: key(k), char: ch(name), name: 'Test Isle', size });
    return c;
  };
  const join = (code: string, k: string, name: string) => {
    const c = client();
    c.send({ type: 'join', key: key(k), char: ch(name), code });
    return c;
  };
  const game = (): Game => [...lobby.islands.values()][0];
  const advance = (ms: number) => { t += ms; };
  return { lobby, logs, client, host, join, game, advance };
}

/** A free shared grass tile with nothing on it, away from everyone, and off the patches kept for homes. */
function freeTile(is: Island, ok: (x: number, y: number) => boolean = () => true): [number, number] {
  const patch = (x: number, y: number) => is.plots.some((p) => x >= p.x && y >= p.y && x < p.x + LIMITS.plotSize && y < p.y + LIMITS.plotSize);
  for (let y = 0; y < is.w; y++) for (let x = 0; x < is.w; x++) {
    const t = at(is, x, y)!;
    if (!isWater(t) && t.b.length === 1 && t.b[0] === 'grass' && !t.i && isShared(is, x, y) && !patch(x, y) && ok(x, y)) return [x, y];
  }
  throw new Error('no free tile');
}
/** Puts a player on (x, y), on its ground unless z says another level. */
const put = (g: Game, id: string, x: number, y: number, z?: number) => {
  const p = g.players.get(id)!;
  return Object.assign(p, { x, y, z: z ?? ground(at(gridOf(g.island, p.room), x, y)!) });
};
/** The bag of player `id` as client c last heard it. */
const bagSeen = (c: { inbox: ServerMsg[] }, id: string) =>
  (c.inbox.filter((m) => m.type === 'player' && m.player.id === id).at(-1) as { player: { bag: unknown } } | undefined)?.player.bag;

/** A host and one guest on a fresh island. */
const w0 = () => {
  const w = world();
  const h = w.host();
  const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
  return { w, h, j, g: w.game() };
};

describe('islands and joining', () => {
  it('creates an island with a long random code and welcomes the host with the whole island', () => {
    const w = world();
    const h = w.host();
    const welcome = h.last('welcome')!;
    expect(welcome.host).toBe(true);
    expect(welcome.code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(welcome.island.tiles).toHaveLength(32 * 32);
    expect(w.logs).toContain('island created');
  });

  it('lets a joiner in with the current island, and tells everyone', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    expect(j.last('welcome')!.players.map((p) => p.name).sort()).toEqual(['Host', 'Mika']);
    expect(j.last('welcome')!.host).toBe(false);
    expect(h.last('joined')!.player.name).toBe('Mika');
  });

  it('refuses a bad code, a full island and a name already there', () => {
    const w = world({ maxPlayers: 2 });
    const h = w.host();
    const code = h.last('welcome')!.code;
    const bad = w.join('x'.repeat(22), 'b', 'Mika');
    expect(bad.last('fail')).toMatchObject({ reason: 'invalid' });
    expect(bad.closed).toBe(true);
    const same = w.join(code, 'c', 'host');
    expect(same.last('fail')).toMatchObject({ reason: 'name' });
    w.join(code, 'd', 'Mika');
    const third = w.join(code, 'e', 'Kai');
    expect(third.last('fail')).toMatchObject({ reason: 'full', cap: 2 });
  });

  it('takes one player for each home on the island, and never more than the server allows', () => {
    for (const [size, max, cap] of [['small', 10, 4], ['medium', 10, 6], ['huge', 10, 10], ['huge', 8, 8]] as const) {
      const w = world({ maxPlayers: max });
      const code = w.host('0', 'Host', size).last('welcome')!.code;
      for (let i = 1; i < cap; i++) expect(w.join(code, '123456789abcdef'[i], `P${i}`).last('welcome')).toBeDefined();
      expect(w.join(code, 'f', 'Late').last('fail')).toMatchObject({ reason: 'full', cap });
    }
  });

  it('makes the island the host saw in the preview, from its seed', () => {
    const w = world();
    const c = w.client();
    c.send({ type: 'create', key: key('a'), char: ch('Host'), name: 'Seeded', size: 'huge', seed: 1234 });
    expect(w.game().island.tiles).toEqual(generate(1234, 'huge', 'Seeded', 'x').tiles);
  });

  it('caps running islands to protect memory', () => {
    const w = world({ maxIslands: 1 });
    w.host('a');
    const second = w.host('b');
    expect(second.last('fail')).toMatchObject({ reason: 'busy' });
  });

  it('keeps the default for a setting left unset', () => {
    expect(new Lobby({ maxIslands: undefined, idleMs: 5 }).cfg).toMatchObject({ maxIslands: 20, idleMs: 5 });
  });

  it('keeps the island while someone is on it, and drops it 10 minutes after the last player leaves', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const j = w.join(code, 'b', 'Mika');
    h.session.closed();
    w.advance(11 * 60_000);
    w.lobby.tick();
    expect(w.lobby.islands.size).toBe(1);
    j.session.closed();
    w.advance(9 * 60_000);
    w.lobby.tick();
    expect(w.lobby.islands.size).toBe(1);
    w.advance(60_000);
    w.lobby.tick();
    expect(w.lobby.islands.size).toBe(0);
    expect(w.join(code, 'c', 'Kai').last('fail')).toMatchObject({ reason: 'closed' });
  });

  it('replaces the island link: the old one stops working, players stay', () => {
    const w = world();
    const h = w.host();
    const old = h.last('welcome')!.code;
    const j = w.join(old, 'b', 'Mika');
    h.send({ type: 'relink' });
    const fresh = j.last('code')!.code;
    expect(fresh).not.toBe(old);
    expect(w.join(old, 'c', 'Kai').last('fail')).toMatchObject({ reason: 'invalid' });
    expect(w.join(fresh, 'c', 'Kai').last('welcome')).toBeDefined();
  });
});

describe('message checks on the server', () => {
  it('rejects unknown, junk and oversized messages, and logs only the event', () => {
    const w = world();
    const h = w.host();
    const before = h.inbox.length;
    h.raw('{"type":"teleport","x":1}');
    h.raw('garbage');
    h.raw(JSON.stringify({ type: 'chat', text: 'x'.repeat(3000), mode: 'say' }));
    expect(h.inbox.length).toBe(before);
    expect(w.logs.filter((l) => l.startsWith('message rejected'))).toHaveLength(3);
  });

  it('rejects messages that come too fast', () => {
    const w = world({ ratePerSec: 5, rateBurst: 10 });
    const h = w.host();
    for (let i = 0; i < 30; i++) h.send({ type: 'act', kind: 'wave' });
    expect(h.all('act').length).toBeLessThanOrEqual(10);
    expect(w.logs).toContain('message rejected (rate)');
    w.advance(2000);
    h.send({ type: 'act', kind: 'wave' });
    expect(h.all('act').length).toBeLessThanOrEqual(11);
  });

  it('stamps the real sender on every message', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    j.send({ type: 'chat', text: 'I am the host', mode: 'shout', from: h.id, name: 'Host' });
    expect(h.last('chat')).toMatchObject({ from: j.id, name: 'Mika', text: 'I am the host' });
  });

  it('lets only the host save, kick, ban, free plots or replace the link', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    for (const m of [{ type: 'save' }, { type: 'kick', id: h.id }, { type: 'ban', id: h.id }, { type: 'relink' }, { type: 'free', plot: 0 }]) {
      j.send(m);
      expect(j.last('deny')).toMatchObject({ reason: 'host' });
    }
    expect(j.last('save')).toBeUndefined();
    expect(h.closed).toBe(false);
  });

  it('refuses joining twice or acting before joining', () => {
    const w = world();
    const c = w.client();
    c.send({ type: 'walk', x: 1, y: 1 });
    expect(c.inbox).toHaveLength(0);
    const h = w.host();
    h.send({ type: 'join', key: key('9'), char: ch('Z'), code: h.last('welcome')!.code });
    expect(w.logs).toContain('message rejected (state)');
  });
});

describe('chat', () => {
  it('passes a line only to players within 8 tiles, and a whisper only to its receiver', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const near = w.join(code, 'b', 'Near');
    const far = w.join(code, 'c', 'Far');
    const g = w.game();
    put(g, h.id, 10, 10);
    put(g, near.id, 15, 18);
    put(g, far.id, 19, 10);
    h.send({ type: 'chat', text: 'hello nearby', mode: 'say' });
    expect(h.last('chat')?.text).toBe('hello nearby');
    expect(near.last('chat')?.text).toBe('hello nearby');
    expect(far.last('chat')).toBeUndefined();
    h.send({ type: 'chat', text: 'psst', mode: 'whisper', to: far.id });
    expect(far.last('chat')).toMatchObject({ text: 'psst', mode: 'whisper' });
    expect(near.last('chat')?.text).toBe('hello nearby');
    h.send({ type: 'chat', text: 'EVERYONE', mode: 'shout' });
    expect(near.last('chat')?.text).toBe('EVERYONE');
    expect(far.last('chat')?.text).toBe('EVERYONE');
    // typing shows only to those who would hear
    h.send({ type: 'typing', on: true });
    expect(near.last('typing')).toMatchObject({ id: h.id, on: true });
    expect(far.last('typing')).toBeUndefined();
  });

  it('never writes chat, names or mottos to the log', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    j.send({ type: 'chat', text: 'secret words', mode: 'shout' });
    const log = w.logs.join('\n');
    for (const s of ['secret words', 'Mika', 'Host', 'motto', 'Test Isle']) expect(log).not.toContain(s);
  });
});

describe('walking, sitting and building', () => {
  it('walks along a real path and refuses a blocked tile', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const [x, y] = freeTile(g.island);
    h.send({ type: 'walk', x, y });
    expect(h.last('moved')).toMatchObject({ id: h.id, x, y, sit: false });
    const water = g.island.tiles.findIndex((t) => isWater(t));
    h.send({ type: 'walk', x: water % g.island.w, y: Math.floor(water / g.island.w) });
    expect(h.last('deny')).toMatchObject({ reason: 'blocked' });
  });

  it('places and removes for everyone to see, and undoes the sender\'s own last action', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    h.send({ type: 'place', x, y, thing: 'wood' });
    expect(j.last('tile')).toMatchObject({ x, y, tile: { b: ['grass', 'wood'] }, by: h.id });
    j.send({ type: 'place', x, y, thing: 'roof' });
    h.send({ type: 'undo' });
    expect(h.last('deny')).toMatchObject({ reason: 'undo' }); // the top is no longer the host's wood
    j.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'wood']);
    h.send({ type: 'remove', x, y });
    expect(at(g.island, x, y)!.b).toEqual(['grass']);
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'wood']);
  });

  it('plants a tree on the day, so it grows; a tree taken up and put back by undo keeps its age, a wild one stays grown', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const day = dayOf(1_000_000);
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    h.send({ type: 'place', x, y, thing: 'tree' });
    expect(h.last('tile')).toMatchObject({ tile: { i: 'tree', p: day } });
    h.send({ type: 'remove', x, y });
    expect(at(g.island, x, y)!.p).toBeUndefined();
    w.advance(2 * 86_400_000);
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)).toMatchObject({ i: 'tree', p: day }); // planted then, not now
    const wild = g.island.tiles.findIndex((t, i) => t.i === 'tree' && t.p === undefined && !g.occupied(i % g.island.w, (i / g.island.w) | 0));
    const [wx, wy] = [wild % g.island.w, (wild / g.island.w) | 0];
    h.send({ type: 'remove', x: wx, y: wy });
    h.send({ type: 'undo' });
    expect(at(g.island, wx, wy)).toEqual({ b: g.island.tiles[wild].b, i: 'tree' }); // no planting day: still grown
  });

  it('flips a switch for the player next to it, and opens and closes the gates near it on the same land', () => {
    const { h, g, j } = w0();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty) && [[1, 0], [2, 0], [3, 0], [-1, 0], [0, 1]].every(([dx, dy]) => {
      const t = at(g.island, tx + dx, ty + dy);
      return t && !isWater(t) && !t.i && plotAt(g.island, tx + dx, ty + dy) < 0 && !g.occupied(tx + dx, ty + dy);
    }));
    g.island.tiles[y * g.island.w + x].i = 'switch';
    g.island.tiles[y * g.island.w + x + 2].i = 'gate';
    g.island.tiles[y * g.island.w + x + 3].i = 'gate';
    put(g, h.id, x - 1, y);
    put(g, j.id, x + 3, y + 1);
    j.send({ type: 'use', x, y });
    expect(j.last('deny')).toMatchObject({ reason: 'far' });
    h.send({ type: 'use', x, y });
    expect(at(g.island, x, y)!.i).toBe('switch-on');
    expect(at(g.island, x + 2, y)!.i).toBe('gate-open');
    expect(j.all('tile').some((m) => m.x === x + 3 && m.tile.i === 'gate-open')).toBe(true);
    put(g, j.id, x + 3, y); // someone stands in an open gate: it stays open
    h.send({ type: 'use', x, y });
    expect(at(g.island, x, y)!.i).toBe('switch');
    expect(at(g.island, x + 2, y)!.i).toBe('gate');
    expect(at(g.island, x + 3, y)!.i).toBe('gate-open');
    h.send({ type: 'use', x: x + 2, y });
    expect(h.last('deny')).toMatchObject({ reason: 'blocked' });
  });

  it('swims in shallow water by the shore, but not out to sea', () => {
    const { h, g } = w0();
    const me = g.players.get(h.id)!;
    expect(isWater(at(g.island, 0, 0)!)).toBe(true);
    h.send({ type: 'walk', x: 0, y: 0 });
    expect(h.last('deny')).toMatchObject({ reason: 'blocked' });
    let swim: [number, number] | undefined;
    for (let y = 0; y < g.island.w && !swim; y++) for (let x = 0; x < g.island.w && !swim; x++) {
      if (shallow(g.island, x, y) && findPath(g.island, [me.x, me.y], [x, y])) swim = [x, y];
    }
    h.send({ type: 'walk', x: swim![0], y: swim![1] });
    expect([me.x, me.y]).toEqual(swim);
  });

  it('opens a little island\'s chest once, for the first player there, with a rare item and a request done', () => {
    const w = world();
    const h = w.host('a', 'Host', 'large');
    const g = w.game();
    const i = g.island.tiles.findIndex((t) => t.i === 'chest');
    const [x, y] = [i % g.island.w, (i / g.island.w) | 0];
    h.send({ type: 'use', x, y });
    expect(h.last('deny')).toMatchObject({ reason: 'far' });
    put(g, h.id, x + 1, y);
    h.send({ type: 'use', x, y });
    expect(at(g.island, x, y)!.i).toBe('chest-open');
    expect(h.last('gift')).toMatchObject({ from: 'chest' });
    expect(Object.values(g.island.bags[g.players.get(h.id)!.fp])).toEqual([1]);
    expect(h.last('requests')).toMatchObject({ done: 'islet' });
    expect(g.island.unlocked).toContain('wild');
    h.send({ type: 'use', x, y });
    expect(h.last('deny')).toMatchObject({ reason: 'chest-empty' });
  });

  it('sends a walk that ends on a teleporter on to the next free one', () => {
    const { h, g, j } = w0();
    const free = (tx: number, ty: number) => !g.occupied(tx, ty);
    const land = (tx: number, ty: number) => { const t = at(g.island, tx, ty); return !!t && t.b.length === 1 && !t.i && free(tx, ty); };
    const a = freeTile(g.island, (tx, ty) => free(tx, ty) && land(tx - 1, ty));
    const b = freeTile(g.island, (tx, ty) => free(tx, ty) && ty > a[1] + 3);
    for (const [x, y] of [a, b]) g.island.tiles[y * g.island.w + x].i = 'teleporter';
    put(g, h.id, a[0] - 1, a[1]);
    h.send({ type: 'walk', x: a[0], y: a[1] });
    expect(h.last('deny')).toBeUndefined();
    expect(g.players.get(h.id)).toMatchObject({ x: b[0], y: b[1] });
    expect(j.last('moved')).toMatchObject({ id: h.id, x: b[0], y: b[1], jump: true });
    h.send({ type: 'walk', x: b[0], y: b[1] }); // standing on it already: no walk, no jump
    expect(g.players.get(h.id)).toMatchObject({ x: b[0], y: b[1] });
  });

  it('brings a villager now and then, whose ask, once done, gives everyone here a rare item', () => {
    const { w, h, j, g } = w0();
    w.lobby.tick();
    expect(g.villager).toBeNull();
    w.advance(60_000);
    w.lobby.tick();
    const v = g.villager!;
    expect(VILLAGERS).toContain(v.name);
    expect(j.last('villager')!.villager).toMatchObject({ name: v.name, n: 0 });
    expect(g.occupied(v.x, v.y)).toBe(true); // nobody walks or builds on the villager
    const late = w.join(h.last('welcome')!.code, 'c', 'Cleo');
    expect(late.last('welcome')!.villager).toMatchObject({ name: v.name });
    expect(late.last('welcome')!.island.bags).toEqual({}); // bags come with each player, not all at once
    const [x0, y0] = [v.x, v.y];
    for (let i = 0; i < 10 && v.x === x0 && v.y === y0; i++) { w.advance(3000); w.lobby.tick(); }
    expect([v.x, v.y]).not.toEqual([x0, y0]);
    expect(plotAt(g.island, v.x, v.y)).toBe(-1); // it keeps to shared land

    v.ask = 'v-lanterns';
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    j.send({ type: 'place', x, y, thing: 'lantern' });
    expect(h.last('villager')!.villager).toMatchObject({ n: 1 });
    const [x2, y2] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    h.send({ type: 'place', x: x2, y: y2, thing: 'lantern' });
    expect(g.villager).toBeNull();
    expect(h.last('villager')!.villager).toBeNull();
    for (const c of [h, j, late]) {
      const gift = c.last('gift')!;
      expect(gift.from).toBe(v.name);
      expect(bagSeen(c, c.id)).toEqual({ [gift.item]: 1 });
    }
    expect(toSave(g.island).island.bags[g.players.get(h.id)!.fp]).toEqual({ [h.last('gift')!.item]: 1 });
    w.advance(299_000);
    w.lobby.tick();
    expect(g.villager).toBeNull(); // the next one comes after five minutes
  });

  it('builds a rare item only from the builder\'s bag and on their own plot, and gives it back when taken off', () => {
    const { h, g } = w0();
    const fp = g.players.get(h.id)!.fp;
    h.send(home(g, 0));
    const plot = g.island.plots[0];
    const [px, py] = [plot.x + 1, plot.y + 1];
    at(g.island, px, py)!.b = ['grass'];
    delete at(g.island, px, py)!.i;
    h.send({ type: 'place', x: px, y: py, thing: 'golden-sofa' });
    expect(h.last('deny')).toMatchObject({ reason: 'rare-none' });
    g.island.bags[fp] = { 'golden-sofa': 1 };
    const [sx, sy] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    h.send({ type: 'place', x: sx, y: sy, thing: 'golden-sofa' });
    expect(h.last('deny')).toMatchObject({ reason: 'rare-plot' }); // not on shared land
    h.send({ type: 'place', x: px, y: py, thing: 'golden-sofa' });
    expect(at(g.island, px, py)!.i).toBe('golden-sofa');
    expect(g.island.bags[fp]).toEqual({});
    expect(bagSeen(h, h.id)).toEqual({});
    h.send({ type: 'undo' });
    expect(at(g.island, px, py)!.i).toBeUndefined();
    expect(g.island.bags[fp]).toEqual({ 'golden-sofa': 1 });
    h.send({ type: 'place', x: px, y: py, thing: 'golden-sofa' });
    h.send({ type: 'free', plot: 0 }); // freed: the sofa goes back to its owner
    expect(at(g.island, px, py)!.i).toBeUndefined();
    expect(g.island.bags[fp]).toEqual({ 'golden-sofa': 1 });
  });

  it('trades rare items between two players when the other accepts, and not when they turn it down', () => {
    const { h, j, g } = w0();
    const [hf, jf] = [g.players.get(h.id)!.fp, g.players.get(j.id)!.fp];
    g.island.bags[hf] = { 'golden-tree': 2 };
    g.island.bags[jf] = { 'golden-bench': 1 };
    h.send({ type: 'offer', id: j.id, give: '', want: '' });
    expect(h.last('deny')).toMatchObject({ reason: 'offer' });
    h.send({ type: 'offer', id: j.id, give: 'golden-sofa', want: '' });
    expect(h.last('deny')).toMatchObject({ reason: 'rare-none' });
    h.send({ type: 'offer', id: j.id, give: 'golden-tree', want: 'golden-lantern' });
    expect(h.last('deny')).toMatchObject({ reason: 'offer-gone', name: 'Mika' });
    h.send({ type: 'offer', id: j.id, give: 'golden-tree', want: 'golden-bench' });
    expect(j.last('offer')).toEqual({ type: 'offer', from: h.id, give: 'golden-tree', want: 'golden-bench' });
    j.send({ type: 'deal', id: h.id, on: false, give: 'golden-tree', want: 'golden-bench' });
    expect(h.last('deny')).toMatchObject({ reason: 'offer-no', name: 'Mika' });
    expect(g.island.bags[jf]).toEqual({ 'golden-bench': 1 });
    j.send({ type: 'deal', id: h.id, on: true, give: 'golden-tree', want: 'golden-bench' }); // the offer is gone once answered
    expect(j.last('deny')).toMatchObject({ reason: 'offer-gone' });
    h.send({ type: 'offer', id: j.id, give: 'golden-tree', want: 'golden-bench' });
    h.send({ type: 'offer', id: j.id, give: '', want: 'golden-bench' }); // swapped as j accepts the first
    j.send({ type: 'deal', id: h.id, on: true, give: 'golden-tree', want: 'golden-bench' });
    expect(j.last('deny')).toMatchObject({ reason: 'offer-gone' });
    expect(g.island.bags[jf]).toEqual({ 'golden-bench': 1 });
    h.send({ type: 'offer', id: j.id, give: 'golden-tree', want: 'golden-bench' });
    j.send({ type: 'deal', id: h.id, on: true, give: 'golden-tree', want: 'golden-bench' });
    expect(g.island.bags[hf]).toEqual({ 'golden-tree': 1, 'golden-bench': 1 });
    expect(g.island.bags[jf]).toEqual({ 'golden-tree': 1 });
    expect(h.last('traded')).toEqual({ type: 'traded', with: 'Mika', got: 'golden-bench', gave: 'golden-tree' });
    expect(bagSeen(h, j.id)).toEqual({ 'golden-tree': 1 }); // everyone sees what each player holds
    // a gift, and an offer that dies when its maker leaves
    h.send({ type: 'offer', id: j.id, give: 'golden-tree', want: '' });
    h.session.closed();
    j.send({ type: 'deal', id: h.id, on: true, give: 'golden-tree', want: '' });
    expect(j.last('deny')).toMatchObject({ reason: 'offer-gone' });
    expect(g.island.bags[jf]).toEqual({ 'golden-tree': 1 });
  });

  it('follows the host\'s city for the weather, tells only the host the city, and asks Open-Meteo every 15 minutes', async () => {
    const urls: string[] = [];
    let code = 61;
    const getJson = async (url: string) => {
      urls.push(url);
      if (url.includes('geocoding')) return url.includes('Nowhere') ? {} : { results: [{ name: 'Bern', country: 'Switzerland', latitude: 46.94809, longitude: 7.44744 }] };
      return { current: { weather_code: code } };
    };
    const w = world({}, getJson);
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    const settle = () => new Promise((r) => setTimeout(r, 0));
    j.send({ type: 'weather', city: 'Bern' });
    await settle();
    expect(urls).toEqual([]); // the host only
    h.send({ type: 'weather', city: 'Bern' });
    await settle();
    expect(urls[0]).toBe('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=Bern');
    expect(urls[1]).toBe('https://api.open-meteo.com/v1/forecast?latitude=46.95&longitude=7.45&current=weather_code'
      + '&daily=sunrise,sunset&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=2');
    expect(h.last('weather-city')).toEqual({ type: 'weather-city', city: 'Bern, Switzerland', sun: false });
    expect(j.last('weather')).toEqual({ type: 'weather', kind: 'rain' });
    expect(JSON.stringify(j.inbox)).not.toMatch(/Bern|46\.9/); // players get the weather, never the city
    expect(JSON.stringify(toSave(g.island))).not.toMatch(/Bern/);
    h.send({ type: 'weather', city: 'Nowhere' });
    expect(h.last('deny')).toMatchObject({ reason: 'weather-wait' }); // lookups are at least 10 seconds apart
    w.advance(10_000);
    h.send({ type: 'weather', city: 'Nowhere' });
    await settle();
    expect(h.last('deny')).toMatchObject({ reason: 'weather-city' });
    expect(g.weather!.city).toBe('Bern, Switzerland');

    code = 71;
    w.advance(14 * 60_000);
    w.lobby.tick();
    await settle();
    expect(urls).toHaveLength(3);
    w.advance(60_000);
    w.lobby.tick();
    await settle();
    expect(urls).toHaveLength(4);
    expect(j.last('weather')).toEqual({ type: 'weather', kind: 'snow' });
    const late = w.join(h.last('welcome')!.code, 'c', 'Cleo');
    expect(late.last('welcome')!.weather).toBe('snow');
    expect(late.last('weather-city')).toBeUndefined();
    h.send({ type: 'weather', city: '' });
    expect(j.last('weather')).toEqual({ type: 'weather', kind: null });
    expect(weatherKind(0)).toBe('clear');
    expect(weatherKind(3)).toBe('clouds');
    expect(weatherKind(45)).toBe('fog');
    expect(weatherKind(81)).toBe('rain');
    expect(weatherKind(86)).toBe('snow');
    expect(weatherKind(96)).toBe('storm');
  });

  it('leaves a rainbow when rain clears to a clear sky, until the next reading', async () => {
    let code = 61;
    const getJson = async (url: string) => (url.includes('geocoding') ? { results: [{ name: 'Bern', country: 'Switzerland', latitude: 46.9, longitude: 7.4 }] } : { current: { weather_code: code } });
    const w = world({}, getJson);
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const reading = async (c: number) => {
      code = c;
      w.advance(15 * 60_000);
      w.lobby.tick();
      await settle();
    };
    h.send({ type: 'weather', city: 'Bern' });
    await settle();
    expect(j.last('weather')).toEqual({ type: 'weather', kind: 'rain' });
    await reading(0);
    expect(j.last('weather')).toEqual({ type: 'weather', kind: 'clear', rainbow: true });
    expect(w.join(h.last('welcome')!.code, 'c', 'Cleo').last('welcome')).toMatchObject({ weather: 'clear', rainbow: true });
    await reading(0);
    expect(j.last('weather')).toEqual({ type: 'weather', kind: 'clear' }); // gone with the next reading
    await reading(61);
    await reading(3);
    expect(j.last('weather')).toEqual({ type: 'weather', kind: 'clouds' }); // none behind clouds
  });

  it('turns land into water and back, and undoes both', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty) && tx > 1 && ty > 1);
    h.send({ type: 'place', x, y, thing: 'water' });
    expect(h.last('tile')).toMatchObject({ x, y, tile: { b: [] } });
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass']);
    h.send({ type: 'place', x, y, thing: 'water' });
    h.send({ type: 'place', x, y, thing: 'sand' });
    expect(at(g.island, x, y)!.b).toEqual(['sand']);
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual([]); // filling is undone back to water
    h.send({ type: 'place', x: 0, y: 0, thing: 'grass' });
    expect(h.last('deny')).toMatchObject({ reason: 'edge' });
  });

  it('builds a roof in the air beside a wall, takes a block from the middle, and undoes both', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty) && !g.occupied(tx + 1, ty) && tx > 1 && ty > 1
      && at(g.island, tx + 1, ty)!.b.join() === 'grass' && !at(g.island, tx + 1, ty)!.i);
    for (let k = 0; k < 3; k++) h.send({ type: 'place', x, y, thing: 'wood' });
    h.send({ type: 'place', x: x + 1, y, thing: 'roof', z: 3 });
    expect(h.last('tile')).toMatchObject({ x: x + 1, y, tile: { b: ['grass', 'air', 'air', 'roof'] } });
    h.send({ type: 'place', x: x + 1, y, thing: 'roof', z: 5 });
    expect(h.last('deny')).toMatchObject({ reason: 'air' });
    h.send({ type: 'undo' });
    expect(at(g.island, x + 1, y)!.b).toEqual(['grass']);
    h.send({ type: 'remove', x, y, z: 2 });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'wood', 'air', 'wood']);
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'wood', 'wood', 'wood']);
    // a block put under an overhang that was already there is undone, as nothing was built on it since
    h.send({ type: 'remove', x, y, z: 1 });
    h.send({ type: 'place', x, y, thing: 'stone', z: 1 });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'stone', 'wood', 'wood']);
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'air', 'wood', 'wood']);
  });

  it('paints grass into sand in one go and undoes it back to grass', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty) && tx > 1 && ty > 1);
    h.send({ type: 'place', x, y, thing: 'sand' });
    expect(h.last('tile')).toMatchObject({ x, y, tile: { b: ['sand'] } });
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass']);
    // a removed top comes back on top, not painted over the ground under it
    at(g.island, x, y)!.b = ['sand', 'grass'];
    h.send({ type: 'remove', x, y });
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['sand', 'grass']);
  });

  it('lays a path into the grass, takes it up again, and undoes both', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty) && tx > 1 && ty > 1);
    h.send({ type: 'place', x, y, thing: 'path' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'path']);
    h.send({ type: 'remove', x, y });
    expect(at(g.island, x, y)!.b).toEqual(['grass']);
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'path']);
    h.send({ type: 'place', x, y, thing: 'wood' });
    expect(h.last('deny')).toMatchObject({ reason: 'laid' });
    h.send({ type: 'undo' });
    expect(at(g.island, x, y)!.b).toEqual(['grass']);
  });

  it('refuses building where someone stands, and for players whose building the host switched off', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    const me = g.players.get(j.id)!;
    j.send({ type: 'place', x: me.x, y: me.y, thing: 'wood' });
    expect(j.last('deny')).toMatchObject({ reason: 'occupied' });
    h.send({ type: 'nobuild', id: j.id, on: true });
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    j.send({ type: 'place', x, y, thing: 'wood' });
    expect(j.last('deny')).toMatchObject({ reason: 'nobuild' });
    h.send({ type: 'nobuild', id: j.id, on: false });
    j.send({ type: 'place', x, y, thing: 'wood' });
    expect(at(g.island, x, y)!.b).toEqual(['grass', 'wood']);
  });

  it('sits one player per seat', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty) && walkable(at(g.island, tx + 1, ty)));
    h.send({ type: 'place', x, y, thing: 'bench' });
    h.send({ type: 'sit', x, y });
    expect(h.last('moved')).toMatchObject({ x, y, sit: true });
    j.send({ type: 'sit', x, y });
    expect(j.last('deny')).toMatchObject({ reason: 'seat' });
  });
});

describe('roofs, ladders and falls', () => {
  /**
   * Four free grass tiles in a row and the row under them, away from everyone: a wall three high at x, a roof over x + 1
   * resting on it (ground at 1, its top at 4), and a ladder at x + 2 leaning on the roof.
   */
  const scene = (g: Game) => {
    const is = g.island;
    const [x, y] = freeTile(is, (tx, ty) => [0, 1, 2, 3].every((d) => [0, 1].every((e) => {
      const t = at(is, tx + d, ty + e);
      return !!t && t.b.length === 1 && t.b[0] === 'grass' && !t.i && isShared(is, tx + d, ty + e) && !g.occupied(tx + d, ty + e);
    })));
    at(is, x, y)!.b = ['grass', 'wood', 'wood', 'wood'];
    at(is, x + 1, y)!.b = ['grass', 'air', 'air', 'roof'];
    at(is, x + 2, y)!.i = 'ladder';
    return [x, y];
  };

  it('climbs a ladder onto a roof, and tells everyone the level', () => {
    const { h, j, g } = w0();
    const [x, y] = scene(g);
    put(g, h.id, x + 3, y);
    h.send({ type: 'walk', x: x + 1, y, z: 4 });
    expect(j.last('moved')).toMatchObject({ id: h.id, x: x + 1, y, z: 4, sit: false });
    expect(g.players.get(h.id)!.z).toBe(4);
    j.send({ type: 'walk', x: x + 1, y, z: 2 }); // no floor there
    expect(j.last('deny')).toMatchObject({ reason: 'blocked' });
  });

  it('counts climbing onto a roof, then each tumble off one, jumps down included, for the roof requests', () => {
    const { h, g } = w0();
    const [x, y] = scene(g);
    put(g, h.id, x + 3, y);
    h.send({ type: 'walk', x: x + 1, y, z: 4 });
    expect(g.island.progress.roof).toBe(1);
    expect(g.island.unlocked).toContain('parasol');
    h.send({ type: 'remove', x: x + 1, y, z: 3 }); // the roof goes from under the feet
    expect(g.island.progress.tumble).toBe(1);
    at(g.island, x + 1, y)!.b = ['grass', 'air', 'air', 'roof'];
    h.send({ type: 'walk', x: x + 1, y, z: 4 });
    delete at(g.island, x + 2, y)!.i; // no ladder: the way down is a jump
    h.send({ type: 'walk', x: x + 2, y });
    expect(g.island.progress.tumble).toBe(2);
  });

  it('builds around people by level: not where they stand or have their head, but on the ground under their roof', () => {
    const { h, j, g } = w0();
    const [x, y] = scene(g);
    put(g, h.id, x + 1, y, 4);
    put(g, j.id, x + 1, y); // under the roof
    j.send({ type: 'place', x: x + 1, y, thing: 'wood', z: 4 });
    expect(j.last('deny')).toMatchObject({ reason: 'occupied' });
    j.send({ type: 'place', x: x + 1, y, thing: 'flower' });
    expect(j.last('deny')).toMatchObject({ reason: 'occupied' }); // j stands there
    put(g, j.id, x + 2, y + 1);
    j.send({ type: 'place', x: x + 1, y, thing: 'flower' });
    expect(at(g.island, x + 1, y)!.i).toBe('flower'); // under the host's feet, a roof away
    j.send({ type: 'remove', x: x + 1, y });
    expect(at(g.island, x + 1, y)!.i).toBeUndefined();
  });

  it('drops someone whose floor goes, unhurt: to the ground, onto a seat, or off to a free tile', () => {
    const { h, j, g } = w0();
    const [x, y] = scene(g);
    const fall = () => j.all('moved').filter((m) => m.id === h.id && m.fall).at(-1);
    put(g, h.id, x + 1, y, 4);
    put(g, j.id, x + 3, y);
    j.send({ type: 'remove', x: x + 1, y, z: 3 });
    expect(fall()).toMatchObject({ x: x + 1, y, z: 1, sit: false, fall: true });
    // onto a bench under the roof: sitting
    at(g.island, x + 1, y)!.b = ['grass', 'air', 'air', 'roof'];
    at(g.island, x + 1, y)!.i = 'bench';
    put(g, h.id, x + 1, y, 4);
    j.send({ type: 'remove', x: x + 1, y, z: 3 });
    expect(fall()).toMatchObject({ x: x + 1, y, z: 1, sit: true });
    // someone is under the roof: off to the nearest free tile instead
    delete at(g.island, x + 1, y)!.i;
    at(g.island, x + 1, y)!.b = ['grass', 'air', 'air', 'roof'];
    put(g, h.id, x + 1, y, 4);
    put(g, j.id, x + 1, y);
    j.send({ type: 'remove', x: x + 1, y, z: 3 });
    const off = fall()!;
    expect([off.x, off.y]).not.toEqual([x + 1, y]);
    expect(walkable(at(g.island, off.x, off.y))).toBe(true);
    expect(off.z).toBe(ground(at(g.island, off.x, off.y)!));
  });

  it('drops someone on a bridge into the water when it is taken up', () => {
    const { h, j, g } = w0();
    const is = g.island;
    const i = is.tiles.findIndex((t, k) => isWater(t) && shallow(is, k % is.w, (k / is.w) | 0) && isShared(is, k % is.w, (k / is.w) | 0));
    const [x, y] = [i % is.w, (i / is.w) | 0];
    is.tiles[i].b = ['bridge'];
    put(g, j.id, x, y);
    h.send({ type: 'remove', x, y, z: 0 });
    expect(h.last('moved')).toMatchObject({ id: j.id, x, y, z: 0, fall: true });
  });

  it('teleports only from the ground, not from a roof over a teleporter', () => {
    const { h, g } = w0();
    const [x, y] = scene(g);
    at(g.island, x + 1, y)!.i = 'teleporter';
    at(g.island, x + 3, y + 1)!.i = 'teleporter';
    put(g, h.id, x + 3, y);
    h.send({ type: 'walk', x: x + 1, y, z: 4 });
    expect(h.last('moved')).toMatchObject({ x: x + 1, y, z: 4 });
    expect(h.last('moved')!.jump).toBeUndefined();
  });
});

describe('sitting anywhere, beds, campfires, tidying and the time of day', () => {
  /** Four by three tiles of shared dry land away from everyone and off the patches for homes, made flat, empty grass. */
  const room4 = (g: Game) => {
    const is = g.island, area = (f: (x: number, y: number) => boolean) => (tx: number, ty: number) => [0, 1, 2, 3].every((d) => [0, 1, 2].every((e) => f(tx + d, ty + e)));
    const patch = (x: number, y: number) => is.plots.some((p) => x >= p.x && y >= p.y && x < p.x + LIMITS.plotSize && y < p.y + LIMITS.plotSize);
    const [x, y] = freeTile(is, area((x, y) => {
      const t = at(is, x, y);
      return !!t && !isWater(t) && t.i !== 'board' && isShared(is, x, y) && !patch(x, y) && !g.occupied(x, y);
    }));
    area((x, y) => { const t = at(is, x, y)!; t.b = ['grass']; delete t.i; return true; })(x, y);
    return [x, y];
  };

  it('sits down on the ground where one stands, stands up to walk, and falls unhurt when the floor goes', () => {
    const { h, j, g } = w0();
    const [x, y] = room4(g);
    put(g, h.id, x, y);
    h.send({ type: 'sit', x, y });
    expect(j.last('moved')).toMatchObject({ id: h.id, x, y, z: 1, sit: true });
    h.send({ type: 'walk', x: x + 1, y });
    expect(j.last('moved')).toMatchObject({ id: h.id, x: x + 1, y, sit: false });
    // on the edge of a block one up: sitting stays put until the block goes
    at(g.island, x + 2, y)!.b = ['grass', 'grass'];
    put(g, h.id, x + 2, y, 2);
    h.send({ type: 'sit', x: x + 2, y });
    expect(g.players.get(h.id)).toMatchObject({ sit: true, z: 2 });
    j.send({ type: 'place', x: x + 3, y, thing: 'flower' });
    expect(g.players.get(h.id)).toMatchObject({ sit: true, z: 2 });
    j.send({ type: 'remove', x: x + 2, y });
    expect(j.all('moved').filter((m) => m.id === h.id && m.fall).at(-1)).toMatchObject({ z: 1, sit: false, fall: true });
  });

  it('puts a bed down on one tile, takes it away and undoes it, and lays someone down in it', () => {
    const { h, j, g } = w0();
    const is = g.island;
    is.unlocked.push('bed');
    const [x, y] = room4(g);
    h.send({ type: 'place', x, y, thing: 'bed' });
    h.send({ type: 'place', x: x + 1, y, thing: 'bed' }); // side by side: drawn as one double bed
    expect([at(is, x, y)!.i, at(is, x + 1, y)!.i, at(is, x, y + 1)!.i]).toEqual(['bed', 'bed', undefined]);
    h.send({ type: 'remove', x, y });
    expect(at(is, x, y)!.i).toBeUndefined();
    h.send({ type: 'undo' });
    expect(at(is, x, y)!.i).toBe('bed');
    put(g, j.id, x, y + 1);
    j.send({ type: 'sit', x, y });
    expect(j.last('moved')).toMatchObject({ id: j.id, x, y, z: 1, sit: true });
  });

  it('sits a player down where they stand after a minute without doing anything, but not someone busy or swimming', () => {
    const { w, h, j, g } = w0();
    w.advance(59_000);
    h.send({ type: 'act', kind: 'wave' });
    w.advance(1000);
    w.lobby.tick();
    const q = g.players.get(j.id)!;
    expect(h.last('moved')).toMatchObject({ id: j.id, x: q.x, y: q.y, sit: true });
    expect(g.players.get(h.id)!.sit).toBe(false); // waved a second ago
    // in shallow water: no sitting, however long
    const is = g.island;
    const i = is.tiles.findIndex((t, k) => isWater(t) && shallow(is, k % is.w, (k / is.w) | 0));
    Object.assign(q, { x: i % is.w, y: (i / is.w) | 0, z: 0, sit: false });
    w.advance(120_000);
    w.lobby.tick();
    expect(q.sit).toBe(false);
  });

  it('counts a tidied tile, then sitting by a campfire, then two round one, for the home and fireside requests', () => {
    const { h, j, g } = w0();
    const is = g.island;
    const p = is.plots[0];
    tidy(is, p.x, p.y);
    at(is, p.x + 1, p.y + 1)!.i = 'flower'; // the one tile left to do
    expect(siteWork(is, p.x, p.y)).toEqual([[p.x + 1, p.y + 1]]);
    h.send({ type: 'remove', x: p.x + 1, y: p.y + 1 });
    expect(is.progress.tidy).toBe(1);
    expect(is.unlocked).toContain('campfire');
    const [x, y] = room4(g);
    h.send({ type: 'place', x: x + 1, y, thing: 'campfire' });
    put(g, h.id, x, y);
    h.send({ type: 'sit', x, y });
    expect(is.progress.fire).toBe(1);
    expect(is.unlocked).toContain('speaker');
    put(g, j.id, x + 2, y + 1); // round the corner of it
    j.send({ type: 'sit', x: x + 2, y: y + 1 });
    expect(is.progress['fire-together']).toBe(1);
    expect(j.last('gift')).toMatchObject({ item: 'golden-campfire' });
  });

  it('counts a home on a patch with nothing left to tidy as tidy too, so the home request opens and counts', () => {
    const { h, g } = w0();
    h.send(home(g, 0));
    expect(g.island.progress).toMatchObject({ tidy: 1, home: 1 });
    expect(g.island.unlocked).toEqual(expect.arrayContaining(['campfire', 'carpet', 'bed']));
  });

  it("follows the sun in the host's city when the host chooses it, and tells players only the part of the day", async () => {
    const H = 3_600_000, rise = 1_000_000 + H, set = rise + 10 * H;
    const getJson = async (url: string) => (url.includes('geocoding')
      ? { results: [{ name: 'Bern', country: 'Switzerland', latitude: 46.9, longitude: 7.4 }] }
      : { current: { weather_code: 0 }, daily: { sunrise: [rise / 1000], sunset: [set / 1000] } });
    const w = world({}, getJson);
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const settle = () => new Promise((r) => setTimeout(r, 0));
    expect(j.last('welcome')!.sun).toBeNull();
    h.send({ type: 'weather', city: 'Bern' });
    await settle();
    expect(j.last('sun')).toBeUndefined(); // the weather alone: everyone keeps their own clock
    h.send({ type: 'sun', on: true });
    expect(h.last('weather-city')).toEqual({ type: 'weather-city', city: 'Bern, Switzerland', sun: true });
    expect(j.last('sun')).toEqual({ type: 'sun', part: 'night' }); // an hour before sunrise
    w.advance(40 * 60_000);
    w.lobby.tick();
    expect(j.last('sun')).toEqual({ type: 'sun', part: 'morning' });
    w.advance(9 * H);
    w.lobby.tick();
    expect(j.last('sun')).toEqual({ type: 'sun', part: 'golden' });
    expect(JSON.stringify(j.inbox)).not.toMatch(new RegExp(`${rise / 1000}|${set / 1000}|Bern`)); // never the times or the city
    j.send({ type: 'sun', on: false });
    expect(j.last('deny')).toMatchObject({ reason: 'host' });
    h.send({ type: 'sun', on: false });
    expect(j.last('sun')).toEqual({ type: 'sun', part: null });
  });
});

describe('plots, keys and roles', () => {
  it('claims one plot per player and protects it, with building rights for friends', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    j.send(home(g, 0));
    expect(g.island.plots[0].owner?.name).toBe('Mika');
    j.send(home(g, 1));
    expect(j.last('deny')).toMatchObject({ reason: 'hasplot' });
    h.send(home(g, 0));
    expect(h.last('deny')).toMatchObject({ reason: 'taken' }); // that land is Mika's
    h.send({ type: 'claim', x: 0, y: 0 });
    expect(h.last('deny')).toMatchObject({ reason: 'site' }); // the sea
    const { x: px, y: py } = g.island.plots[0];
    const ground = at(g.island, px, py)!.b;
    for (let y = py; y < py + LIMITS.plotSize; y++) for (let x = px + LIMITS.plotSize; x < px + 2 * LIMITS.plotSize; x++) Object.assign(at(g.island, x, y)!, { b: [...ground], i: undefined });
    h.send({ type: 'claim', x: px + LIMITS.plotSize, y: py });
    expect(h.last('deny')).toMatchObject({ reason: 'near' }); // flat grass, but right beside Mika's home
    const p = g.island.plots[0];
    h.send({ type: 'place', x: p.x + 1, y: p.y + 1, thing: 'wood' });
    expect(h.last('deny')).toMatchObject({ reason: 'plot', name: 'Mika' });
    j.send({ type: 'rights', id: h.id, on: true });
    const before = [...at(g.island, p.x + 1, p.y + 1)!.b]; // grass, or grass on a hill's stone
    h.send({ type: 'place', x: p.x + 1, y: p.y + 1, thing: 'wood' });
    expect(at(g.island, p.x + 1, p.y + 1)!.b).toEqual([...before, 'wood']);
    j.send({ type: 'rights', id: h.id, on: false });
    h.send({ type: 'remove', x: p.x + 1, y: p.y + 1 });
    expect(h.last('deny')).toMatchObject({ reason: 'plot' });
  });

  it('says so when all the homes are taken, and refuses plots the island does not have', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const players = ['b', 'c', 'd'].map((k, i) => w.join(code, k, `P${i}`)); // a small island has four homes
    const g = w.game();
    [h, ...players].forEach((c, i) => c.send(home(g, i)));
    h.session.closed();
    const late = w.join(code, '9', 'Late');
    late.send({ type: 'claim', x: 3, y: 3 });
    expect(late.last('deny')).toMatchObject({ reason: 'plots-full' });
    expect(players[0].last('plots')!.plots.every((p) => p.owner)).toBe(true);
    const small = w0(); // there is no fifth home to free or hand over
    small.h.send({ type: 'free', plot: 4 });
    expect(small.h.last('deny')).toMatchObject({ reason: 'host' });
    small.h.send({ type: 'hand', plot: 4, id: small.j.id });
    expect(small.h.last('deny')).toMatchObject({ reason: 'hand' });
  });

  it('gives the plot back only to the matching key, under any name', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const j = w.join(code, 'b', 'Mika');
    j.send(home(w.game(), 2));
    j.session.closed();
    const impostor = w.join(code, 'c', 'Mika');
    const p = w.game().island.plots[0]; // the first free slot
    impostor.send({ type: 'place', x: p.x, y: p.y, thing: 'wood' });
    expect(impostor.last('deny')).toMatchObject({ reason: 'plot' });
    impostor.session.closed();
    const back = w.join(code, 'b', 'Mika Renamed');
    const ground = [...at(w.game().island, p.x, p.y)!.b]; // grass, or grass on a hill's stone
    back.send({ type: 'place', x: p.x, y: p.y, thing: 'wood' });
    expect(at(w.game().island, p.x, p.y)!.b).toEqual([...ground, 'wood']);
    expect(p.owner?.name).toBe('Mika Renamed');
  });

  it('lets the owner give up their plot, and only the owner or the host; what was built on it turns into shared land', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const j = w.join(code, 'b', 'Mika');
    const k = w.join(code, 'c', 'Kai');
    const g = w.game();
    j.send(home(g, 0));
    const p = g.island.plots[0];
    const [x, y] = [p.x + 1, p.y + 1];
    j.send({ type: 'place', x, y, thing: 'wood' });
    k.send({ type: 'free', plot: 0 });
    expect(k.last('deny')).toMatchObject({ reason: 'host' });
    expect(p.owner?.name).toBe('Mika');
    j.send({ type: 'free', plot: 0 });
    expect(g.island.plots[0].owner).toBeUndefined();
    expect(k.last('plots')!.plots[0].owner).toBeUndefined();
    k.send({ type: 'remove', x, y });
    expect(at(g.island, x, y)!.b).toEqual(['grass']);
    j.send(home(g, 1)); // and makes a new home elsewhere, with an empty room
    expect(g.island.plots[0].owner?.name).toBe('Mika');
    expect(g.island.plots[0].x).toBe(g.island.plots[1].x);
  });

  it('mixes the island id into key fingerprints, so they differ on every island', () => {
    const w = world();
    w.host('a');
    w.host('a', 'Host');
    const [g1, g2] = [...w.lobby.islands.values()];
    expect(g1.hostFp).not.toBe(g2.hostFp);
    expect(g1.hostFp).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lets the host kick, ban, free a plot and hand it to a player who lost their key', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const j = w.join(code, 'b', 'Mika');
    j.send(home(w.game(), 1));
    h.send({ type: 'kick', id: j.id });
    expect(j.last('fail')).toMatchObject({ reason: 'removed' });
    expect(j.closed).toBe(true);
    const back = w.join(code, 'b', 'Mika');
    expect(back.last('welcome')).toBeDefined();
    h.send({ type: 'ban', id: back.id });
    expect(w.join(code, 'b', 'Mika').last('fail')).toMatchObject({ reason: 'removed' });
    // a new phone: new key, same person
    const newPhone = w.join(code, '8', 'Mika');
    h.send({ type: 'hand', plot: 0, id: newPhone.id });
    expect(w.game().island.plots[0].owner?.fp).toBe(w.game().players.get(newPhone.id)!.fp);
    const other = w.join(code, '7', 'Kai');
    h.send({ type: 'hand', plot: 2, id: other.id });
    expect(h.last('deny')).toMatchObject({ reason: 'hand' }); // a free slot is no land to hand over
    h.send({ type: 'free', plot: 0 });
    expect(w.game().island.plots[0].owner).toBeUndefined();
  });

  it('keeps the host role with the host key after a reconnect, and keeps the island running while others stay', () => {
    const w = world();
    const h = w.host('a');
    const code = h.last('welcome')!.code;
    w.join(code, 'b', 'Mika');
    h.session.closed();
    const again = w.join(code, 'a', 'Host');
    expect(again.last('welcome')!.host).toBe(true);
  });

  it('closes an older connection of the same device', () => {
    const w = world();
    const h = w.host('a');
    const code = h.last('welcome')!.code;
    const tab2 = w.join(code, 'a', 'Host');
    expect(h.last('fail')).toMatchObject({ reason: 'elsewhere' });
    expect(tab2.last('welcome')!.players).toHaveLength(1);
  });
});

describe('requests and the pet', () => {
  it('counts everyone\'s building, unlocks rewards, and lets a plot owner adopt the pet', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    h.send({ type: 'adopt', kind: 'cat', colour: 'white' });
    expect(h.last('deny')).toMatchObject({ reason: 'pet-locked' });
    g.island.progress.flowers = 5; // the trees come after the flowers and the paths
    g.island.progress.paths = 10;
    const spots: [number, number][] = [];
    for (let i = 0; i < 3; i++) {
      const s = freeTile(g.island, (x, y) => !g.occupied(x, y) && !spots.some(([a, b]) => Math.abs(a - x) + Math.abs(b - y) < 2));
      spots.push(s);
      h.send({ type: 'place', x: s[0], y: s[1], thing: 'tree' });
    }
    const req = h.last('requests')!;
    expect(req.done).toBe('trees');
    expect(req.unlocked).toContain('pet');
    h.send({ type: 'adopt', kind: 'cat', colour: 'white' });
    expect(h.last('deny')).toMatchObject({ reason: 'pet-home' });
    h.send(home(g, 0));
    h.send({ type: 'adopt', kind: 'dragon', colour: 'white' });
    expect(g.island.plots[0].pet).toBeNull(); // not a kind of pet: the message is dropped
    h.send({ type: 'adopt', kind: 'cat', colour: 'white' });
    expect(g.island.plots[0].pet).toEqual({ kind: 'cat', colour: 'white' });
    expect(h.last('plots')!.plots[0].pet).toEqual({ kind: 'cat', colour: 'white' });

    // after a while the pet wishes for something; only its owner doing it makes the wish come true
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    w.advance(30_000);
    w.lobby.tick();
    expect(WISHES.map((x) => x.id)).toContain(g.island.plots[0].pet!.wish);
    expect(j.last('plots')!.plots[0].pet!.wish).toBe(g.island.plots[0].pet!.wish);
    let wish = '';
    const doIt = (c: typeof h) => {
      if (wish === 'wave' || wish === 'dance') return c.send({ type: 'act', kind: wish });
      if (wish === 'flower') {
        const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
        return c.send({ type: 'place', x, y, thing: 'flower' });
      }
      // stand next to a free tile, then sit on a bench there or walk onto sand there
      const flat = (tx: number, ty: number) => { const t = at(g.island, tx, ty); return !!t && t.b.length === 1 && !t.i && !g.occupied(tx, ty); };
      const [x, y] = freeTile(g.island, (tx, ty) => flat(tx, ty) && flat(tx + 1, ty));
      put(g, c.id, x + 1, y);
      if (wish === 'rest') {
        at(g.island, x, y)!.i = 'bench';
        return c.send({ type: 'sit', x, y });
      }
      at(g.island, x, y)!.b = ['sand'];
      c.send({ type: 'walk', x, y });
    };
    for (const x of WISHES) {
      wish = g.island.plots[0].pet!.wish = x.id;
      doIt(j);
      expect(g.island.plots[0].pet!.wish, wish).toBe(wish);
      doIt(h);
      expect(g.island.plots[0].pet!.wish, wish).toBeUndefined();
    }
    expect(h.last('plots')!.plots[0].pet).toEqual({ kind: 'cat', colour: 'white' });
    w.advance(60_000);
    w.lobby.tick();
    expect(g.island.plots[0].pet!.wish).toBeUndefined(); // the next wish waits two minutes
    expect(toSave(g.island).island.plots[0].pet).toEqual({ kind: 'cat', colour: 'white' });
  });

  it('does not count trees planted on a plot for the shared-land request', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    g.island.progress.flowers = 5;
    g.island.progress.paths = 10;
    h.send(home(g, 0));
    const p = g.island.plots[0];
    h.send({ type: 'place', x: p.x + 1, y: p.y + 1, thing: 'tree' });
    expect(g.island.progress.trees ?? 0).toBe(0);
  });

  it('opens a request only once the one before it is done, and gives a rare item to everyone for some', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    const lay = (c: typeof h, thing: string, n: number) => {
      for (let i = 0; i < n; i++) {
        const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
        c.send({ type: 'place', x, y, thing });
      }
    };
    lay(h, 'path', 3);
    expect(g.island.progress.paths ?? 0).toBe(0); // the paths come after the flowers
    lay(j, 'flower', 5);
    expect(h.last('requests')).toMatchObject({ done: 'flowers' });
    lay(h, 'path', 3);
    expect(g.island.progress.paths).toBe(3);
    // the garden strand ends with a golden lantern for everyone on the island
    Object.assign(g.island.progress, { paths: 10, trees: 3, garden: 20 });
    g.island.unlocked.push('pet');
    lay(j, 'lantern', 5);
    expect(h.last('requests')).toMatchObject({ done: 'lanterns' });
    for (const c of [h, j]) {
      expect(c.last('gift')).toMatchObject({ item: 'golden-lantern', from: 'The island' });
      expect(g.island.bags[g.players.get(c.id)!.fp]['golden-lantern']).toBe(1);
    }
  });

  it('counts dancing together, a visit to a room with a friend, and lanterns in rooms but not outside', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    g.island.progress.sofa = 1;
    h.send({ type: 'act', kind: 'dance' });
    w.advance(6000);
    j.send({ type: 'act', kind: 'dance' });
    expect(g.island.progress.dance ?? 0).toBe(0); // too far apart in time
    w.advance(2000);
    h.send({ type: 'act', kind: 'dance' });
    expect(g.island.progress.dance).toBe(1);
    expect(g.island.unlocked).toContain('marble');

    h.send(home(g, 0));
    expect(g.island.progress.home).toBe(1);
    Object.assign(g.island.progress, { door: 1, cosy: 2 });
    const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
    j.send({ type: 'place', x, y, thing: 'lantern' });
    expect(at(g.island, x, y)!.i).toBe('lantern');
    expect(g.island.progress.lights ?? 0).toBe(0); // on the island, not in a room
    const p = g.island.plots[0];
    const door: [number, number] = [p.x + 2, p.y + 2];
    at(g.island, door[0] - 1, door[1])!.b = ['grass', 'wood'];
    at(g.island, door[0] + 1, door[1])!.b = ['grass', 'wood'];
    at(g.island, ...door)!.i = 'door';
    g.island.plots[0].room.door = 'open';
    for (const c of [h, j]) {
      put(g, c.id, door[0], door[1] + 1);
      c.send({ type: 'enter', x: door[0], y: door[1] });
    }
    expect(g.island.progress.visit).toBe(1);
    h.send({ type: 'place', x: 4, y: 4, thing: 'lantern' });
    expect(g.island.progress.lights).toBe(1);
  });

  it('unlocks pink and yellow flowers after five flowers, and refuses them before', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    const [x0, y0] = freeTile(g.island, (x, y) => !g.occupied(x, y));
    h.send({ type: 'place', x: x0, y: y0, thing: 'flower-pink' });
    expect(h.last('deny')).toMatchObject({ reason: 'locked' });
    for (let i = 0; i < 5; i++) {
      const [x, y] = freeTile(g.island, (tx, ty) => !g.occupied(tx, ty));
      h.send({ type: 'place', x, y, thing: 'flower' });
    }
    expect(g.island.unlocked).toEqual(expect.arrayContaining(['flower-pink', 'flower-yellow']));
    const [x1, y1] = freeTile(g.island, (x, y) => !g.occupied(x, y));
    h.send({ type: 'place', x: x1, y: y1, thing: 'flower-pink' });
    expect(at(g.island, x1, y1)!.i).toBe('flower-pink');
  });

  it('finishes the sofa request when two players sit on one long sofa', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    const [x, y] = freeTile(g.island, (tx, ty) => [0, 1, 2].every((d) => {
      const t = at(g.island, tx + d, ty);
      return !!t && t.b.length === 1 && !t.i && !g.occupied(tx + d, ty) && walkable(at(g.island, tx + d, ty + 1));
    }));
    for (const d of [0, 1, 2]) h.send({ type: 'place', x: x + d, y, thing: 'sofa' });
    h.send({ type: 'sit', x, y });
    j.send({ type: 'sit', x: x + 2, y });
    expect(j.last('requests')).toMatchObject({ done: 'sofa' });
    expect(g.island.unlocked).toContain('star');
  });
});

describe('idle, autosave and saving', () => {
  it('marks a player idle after 2 minutes and wakes them on their next action', () => {
    const w = world();
    const h = w.host();
    w.advance(119_000);
    w.lobby.tick();
    expect(h.last('player')).toBeUndefined();
    w.advance(2000);
    w.lobby.tick();
    expect(h.last('player')).toMatchObject({ player: { idle: true } });
    h.send({ type: 'act', kind: 'wave' });
    expect(h.last('player')).toMatchObject({ player: { idle: false } });
  });

  it('sends the host an autosave every minute, and nobody else', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    w.advance(60_000);
    w.lobby.tick();
    expect(h.last('autosave')).toBeDefined();
    expect(j.last('autosave')).toBeUndefined();
  });

  it('on a restart, sends each host a fresh autosave first, then tells everyone and closes', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const p = w.game().island.plots[0];
    h.send({ type: 'place', x: p.x, y: p.y, thing: 'flower' }); // built since the last autosave
    w.lobby.shutdown();
    expect(h.last('autosave')!.save).toEqual(toSave(w.game().island));
    expect(h.inbox.findIndex((m) => m.type === 'autosave')).toBeLessThan(h.inbox.findIndex((m) => m.type === 'fail'));
    expect(j.last('autosave')).toBeUndefined();
    for (const c of [h, j]) {
      expect(c.last('fail')).toMatchObject({ reason: 'restart' });
      expect(c.closed).toBe(true);
    }
  });

  it('saves and loads into the same island, with players getting their plots back', () => {
    const w = world();
    const h = w.host('a');
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    j.send(home(w.game(), 3));
    h.send({ type: 'save' });
    const save = h.last('save')!.save;
    const original = toSave(w.game().island);
    // a fresh server: load the file, then Mika comes back with the same key
    const w2 = world();
    const loader = w2.client();
    loader.send({ type: 'load', key: key('a'), char: ch('Host'), save: JSON.parse(JSON.stringify(save)) });
    expect(loader.last('welcome')!.host).toBe(true);
    expect(toSave(w2.game().island)).toEqual(original);
    const back = w2.join(loader.last('welcome')!.code, 'b', 'Mika');
    const p = w2.game().island.plots[0];
    const ground = [...at(w2.game().island, p.x, p.y)!.b]; // a home further out can be up on a hill
    back.send({ type: 'place', x: p.x, y: p.y, thing: 'wood' });
    expect(at(w2.game().island, p.x, p.y)!.b).toEqual([...ground, 'wood']);
  });

  it('refuses a broken save file with the reason', () => {
    const w = world();
    const c = w.client();
    c.send({ type: 'load', key: key('a'), char: ch('Host'), save: { game: 'sofa-lobby', version: 7 } });
    expect(c.last('fail')).toMatchObject({ reason: 'save', detail: expect.stringMatching(/newer version/) });
  });

  it('refuses a save nested too deep to copy, and goes on', () => {
    // JSON.parse takes it, but copying it for the upgrades ran out of stack and threw, which took the whole server down
    const w = world();
    const c = w.client();
    const deep = '['.repeat(280_000) + ']'.repeat(280_000);
    const msg = JSON.stringify({ type: 'load', key: key('a'), char: ch('Host'), save: { game: 'sofa-lobby', version: 5, island: { id: 'x' } } });
    c.raw(msg.replace('"id":"x"', `"id":"x","junk":${deep}`));
    expect(c.last('fail')).toMatchObject({ reason: 'save', detail: expect.stringMatching(/nested too deep/) });
    expect(w.host('b', 'Next').last('welcome')).toBeDefined();
  });
});

describe('rooms', () => {
  /** The owner has plot 0 with a door in a wood wall; the visitor and the host have no plot. */
  const setup = () => {
    const w = world();
    const h = w.host('a', 'Host');
    const code = h.last('welcome')!.code;
    const o = w.join(code, 'b', 'Owner');
    const v = w.join(code, 'c', 'Visitor');
    const g = w.game();
    o.send(home(g, 0));
    const p = g.island.plots[0];
    const door: [number, number] = [p.x + 2, p.y + 2];
    at(g.island, door[0] - 1, door[1])!.b = ['grass', 'wood'];
    at(g.island, door[0] + 1, door[1])!.b = ['grass', 'wood'];
    at(g.island, ...door)!.i = 'door';
    const front: [number, number] = [door[0], door[1] + 1];
    const enter = (c: typeof o) => {
      put(g, c.id, ...front);
      c.send({ type: 'enter', x: door[0], y: door[1] });
    };
    return { w, h, o, v, g, door, front, enter };
  };

  it('takes the owner through their door into the room, and back out by the way out', () => {
    const { h, o, g, front, enter } = setup();
    enter(o);
    expect(o.last('moved')).toMatchObject({ id: o.id, room: 0, x: EXIT[0] + 1, y: EXIT[1] });
    expect(h.last('moved')).toMatchObject({ id: o.id, room: 0 });
    o.send({ type: 'walk', x: 6, y: 6 });
    expect(o.last('moved')).toMatchObject({ room: 0, x: 6, y: 6 });
    o.send({ type: 'exit' });
    expect(o.last('deny')).toMatchObject({ reason: 'door-far' });
    o.send({ type: 'walk', x: 0, y: 2 });
    o.send({ type: 'exit' });
    expect(o.last('moved')).toMatchObject({ room: -1, x: front[0], y: front[1] });
    expect(g.players.get(o.id)!.room).toBe(-1);
  });

  it('needs a door on a claimed plot, and the player standing next to it', () => {
    const { o, g, door } = setup();
    put(g, o.id, door[0], door[1] + 3);
    o.send({ type: 'enter', x: door[0], y: door[1] });
    expect(o.last('deny')).toMatchObject({ reason: 'door-far' });
    o.send({ type: 'enter', x: door[0] + 1, y: door[1] });
    expect(o.last('deny')).toMatchObject({ reason: 'blocked' }); // a wall, not a door
    const free = g.island.plots[1];
    at(g.island, free.x + 2, free.y + 2)!.i = 'door';
    put(g, o.id, free.x + 2, free.y + 3);
    o.send({ type: 'enter', x: free.x + 2, y: free.y + 2 });
    expect(o.last('deny')).toMatchObject({ reason: 'door-plot' });
  });

  it('rings the doorbell: someone inside opens or not, and with nobody home it says so', () => {
    const { w, h, o, v, enter } = setup();
    enter(v);
    expect(v.last('deny')).toMatchObject({ reason: 'bell-empty' });
    enter(o);
    enter(v);
    expect(v.last('deny')).toMatchObject({ reason: 'bell-rang' });
    expect(o.last('ring')).toMatchObject({ id: v.id, name: 'Visitor', on: true });
    expect(h.last('ring')).toBeUndefined(); // only the room hears the bell
    enter(v);
    expect(v.last('deny')).toMatchObject({ reason: 'bell-wait' });
    h.send({ type: 'answer', id: v.id, on: true }); // not in the room
    expect(h.last('deny')).toMatchObject({ reason: 'answer' });
    o.send({ type: 'answer', id: v.id, on: false });
    expect(v.last('deny')).toMatchObject({ reason: 'bell-no' });
    expect(o.last('ring')).toMatchObject({ id: v.id, on: false });
    enter(v);
    w.advance(31_000);
    enter(v); // a ring nobody answered can be rung again after 30 seconds
    expect(o.all('ring').filter((r) => r.on)).toHaveLength(3);
    o.send({ type: 'answer', id: v.id, on: true });
    expect(v.last('moved')).toMatchObject({ id: v.id, room: 0 });
  });

  it('keeps a locked door shut to all but the owner and friends; the host gets no key', () => {
    const { h, o, v, g, enter } = setup();
    o.send({ type: 'door', mode: 'locked' });
    expect(h.last('plots')!.plots[0].room.door).toBe('locked');
    enter(v);
    expect(v.last('deny')).toMatchObject({ reason: 'room-locked' });
    enter(h);
    expect(h.last('deny')).toMatchObject({ reason: 'room-locked' });
    o.send({ type: 'rights', id: v.id, on: true });
    enter(v);
    expect(g.players.get(v.id)!.room).toBe(0);
    o.send({ type: 'door', mode: 'open' });
    enter(h);
    expect(g.players.get(h.id)!.room).toBe(0);
    v.send({ type: 'door', mode: 'locked' }); // not an owner
    expect(v.last('deny')).toMatchObject({ reason: 'rights' });
    expect(g.island.plots[0].room.door).toBe('open');
  });

  it('keeps saying and typing inside the room; shouts and whispers still reach everyone', () => {
    const { h, o, v, g, front, enter } = setup();
    o.send({ type: 'door', mode: 'open' });
    enter(o);
    enter(v);
    put(g, h.id, ...front); // right outside the door
    o.send({ type: 'chat', text: 'just us', mode: 'say' });
    expect(v.last('chat')).toMatchObject({ text: 'just us' });
    expect(h.last('chat')).toBeUndefined();
    o.send({ type: 'typing', on: true });
    expect(v.last('typing')).toMatchObject({ id: o.id });
    expect(h.last('typing')).toBeUndefined();
    h.send({ type: 'chat', text: 'anyone in?', mode: 'say' });
    expect(o.last('chat')).toMatchObject({ text: 'just us' });
    h.send({ type: 'chat', text: 'DINNER', mode: 'shout' });
    expect(o.last('chat')).toMatchObject({ text: 'DINNER' });
    h.send({ type: 'chat', text: 'psst', mode: 'whisper', to: o.id });
    expect(o.last('chat')).toMatchObject({ text: 'psst', mode: 'whisper' });
  });

  it('lets only the owner and friends build in the room, apart from the island', () => {
    const { h, o, v, g, enter } = setup();
    o.send({ type: 'door', mode: 'open' });
    enter(o);
    enter(v);
    const before = structuredClone(at(g.island, 4, 4));
    v.send({ type: 'place', x: 4, y: 4, thing: 'sofa' });
    expect(v.last('deny')).toMatchObject({ reason: 'plot', name: 'Owner' });
    o.send({ type: 'place', x: 4, y: 4, thing: 'sofa' });
    expect(v.last('tile')).toMatchObject({ room: 0, x: 4, y: 4, tile: { b: ['floor'], i: 'sofa' } });
    expect(h.last('tile')).toBeUndefined(); // the host is outside
    expect(at(g.island, 4, 4)).toEqual(before);
    o.send({ type: 'place', x: 5, y: 5, thing: 'flower' });
    expect(g.island.progress.flowers).toBe(1);
    o.send({ type: 'undo' });
    o.send({ type: 'undo' });
    expect(at(gridOf(g.island, 0), 4, 4)).toEqual({ b: ['floor'] });
    o.send({ type: 'remove', x: EXIT[0], y: EXIT[1] });
    expect(o.last('deny')).toMatchObject({ reason: 'fixed' });
    o.send({ type: 'place', x: EXIT[0] + 1, y: EXIT[1], thing: 'wall' }); // where the visitor stands
    expect(o.last('deny')).toMatchObject({ reason: 'occupied' });
  });

  it('keeps a room private: its contents and who is where in it reach only the players inside', () => {
    const { w, h, o, v, g, enter } = setup();
    o.send({ type: 'door', mode: 'open' });
    enter(o);
    const seen = h.inbox.length;
    o.send({ type: 'place', x: 4, y: 4, thing: 'sofa' });
    o.send({ type: 'walk', x: 6, y: 6 });
    expect(o.last('tile')).toMatchObject({ room: 0, x: 4, y: 4 });
    // the host, outside, saw the owner go through the door and nothing after that
    expect(h.last('moved')).toEqual({ type: 'moved', id: o.id, x: 0, y: 0, z: 0, sit: false, room: 0 });
    expect(h.inbox.slice(seen)).toEqual([]);
    // news about someone inside hides where they stand
    h.send({ type: 'nobuild', id: o.id, on: true });
    expect(h.last('player')!.player).toMatchObject({ id: o.id, x: 0, y: 0, room: 0 });
    expect(o.last('player')!.player).toMatchObject({ id: o.id, x: 6, y: 6, room: 0 });
    // plots and a newcomer's island carry no room's contents, but the server keeps them
    o.send({ type: 'door', mode: 'locked' });
    expect(h.last('plots')!.plots[0].room).toEqual({ door: 'locked', tiles: [] });
    const late = w.join(h.last('welcome')!.code, 'd', 'Late');
    expect(late.last('welcome')!.island.plots.every((p) => p.room.tiles.length === 0)).toBe(true);
    expect(late.last('welcome')!.players.find((p) => p.id === o.id)).toMatchObject({ x: 0, y: 0, room: 0 });
    expect(at(gridOf(g.island, 0), 4, 4)).toEqual({ b: ['floor'], i: 'sofa' });
    // whoever comes in gets the room, and where everyone in it is
    o.send({ type: 'door', mode: 'open' });
    enter(v);
    expect(v.last('room')).toMatchObject({ room: 0, players: [{ id: o.id, x: 6, y: 6 }] });
    expect(v.last('room')!.tiles[4 * 8 + 4]).toEqual({ b: ['floor'], i: 'sofa' });
    // a wave inside is seen inside only
    o.send({ type: 'act', kind: 'wave' });
    expect(v.last('act')).toMatchObject({ id: o.id });
    expect(h.last('act')).toBeUndefined();
    // the save file keeps the room: it stays with the host
    h.send({ type: 'save' });
    expect(JSON.stringify(h.last('save')!.save)).toContain('floor|sofa');
  });

  it('lets the owner send a visitor out, and the host freeing the plot sends everyone out', () => {
    const { h, o, v, g, front, enter } = setup();
    o.send({ type: 'door', mode: 'open' });
    enter(o);
    enter(v);
    h.send({ type: 'out', id: v.id }); // not the owner
    expect(h.last('deny')).toMatchObject({ reason: 'rights' });
    o.send({ type: 'out', id: v.id });
    expect(v.last('moved')).toMatchObject({ id: v.id, room: -1, x: front[0], y: front[1] });
    expect(v.last('deny')).toMatchObject({ reason: 'sent-out' });
    enter(v);
    h.send({ type: 'free', plot: 0 });
    expect(g.players.get(o.id)!.room).toBe(-1);
    expect(g.players.get(v.id)!.room).toBe(-1);
    expect(g.island.plots[0].room.door).toBe('bell');
  });

  it('ends a ring when the player who rang leaves the island', () => {
    const { o, v, enter } = setup();
    enter(o);
    enter(v);
    v.session.closed();
    expect(o.last('ring')).toMatchObject({ id: v.id, on: false });
  });
});

