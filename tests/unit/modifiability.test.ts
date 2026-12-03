import { afterEach, describe, expect, it } from 'vitest';
import { ITEMS, placeables, REQUESTS } from '../../shared/content.ts';
import { at, isShared, isWater, plotAt } from '../../shared/island.ts';
import type { ServerMsg } from '../../shared/protocol.ts';
import { fromSave } from '../../shared/save.ts';
import { Lobby } from '../../server/game.ts';

// Adds a new item and a new request through their lists alone, with no other code changed.
describe('content is data', () => {
  const items = ITEMS.length;
  const requests = REQUESTS.length;
  afterEach(() => {
    ITEMS.length = items;
    REQUESTS.length = requests;
  });

  it('takes a new item and a new request from their lists, and still loads an older save', () => {
    const inbox: ServerMsg[] = [];
    const lobby = new Lobby({}, () => 0, () => {});
    const s = lobby.connect({ send: (t) => inbox.push(JSON.parse(t)), close: () => {} });
    s.receive(JSON.stringify({ type: 'create', key: 'a'.repeat(64), char: { name: 'Host', skin: 0, colour: 'blue', hat: 'cap', motto: '' }, name: 'Old Isle', size: 'small' }));
    const game = [...lobby.islands.values()][0];
    s.receive(JSON.stringify({ type: 'save' }));
    const oldSave = JSON.parse(JSON.stringify((inbox.find((m) => m.type === 'save') as { save: unknown }).save));

    ITEMS.push({ name: 'birdbath', label: 'Birdbath', colour: '#9c9c92', shape: 'box', height: 0.8, unlock: 'birdbath' });
    REQUESTS.push({ id: 'birdbaths', text: 'Plant 2 white flowers', goal: 2, when: { place: 'flower' }, reward: 'The birdbath', unlocks: ['birdbath'] });

    expect(placeables(game.island.unlocked)).not.toContain('birdbath');
    const free: [number, number][] = [];
    const is = game.island;
    for (let y = 0; y < is.w && free.length < 3; y++) for (let x = 0; x < is.w && free.length < 3; x++) {
      const t = at(is, x, y)!;
      if (!isWater(t) && !t.i && t.b.length === 1 && isShared(is, x, y) && plotAt(is, x, y) < 0 && !game.occupied(x, y)) free.push([x, y]);
    }
    s.receive(JSON.stringify({ type: 'place', x: free[0][0], y: free[0][1], thing: 'birdbath' }));
    expect(inbox.at(-1)).toMatchObject({ type: 'deny', reason: 'locked' });
    for (const [x, y] of free.slice(0, 2)) s.receive(JSON.stringify({ type: 'place', x, y, thing: 'flower' }));
    expect(inbox.filter((m) => m.type === 'requests').at(-1)).toMatchObject({ done: 'birdbaths' });
    expect(placeables(game.island.unlocked)).toContain('birdbath');
    s.receive(JSON.stringify({ type: 'place', x: free[2][0], y: free[2][1], thing: 'birdbath' }));
    expect(at(is, free[2][0], free[2][1])!.i).toBe('birdbath');

    const loaded = fromSave(oldSave);
    expect(typeof loaded).toBe('object');
  });
});
