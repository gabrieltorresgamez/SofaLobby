import { describe, expect, it } from 'vitest';
import { generate } from '../../shared/island.ts';
import { fromSave, SAVE_VERSION, toSave } from '../../shared/save.ts';

const is = () => {
  const i = generate(11, 'small', 'Saved Isle', 'ab'.repeat(16));
  i.plots[0].owner = { fp: 'f'.repeat(64), name: 'Mika', motto: 'hello' };
  i.plots[0].pet = true;
  i.plots[0].friends = ['e'.repeat(64)];
  i.progress = { flowers: 2, paths: 10 };
  i.unlocked = ['fence'];
  return i;
};

describe('save file', () => {
  it('loads back into the identical island', () => {
    const a = is();
    const back = fromSave(JSON.parse(JSON.stringify(toSave(a))));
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
    expect(bad((c) => { c.island.tiles[0] = 'grass,grass,grass,grass,grass,grass,grass'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles[0] = 'bridge,grass'; })).toMatch(/damaged/);
    expect(bad((c) => { c.island.tiles.pop(); })).toMatch(/tile count/);
    expect(bad((c) => { c.island.size = 'huge' as 'small'; })).toMatch(/size/);
    expect(bad((c) => { c.island.plots[0].owner!.fp = 'nope'; })).toMatch(/owner/);
    expect(bad((c) => { c.island.plots[0].owner!.name = 'x'.repeat(50); })).toMatch(/owner name/);
    expect(bad((c) => { c.island.plots[1].x = 999; })).toMatch(/plot position/);
    expect(bad((c) => { c.island.plots.pop(); })).toMatch(/plots/);
    expect(bad((c) => { c.island.progress = { flowers: -1 }; })).toMatch(/progress/);
    expect(bad((c) => { c.island.id = '../etc'; })).toMatch(/id/);
    expect(bad((c) => { c.island.tiles = c.island.tiles.map((t) => t.replace('|board', '')); })).toMatch(/notice board/);
  });
});
