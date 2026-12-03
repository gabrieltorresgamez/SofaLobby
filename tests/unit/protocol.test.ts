import { describe, expect, it } from 'vitest';
import { MAX_SMALL, parse } from '../../shared/protocol.ts';

const char = { name: 'Mika', skin: 0, colour: 'aqua', hat: 'cap', motto: 'hi' };
const key = 'a'.repeat(64);

describe('message checks', () => {
  it('accepts known messages with the right fields', () => {
    expect(parse(JSON.stringify({ type: 'walk', x: 3, y: 4 }))).toEqual({ type: 'walk', x: 3, y: 4 });
    expect(parse(JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'small' }))?.type).toBe('create');
    // the island from the host's preview
    expect(parse(JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'huge', seed: 2 ** 32 - 1 }))).toMatchObject({ size: 'huge', seed: 2 ** 32 - 1 });
    expect(parse(JSON.stringify({ type: 'free', plot: 9 }))).toEqual({ type: 'free', plot: 9 }); // a huge island has ten homes
    expect(parse(JSON.stringify({ type: 'chat', text: 'hey', mode: 'whisper', to: '0a1b2c3d' }))).toMatchObject({ to: '0a1b2c3d' });
    // a block's level is optional
    expect(parse(JSON.stringify({ type: 'place', x: 1, y: 2, thing: 'roof', z: 3 }))).toEqual({ type: 'place', x: 1, y: 2, thing: 'roof', z: 3 });
    expect(parse(JSON.stringify({ type: 'remove', x: 1, y: 2 }))).toEqual({ type: 'remove', x: 1, y: 2 });
  });

  it('drops junk, unknown types and wrong fields', () => {
    for (const raw of [
      'not json', '[]', 'null', '{}', '{"type":"fly"}', '{"type":"__proto__"}', '{"type":"walk","x":"1","y":2}',
      '{"type":"walk","x":1.5,"y":2}', '{"type":"walk","x":-1,"y":2}', '{"type":"chat","text":"","mode":"say"}',
      '{"type":"place","x":1,"y":2,"thing":"roof","z":256}', '{"type":"remove","x":1,"y":2,"z":"3"}', '{"type":"remove","x":1,"y":2,"z":null}',
      '{"type":"chat","text":"hi","mode":"yell"}', '{"type":"chat","text":"hi","mode":"whisper"}',
      JSON.stringify({ type: 'join', key: 'short', char, code: 'x'.repeat(22) }),
      JSON.stringify({ type: 'join', key, char: { ...char, colour: 'red' }, code: 'x'.repeat(22) }),
      JSON.stringify({ type: 'join', key, char: { ...char, skin: 9 }, code: 'x'.repeat(22) }),
      JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'vast' }),
      JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'small', seed: -1 }),
      JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'small', seed: 2 ** 32 }),
      JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'small', seed: 1.5 }),
      '{"type":"free","plot":10}',
      JSON.stringify({ type: 'create', key, char, name: 'Isle', size: 'giant' }),
    ]) expect(parse(raw), raw).toBeNull();
  });

  it('enforces length limits on names, mottos and chat lines', () => {
    const j = (c: object) => parse(JSON.stringify({ type: 'join', key, char: { ...char, ...c }, code: 'x'.repeat(22) }));
    expect(j({ name: 'x'.repeat(16) })).not.toBeNull();
    expect(j({ name: 'x'.repeat(17) })).toBeNull();
    expect(j({ name: '   ' })).toBeNull();
    expect(j({ motto: 'x'.repeat(40) })).not.toBeNull();
    expect(j({ motto: 'x'.repeat(41) })).toBeNull();
    expect(parse(JSON.stringify({ type: 'chat', text: 'x'.repeat(120), mode: 'say' }))).not.toBeNull();
    expect(parse(JSON.stringify({ type: 'chat', text: 'x'.repeat(121), mode: 'say' }))).toBeNull();
  });

  it('drops oversized messages', () => {
    const big = JSON.stringify({ type: 'walk', x: 1, y: 1, pad: 'x'.repeat(MAX_SMALL) });
    expect(parse(big)).toBeNull();
  });

  it('drops extra fields, so nobody can pose as another sender', () => {
    const m = parse(JSON.stringify({ type: 'chat', text: 'hi', mode: 'say', from: 'deadbeef', name: 'Host' }));
    expect(m).toEqual({ type: 'chat', text: 'hi', mode: 'say' });
  });

  it('strips control characters and line breaks', () => {
    expect(parse(JSON.stringify({ type: 'chat', text: 'a\nb\u0007c ', mode: 'say' }))).toMatchObject({ text: 'abc' });
  });
});
