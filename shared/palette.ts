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
  ['aqua', '#5dcaa5', 7.1], ['blue', '#378add', 4.0],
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

/** The night tint for terrain and building blocks: red at 78%, green at 82%, blue unchanged. */
export function night(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return '#' + [r * 0.78, g * 0.82, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}
/** At night, sides are shaded more gently: left at 92%, right at 84%. */
export const NIGHT_SIDES: [number, number] = [0.92, 0.84];

/** Scales a colour's brightness: sides of blocks use 0.85 (left) and 0.72 (right). */
export function shade(hex: string, f: number): string {
  return '#' + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f)).toString(16).padStart(2, '0')).join('');
}
