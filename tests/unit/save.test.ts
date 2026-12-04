import { describe, expect, it } from 'vitest';
import { generate, type Island } from '../../shared/island.ts';
import { fromSave, SAVE_VERSION, toSave } from '../../shared/save.ts';

const is = () => {
  const i = generate(11, 'small', 'Saved Isle', 'ab'.repeat(16));
  i.plots[0].owner = { fp: 'f'.repeat(64), name: 'Mika', motto: 'hello' };
  i.plots[0].pet = { kind: 'cat', colour: 'white', wish: 'wave' };
  i.plots[0].friends = ['e'.repeat(64)];
  i.progress = { flowers: 2, paths: 10 };
  i.unlocked = ['fence'];
  i.plots[0].room.door = 'locked';
  i.plots[0].room.tiles[10] = { b: ['floor', 'wall'] };
  i.plots[0].room.tiles[20].i = 'sofa';
  i.tiles[i.tiles.findIndex((t) => t.b.join() === 'grass' && !t.i)] = { b: ['grass'], i: 'tree', p: 20426 }; // planted, growing
  return i;
};

describe('save file', () => {
  it('keeps the six homes of a small island made before small islands had four, and refuses too few or too many', () => {
    const s = toSave(is());
    const six = structuredClone(s);
    six.island.plots.push(...structuredClone(s.island.plots.slice(1, 3)));
    expect(six.island.plots).toHaveLength(6);
    expect((fromSave(six) as Island).plots).toHaveLength(6);
    for (const n of [3, 11]) {
      const odd = structuredClone(s);
      odd.island.plots = Array.from({ length: n }, () => structuredClone(s.island.plots[1]));
      expect(fromSave(odd)).toMatch(/plots/);
    }
  });

  it('loads back into the identical island', () => {
    const a = is();
    const back = fromSave(JSON.parse(JSON.stringify(toSave(a))));
    delete a.plots[0].pet!.wish; // a pet's wish is of the moment: not saved
    expect(back).toEqual(a);
  });

  it('carries a version number, stores blocks by name, and holds no chat', () => {
    const s = toSave(is());
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.island.tiles.some((t) => t.includes('grass'))).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/chat/i);
  });

  it('refuses a version it does not know, with a clear reason', () => {
    const s = toSave(is());
    expect(fromSave({ ...s, version: 99 })).toMatch(/newer version/);
    expect(fromSave({ ...s, version: 0 })).toMatch(/version/);
    expect(fromSave({ ...s, version: 4 })).toEqual(fromSave(s)); // version 4 had no gaps, and reads as it is
    expect(fromSave({ hello: 1 })).toMatch(/isn't a Sofa Lobby save/);
    expect(fromSave(null)).toMatch(/isn't a Sofa Lobby save/);
  });

  it('treats the file as untrusted input', () => {
    const s = toSave(is());
    const bad = (f: (x: typeof s) => void) => {
      const c = structuredClone(s);
      f(c);
      return fromSave(c);
    };
    expect(bad((c) => { c.island.tiles[0] = 'lava'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'grass|dragon'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'grass,stone*256'; })).toMatch(/damaged/); // 257 blocks
    expect(bad((c) => { c.island.tiles[0] = 'stone*0'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'stone*2*2'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'stone*x'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'bridge,grass'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'air,grass'; })).toMatch(/damaged/); // a gap is never first or last
    expect(bad((c) => { c.island.tiles[0] = 'grass,air'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles.pop(); })).toMatch(/tile count/);
    expect(bad((c) => { c.island.size = 'vast' as 'small'; })).toMatch(/size/);
    expect(bad((c) => { c.island.plots[0].owner!.fp = 'nope'; })).toMatch(/owner/);
    expect(bad((c) => { c.island.plots[0].owner!.name = 'x'.repeat(50); })).toMatch(/owner name/);
    expect(bad((c) => { c.island.plots[1].x = 999; })).toMatch(/plot position/);
    expect(bad((c) => { c.island.plots.pop(); })).toMatch(/plots/);
    expect(bad((c) => { c.island.progress = { flowers: -1 }; })).toMatch(/progress/);
    expect(bad((c) => { c.island.id = '../etc'; })).toMatch(/id/);
    expect(bad((c) => { c.island.tiles = c.island.tiles.map((t) => t.replace('|board', '')); })).toMatch(/notice board/);
  });

  it('keeps the day each planted tree was planted, refuses a damaged one, and reads trees from before version 6 as grown', () => {
    const s = toSave(is());
    const k = s.island.tiles.indexOf('grass|tree@20426');
    expect(k).toBeGreaterThanOrEqual(0);
    const bad = (tile: string) => fromSave({ ...s, island: { ...s.island, tiles: s.island.tiles.map((t, i) => (i === k ? tile : t)) } });
    for (const t of ['grass|bench@20426', 'grass|tree@', 'grass|tree@-1', 'grass|tree@1e5', 'grass|tree@1234567', 'grass|tree@1@2']) expect(bad(t), t).toMatch(/planting day/);
    const v5 = { ...s, version: 5, island: { ...s.island, tiles: s.island.tiles.map((t) => t.replace(/@\d+$/, '')) } };
    expect((fromSave(v5) as Island).tiles[k]).toEqual({ b: ['grass'], i: 'tree' });
  });

  it('cleans names and mottos from a file as typed ones are, and refuses a name that is nothing else', () => {
    const s = toSave(is());
    s.island.name = '\u0000Saved  Isle\n';
    s.island.plots[0].owner = { fp: 'f'.repeat(64), name: 'Mi\u0007ka', motto: 'hel\u009flo\r' };
    const back = fromSave(s) as Island;
    expect(back.name).toBe('Saved Isle');
    expect(back.plots[0].owner).toMatchObject({ name: 'Mika', motto: 'hello' });
    expect(fromSave({ ...s, island: { ...s.island, name: '\u0001\u0002 ' } })).toMatch(/island name/);
  });

  it('packs runs of a block, so a tower stays short, and still reads version 3 tiles written out', () => {
    const a = is();
    a.tiles[0] = { b: ['grass', ...Array(12).fill('stone'), 'wood', 'wood', 'roof'], i: 'flower' };
    const s = toSave(a);
    expect(s.island.tiles[0]).toBe('grass,stone*12,wood*2,roof|flower');
    expect((fromSave(JSON.parse(JSON.stringify(s))) as Island).tiles[0]).toEqual(a.tiles[0]);
    a.tiles[1] = { b: ['grass', 'air', 'air', 'roof'] }; // an overhang keeps its gap
    expect((fromSave(JSON.parse(JSON.stringify(toSave(a)))) as Island).tiles[1]).toEqual(a.tiles[1]);
    expect(toSave(a).island.tiles[1]).toBe('grass,air*2,roof');
    const v3 = structuredClone(toSave(is()));
    v3.version = 3;
    v3.island.tiles[1] = 'grass,wood,wood,wood';
    expect((fromSave(v3) as Island).tiles[1].b).toEqual(['grass', 'wood', 'wood', 'wood']);
  });

  it('cuts towers built before the limit of 16 down to it, with any gap left at the top', () => {
    const old = structuredClone(toSave(is()));
    old.island.tiles[0] = 'grass,stone*250,roof|flower';
    old.island.tiles[1] = 'grass,air*20,roof';
    const loaded = fromSave(old) as Island;
    expect(loaded.tiles[0]).toEqual({ b: ['grass', ...Array(15).fill('stone')], i: 'flower' });
    expect(loaded.tiles[1]).toEqual({ b: ['grass'] });
  });

  it('loads version 2 files, whose pets were a yes or no, as orange dogs', () => {
    const v2 = structuredClone(toSave(is())) as unknown as { version: number; island: { plots: { pet: unknown }[] } };
    v2.version = 2;
    v2.island.plots[0].pet = true;
    v2.island.plots[1].pet = false;
    const back = fromSave(v2) as Island;
    expect(back.plots[0].pet).toEqual({ kind: 'dog', colour: 'orange' });
    expect(back.plots[1].pet).toBeNull();
    const bad = structuredClone(toSave(is())) as unknown as { island: { plots: { pet: unknown }[] } };
    bad.island.plots[0].pet = { kind: 'dragon', colour: 'orange' };
    expect(fromSave(bad)).toMatch(/plot pet/);
    bad.island.plots[0].pet = true; // a yes-or-no pet in a version 3 file
    expect(fromSave(bad)).toMatch(/plot pet/);
  });

  it('keeps each plot\'s room, and still loads version 1 files with empty rooms', () => {
    const s = toSave(is());
    expect(s.island.plots[0].room).toMatchObject({ door: 'locked' });
    expect(s.island.plots[0].room!.tiles[20]).toBe('floor|sofa');
    const v1 = structuredClone(s) as { version: number; island: { plots: { room?: unknown }[] } };
    v1.version = 1;
    for (const p of v1.island.plots) delete p.room;
    const back = fromSave(v1) as Island;
    expect(v1.island.plots[0].room).toBeUndefined(); // the upgrade works on a copy
    expect(back.plots[0].room.door).toBe('bell');
    expect(fromSave({ ...v1, version: 1.5 })).toMatch(/does not know/);
    expect(fromSave({ ...v1, version: 0 })).toMatch(/does not know/);
    expect(fromSave({ ...v1, island: 'x' })).toMatch(/no island/);
    expect(back.plots[0].room.tiles.every((t, i) => t.b.join() === 'floor' && (t.i === 'exit') === (i === 24))).toBe(true);
  });

  it('refuses a damaged room', () => {
    const s = toSave(is());
    const bad = (f: (x: typeof s) => void) => {
      const c = structuredClone(s);
      f(c);
      return fromSave(c);
    };
    expect(bad((c) => { c.island.plots[0].room!.door = 'ajar' as 'open'; })).toMatch(/room door/);
    expect(bad((c) => { c.island.plots[0].room!.tiles.pop(); })).toMatch(/room tile count/);
    expect(bad((c) => { c.island.plots[0].room!.tiles[5] = ''; })).toMatch(/room tile/); // no water in rooms
    expect(bad((c) => { c.island.plots[0].room!.tiles[5] = 'floor|board'; })).toMatch(/room tile/);
    expect(bad((c) => { c.island.plots[0].room!.tiles[5] = 'floor|exit'; })).toMatch(/way out/);
    expect(bad((c) => { c.island.plots[0].room!.tiles[24] = 'floor'; })).toMatch(/way out/);
    expect(bad((c) => { c.island.plots[0].room!.tiles[5] = 'lava'; })).toMatch(/room unknown block/);
    expect(bad((c) => { delete c.island.plots[0].room; })).toMatch(/room door/);
    expect(bad((c) => { c.island.tiles[c.island.tiles.indexOf('grass')] = 'grass|exit'; })).toMatch(/way out on the island/);
  });
});
