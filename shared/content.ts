// Content is data. Adding an entry to one of these lists is all it takes to add a
// block, item, hat or request. Lookups read the lists live, so nothing is cached.

export interface BlockDef {
  name: string;
  label: string;
  colour: string;
  pattern?: 'waves' | 'dots' | 'bricks' | 'speckles' | 'tufts' | 'planks';
  onWater?: boolean; // the only kind of block that goes on water
}

export interface ItemDef {
  name: string;
  label: string;
  colour: string;
  shape: 'tree' | 'flower' | 'sofa' | 'bench' | 'table' | 'fence' | 'board' | 'box';
  walk?: boolean; // characters can step onto it
  seat?: boolean;
  group?: string; // requests can count a group, e.g. every flower colour
  unlock?: string; // hidden until a finished request unlocks this name
  fixed?: boolean; // part of the island, never placed or removed
  height?: number; // in blocks, for drawing and hit tests
}

export interface RequestDef {
  id: string;
  text: string;
  goal: number;
  when: { place?: string; shared?: boolean; event?: string };
  reward: string;
  unlocks: string[];
  minPlayers?: number;
}

export const BLOCKS: BlockDef[] = [
  { name: 'grass', label: 'Grass', colour: '#8fcf5a', pattern: 'tufts' },
  { name: 'sand', label: 'Sand', colour: '#f7e6b0', pattern: 'dots' },
  { name: 'stone', label: 'Stone', colour: '#9c9c92', pattern: 'speckles' },
  { name: 'path', label: 'Path', colour: '#9c9c92', pattern: 'bricks' },
  { name: 'wood', label: 'Wood', colour: '#d49a5c', pattern: 'planks' },
  { name: 'roof', label: 'Roof', colour: '#ee7b6a' },
  { name: 'bridge', label: 'Bridge', colour: '#d49a5c', pattern: 'planks', onWater: true },
];

export const ITEMS: ItemDef[] = [
  { name: 'tree', label: 'Tree', colour: '#5cbf68', shape: 'tree', height: 2.2 },
  { name: 'flower', label: 'White flower', colour: '#ffffff', shape: 'flower', walk: true, group: 'flower' },
  { name: 'flower-pink', label: 'Pink flower', colour: '#ed93b1', shape: 'flower', walk: true, group: 'flower', unlock: 'flower-pink' },
  { name: 'flower-yellow', label: 'Yellow flower', colour: '#fac775', shape: 'flower', walk: true, group: 'flower', unlock: 'flower-yellow' },
  { name: 'sofa', label: 'Sofa', colour: '#ee7b6a', shape: 'sofa', seat: true, height: 0.9 },
  { name: 'bench', label: 'Bench', colour: '#d49a5c', shape: 'bench', seat: true, height: 0.7 },
  { name: 'table', label: 'Table', colour: '#d49a5c', shape: 'table', unlock: 'table', height: 0.8 },
  { name: 'fence', label: 'Fence', colour: '#d49a5c', shape: 'fence', unlock: 'fence', height: 0.8 },
  { name: 'board', label: 'Notice board', colour: '#d49a5c', shape: 'board', fixed: true, height: 1.6 },
];

export const HATS = [
  { name: 'none', label: 'None' },
  { name: 'cap', label: 'Cap' },
  { name: 'straw', label: 'Straw hat' },
  { name: 'beanie', label: 'Beanie' },
];

export const COLOURS = [
  { name: 'purple', label: 'Purple', hex: '#8f88e6' },
  { name: 'orange', label: 'Orange', hex: '#f2ae45' },
  { name: 'pink', label: 'Pink', hex: '#ed93b1' },
  { name: 'cream', label: 'Cream', hex: '#fff8e7' },
  { name: 'aqua', label: 'Aqua', hex: '#5dcaa5' },
  { name: 'blue', label: 'Blue', hex: '#378add' },
];

export const SKIN_TONES = ['#fbe0c8', '#e8b88a', '#c68c5c', '#a26a40', '#5e3b24'];

export const REQUESTS: RequestDef[] = [
  { id: 'flowers', text: 'Plant 5 flowers', goal: 5, when: { place: 'flower' }, reward: 'Pink and yellow flowers', unlocks: ['flower-pink', 'flower-yellow'] },
  { id: 'paths', text: 'Lay 10 path blocks', goal: 10, when: { place: 'path' }, reward: 'The fence item', unlocks: ['fence'] },
  // ponytail: counts bridge blocks placed, not 3 in one line; check connectivity if players game it
  { id: 'bridge', text: 'Build a bridge of 3 blocks', goal: 3, when: { place: 'bridge' }, reward: 'The table item', unlocks: ['table'] },
  { id: 'trees', text: 'Plant 3 trees on shared land', goal: 3, when: { place: 'tree', shared: true }, reward: 'The pet can be adopted', unlocks: ['pet'] },
  { id: 'sofa', text: 'Two players sit on a sofa together', goal: 1, when: { event: 'sofa-together' }, reward: "A star next to the island's name", unlocks: ['star'], minPlayers: 2 },
];

export const LIMITS = { name: 16, motto: 40, chat: 120, islandName: 24, stack: 6, hearing: 8, plots: 6, plotSize: 6 };

export const SIZES = {
  small: { label: 'Small', grid: 32, players: '2–3' },
  medium: { label: 'Medium', grid: 48, players: '3–5' },
  large: { label: 'Large', grid: 64, players: '5–6' },
} as const;
export type Size = keyof typeof SIZES;

export const block = (name: string) => BLOCKS.find((b) => b.name === name);
export const item = (name: string) => ITEMS.find((i) => i.name === name);

/** Things a player can pick in the toolbar, given what the island has unlocked. */
export function placeables(unlocked: readonly string[]): string[] {
  return [
    ...BLOCKS.map((b) => b.name),
    ...ITEMS.filter((i) => !i.fixed && (!i.unlock || unlocked.includes(i.unlock))).map((i) => i.name),
  ];
}

export function requestMatches(r: RequestDef, ev: { place?: string; shared?: boolean; event?: string }): boolean {
  if (r.when.event) return r.when.event === ev.event;
  if (!ev.place || !r.when.place) return false;
  const name = ev.place;
  const hit = name === r.when.place || item(name)?.group === r.when.place;
  return hit && (!r.when.shared || !!ev.shared);
}
