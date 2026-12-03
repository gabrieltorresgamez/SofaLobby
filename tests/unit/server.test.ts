import { describe, expect, it } from 'vitest';
import { at, isShared, isWater, plotAt, walkable, type Island } from '../../shared/island.ts';
import type { Char, ServerMsg } from '../../shared/protocol.ts';
import { toSave } from '../../shared/save.ts';
import { Lobby, type Game, type Settings } from '../../server/game.ts';

const key = (c: string) => c.repeat(64);
const ch = (name: string): Char => ({ name, skin: 1, colour: 'aqua', hat: 'none', motto: `${name}'s motto` });

function world(cfg: Partial<Settings> = {}) {
  let t = 1_000_000;
  const logs: string[] = [];
  const lobby = new Lobby(cfg, () => t, (e) => logs.push(e));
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

/** A free shared grass tile with nothing on it, away from everyone. */
function freeTile(is: Island, ok: (x: number, y: number) => boolean = () => true): [number, number] {
  for (let y = 0; y < is.w; y++) for (let x = 0; x < is.w; x++) {
    const t = at(is, x, y)!;
    if (!isWater(t) && t.b.length === 1 && t.b[0] === 'grass' && !t.i && isShared(is, x, y) && plotAt(is, x, y) < 0 && ok(x, y)) return [x, y];
  }
  throw new Error('no free tile');
}
const put = (g: Game, id: string, x: number, y: number) => Object.assign(g.players.get(id)!, { x, y });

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

  it('caps running islands to protect memory', () => {
    const w = world({ maxIslands: 1 });
    w.host('a');
    const second = w.host('b');
    expect(second.last('fail')).toMatchObject({ reason: 'busy' });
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

describe('plots, keys and roles', () => {
  it('claims one plot per player and protects it, with building rights for friends', () => {
    const w = world();
    const h = w.host();
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    const g = w.game();
    j.send({ type: 'claim', plot: 0 });
    expect(g.island.plots[0].owner?.name).toBe('Mika');
    j.send({ type: 'claim', plot: 1 });
    expect(j.last('deny')).toMatchObject({ reason: 'hasplot' });
    h.send({ type: 'claim', plot: 0 });
    expect(h.last('deny')).toMatchObject({ reason: 'taken' });
    const p = g.island.plots[0];
    h.send({ type: 'place', x: p.x + 1, y: p.y + 1, thing: 'wood' });
    expect(h.last('deny')).toMatchObject({ reason: 'plot', name: 'Mika' });
    j.send({ type: 'rights', id: h.id, on: true });
    h.send({ type: 'place', x: p.x + 1, y: p.y + 1, thing: 'wood' });
    expect(at(g.island, p.x + 1, p.y + 1)!.b).toEqual(['grass', 'wood']);
    j.send({ type: 'rights', id: h.id, on: false });
    h.send({ type: 'remove', x: p.x + 1, y: p.y + 1 });
    expect(h.last('deny')).toMatchObject({ reason: 'plot' });
  });

  it('says so when all six plots are taken', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const players = ['b', 'c', 'd', 'e', 'f'].map((k, i) => w.join(code, k, `P${i}`));
    [h, ...players].forEach((c, i) => c.send({ type: 'claim', plot: i }));
    h.session.closed();
    const late = w.join(code, '9', 'Late');
    late.send({ type: 'claim', plot: 2 });
    expect(late.last('deny')).toMatchObject({ reason: 'plots-full' });
    expect(players[0].last('plots')!.plots.every((p) => p.owner)).toBe(true);
  });

  it('gives the plot back only to the matching key, under any name', () => {
    const w = world();
    const h = w.host();
    const code = h.last('welcome')!.code;
    const j = w.join(code, 'b', 'Mika');
    j.send({ type: 'claim', plot: 2 });
    j.session.closed();
    const impostor = w.join(code, 'c', 'Mika');
    const p = w.game().island.plots[2];
    impostor.send({ type: 'place', x: p.x, y: p.y, thing: 'wood' });
    expect(impostor.last('deny')).toMatchObject({ reason: 'plot' });
    impostor.session.closed();
    const back = w.join(code, 'b', 'Mika Renamed');
    back.send({ type: 'place', x: p.x, y: p.y, thing: 'wood' });
    expect(at(w.game().island, p.x, p.y)!.b).toEqual(['grass', 'wood']);
    expect(p.owner?.name).toBe('Mika Renamed');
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
    j.send({ type: 'claim', plot: 1 });
    h.send({ type: 'kick', id: j.id });
    expect(j.last('fail')).toMatchObject({ reason: 'removed' });
    expect(j.closed).toBe(true);
    const back = w.join(code, 'b', 'Mika');
    expect(back.last('welcome')).toBeDefined();
    h.send({ type: 'ban', id: back.id });
    expect(w.join(code, 'b', 'Mika').last('fail')).toMatchObject({ reason: 'removed' });
    // a new phone: new key, same person
    const newPhone = w.join(code, '8', 'Mika');
    h.send({ type: 'hand', plot: 1, id: newPhone.id });
    expect(w.game().island.plots[1].owner?.fp).toBe(w.game().players.get(newPhone.id)!.fp);
    h.send({ type: 'hand', plot: 2, id: newPhone.id });
    expect(h.last('deny')).toMatchObject({ reason: 'hand' }); // one home per player
    h.send({ type: 'free', plot: 1 });
    expect(w.game().island.plots[1].owner).toBeUndefined();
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
    h.send({ type: 'adopt' });
    expect(h.last('deny')).toMatchObject({ reason: 'pet-locked' });
    const spots: [number, number][] = [];
    for (let i = 0; i < 3; i++) {
      const s = freeTile(g.island, (x, y) => !g.occupied(x, y) && !spots.some(([a, b]) => Math.abs(a - x) + Math.abs(b - y) < 2));
      spots.push(s);
      h.send({ type: 'place', x: s[0], y: s[1], thing: 'tree' });
    }
    const req = h.last('requests')!;
    expect(req.done).toBe('trees');
    expect(req.unlocked).toContain('pet');
    h.send({ type: 'adopt' });
    expect(h.last('deny')).toMatchObject({ reason: 'pet-home' });
    h.send({ type: 'claim', plot: 0 });
    h.send({ type: 'adopt' });
    expect(g.island.plots[0].pet).toBe(true);
    expect(h.last('plots')!.plots[0].pet).toBe(true);
  });

  it('does not count trees planted on a plot for the shared-land request', () => {
    const w = world();
    const h = w.host();
    const g = w.game();
    h.send({ type: 'claim', plot: 0 });
    const p = g.island.plots[0];
    h.send({ type: 'place', x: p.x + 1, y: p.y + 1, thing: 'tree' });
    expect(g.island.progress.trees ?? 0).toBe(0);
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

  it('saves and loads into the same island, with players getting their plots back', () => {
    const w = world();
    const h = w.host('a');
    const j = w.join(h.last('welcome')!.code, 'b', 'Mika');
    j.send({ type: 'claim', plot: 3 });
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
    const p = w2.game().island.plots[3];
    back.send({ type: 'place', x: p.x, y: p.y, thing: 'wood' });
    expect(at(w2.game().island, p.x, p.y)!.b).toEqual(['grass', 'wood']);
  });

  it('refuses a broken save file with the reason', () => {
    const w = world();
    const c = w.client();
    c.send({ type: 'load', key: key('a'), char: ch('Host'), save: { game: 'sofa-lobby', version: 7 } });
    expect(c.last('fail')).toMatchObject({ reason: 'save', detail: expect.stringMatching(/newer version/) });
  });
});
