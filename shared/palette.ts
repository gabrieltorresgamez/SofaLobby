// The palette from PLAN.md "Look and colour", with the contrast each colour is listed at.
// tests/unit/palette.test.ts checks every row, so a colour that drifts stops the build.

export const INK = '#2a2a33';
export const PANEL = '#fff8e7';
export const GROUNDS = { grass: '#8fcf5a', plot: '#b9e58c', sand: '#f7e6b0', stone: '#9c9c92' };

/** [what, hex, listed contrast, against (default ink)] */
export type Check = [string, string, number, string?];
/** [what, hex, minimum contrast, against every one of these] */
export type MinCheck = [string, string, number, string[]];

export const CHECKS: Check[] = [
  ['grass', '#8fcf5a', 7.6], ['plot ground', '#b9e58c', 9.9], ['plot ground vs grass', '#b9e58c', 1.3, '#8fcf5a'],
  ['sand', '#f7e6b0', 11.4], ['water', '#4a9fd8', 4.9], ['stone and path', '#9c9c92', 5.1],
  ['wood', '#d49a5c', 5.8], ['leaves', '#5cbf68', 6.2], ['roof coral', '#ee7b6a', 5.2],
  ['flower white', '#ffffff', 14.2], ['flower pink', '#ed93b1', 6.4], ['flower yellow', '#fac775', 9.1],
  ['purple', '#8f88e6', 4.6], ['orange', '#f2ae45', 7.4], ['pink', '#ed93b1', 6.4], ['cream', '#fff8e7', 13.4],
  ['aqua', '#5dcaa5', 7.1], ['blue', '#378add', 4.0], ['speaker', '#aca7bb', 6.1], ['snow', '#f4f6fb', 13.2],
  ['skin 1', '#fbe0c8', 11.2], ['skin 2', '#e8b88a', 7.9], ['skin 3', '#c68c5c', 4.9], ['skin 4', '#a26a40', 3.2], ['skin 5', '#5e3b24', 1.4],
  ['panel text', INK, 13.4, PANEL], ['secondary text', '#5f5e5a', 6.1, PANEL],
  ['main button', '#ffffff', 5.5, '#b64236'], ['main button hover', '#ffffff', 7.1, '#9c362c'], ['speech bubble', '#ffffff', 14.2],
  // later versions, fixed now
  ['room wall', '#fff3d6', 12.9], ['room floor', '#e8c48f', 8.6], ['door', '#5a3a1c', 1.4],
  ['game parts', '#7c89b0', 4.1], ['game part symbol', PANEL, 3.3, '#7c89b0'], ['gold', '#ffd24d', 9.9],
  ['success text', '#27703a', 5.7, PANEL], ['warning text', '#7a5200', 6.5, PANEL], ['error text', '#b64236', 5.2, PANEL],
];

export const MIN_CHECKS: MinCheck[] = [
  ['skin 5 on every ground', '#5e3b24', 3.5, Object.values(GROUNDS)],
  ['door on wood, stone, room wall', '#5a3a1c', 3.65, ['#d49a5c', '#9c9c92', '#fff3d6']],
];

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** The day goes round in five parts. Each tints terrain and building blocks; characters and the interface keep their colours. */
export type Part = 'morning' | 'day' | 'golden' | 'dusk' | 'night';
export const PARTS: Part[] = ['morning', 'day', 'golden', 'dusk', 'night'];
/** A tint: red, green and blue factors, then a lift towards white. */
export type Tint = [number, number, number, number];
const TINTS: Record<Part, Tint> = {
  morning: [1, 0.94, 0.96, 0.04], // soft and a little pink
  day: [1, 1, 1, 0],
  golden: [1, 0.88, 0.7, 0], // warm
  dusk: [0.9, 0.82, 0.94, 0], // violet, and darker
  night: [0.78, 0.82, 1, 0], // red at 78%, green at 82%, blue unchanged
};
export const WEATHERS = [null, 'clear', 'clouds', 'fog', 'rain', 'snow', 'storm'];
/** A part's tint in some weather: clouds and storms mute the golden hour and darken the dusk, fog pales the morning, rain darkens the night. */
export function tintOf(part: Part, weather?: string | null): Tint {
  let [r, g, b, lift] = TINTS[part];
  const grey = weather === 'clouds' || weather === 'storm';
  if (grey && part === 'golden') [r, g, b] = [(r + 1) / 2, (g + 1) / 2, (b + 1) / 2];
  const dark = (grey && part === 'dusk') || (weather === 'rain' && part === 'night') ? 0.97 : 1;
  if (weather === 'fog' && part === 'morning') lift += 0.1;
  return [r * dark, g * dark, b * dark, lift];
}
export function tint(hex: string, [fr, fg, fb, lift]: Tint): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return '#' + [r * fr, g * fg, b * fb].map((v) => Math.round(v + (255 - v) * lift).toString(16).padStart(2, '0')).join('');
}
/** The night tint for terrain and building blocks. */
export const night = (hex: string) => tint(hex, TINTS.night);

const MIN = 60_000, HOUR = 60 * MIN;
/**
 * The part of the day at `now`, from the sunrise and sunset (ms) of the days around it: morning from half an hour before
 * sunrise to two and a half hours after, the golden hour the hour and a half before sunset, dusk the 45 minutes after it.
 */
export function dayPart(now: number, days: [number, number][]): Part {
  for (const [rise, set] of days) {
    if (now >= rise - 30 * MIN && now < rise + 2.5 * HOUR) return 'morning';
    if (now >= rise + 2.5 * HOUR && now < set - 1.5 * HOUR) return 'day';
    if (now >= set - 1.5 * HOUR && now < set) return 'golden';
    if (now >= set && now < set + 45 * MIN) return 'dusk';
  }
  return 'night';
}
/** By the player's own clock the sun rises at 6:30 and sets at 19:15 every day, so night is 20:00 to 6:00. */
export function clockPart(d: Date): Part {
  const day = (k: number): [number, number] => {
    const a = new Date(d);
    a.setDate(d.getDate() + k);
    return [a.setHours(6, 30, 0, 0), a.setHours(19, 15, 0, 0)];
  };
  return dayPart(d.getTime(), [day(-1), day(0), day(1)]);
}
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
/** By the player's own clock, as the day is: spring from March, summer from June, autumn from September, winter from December. */
// ponytail: northern seasons for everyone; follow the host's city, as the sun can, when friends in the south play
export const seasonOf = (d: Date): Season => (['winter', 'spring', 'summer', 'autumn'] as const)[Math.floor(((d.getMonth() + 1) % 12) / 3)];
/**
 * Autumn leaves, one colour a tree, from colours the island already has: still green, turning, orange and red. No yellow:
 * near the flowers' it reads as orange, and a clear one would pass for the rare golden tree.
 */
export const AUTUMN = ['#5cbf68', '#b9e58c', '#f2ae45', '#ee7b6a'];
/** Spring: cherries in full pink bloom, and blossom in the pink and white of the flowers on other trees. */
export const BLOSSOM = ['#ed93b1', '#ffffff'];

/**
 * Sunlight, in clear weather or with the weather off, from the morning to the golden hour: where the sun is seen from the
 * island (x east, y south: low in the east-north-east in the morning, high in the south by day, low in the south-west in
 * the golden hour), how long a shadow falls for each level of height, in tiles, the tint of what lies in a shadow, and the
 * tints of a side turned away from the sun and of one facing it. By day the sides keep their 85% and 72%. From dusk the
 * sun is down, and grey weather hides it.
 */
export type Sun = { to: [number, number]; len: number; shadow: Tint; sides?: [Tint, Tint] };
const SUNS: Partial<Record<Part, Sun>> = {
  morning: { to: [0.8, -0.6], len: 1, shadow: [0.84, 0.83, 0.96, 0], sides: [[0.86, 0.86, 0.98, 0], [1, 0.97, 0.95, 0]] },
  day: { to: [0.45, 0.89], len: 0.35, shadow: [0.86, 0.86, 0.94, 0] },
  golden: { to: [-0.6, 0.8], len: 1.3, shadow: [0.8, 0.78, 0.96, 0], sides: [[0.84, 0.84, 1, 0], [1, 0.97, 0.88, 0.05]] }, // warm in the sun, cool away from it
};
export const sunOf = (part: Part, weather?: string | null): Sun | null => (!weather || weather === 'clear' ? SUNS[part] ?? null : null);
/** The tint of a side that faces the sun by `a`: 0 turned away from it or edge on, 1 square on. */
export const sideTint = ([away, facing]: [Tint, Tint], a: number): Tint => away.map((v, i) => v + (facing[i] - v) * a) as Tint;

/** In any tinted light, sides are shaded more gently: left at 92%, right at 84%. */
export const NIGHT_SIDES: [number, number] = [0.92, 0.84];

/** Scales a colour's brightness: sides of blocks use 0.85 (left) and 0.72 (right). */
export function shade(hex: string, f: number): string {
  return '#' + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f)).toString(16).padStart(2, '0')).join('');
}
