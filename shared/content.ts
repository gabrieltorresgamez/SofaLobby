// Content is data. Adding an entry to one of these lists is all it takes to add a
// block, item, hat or request. Lookups read the lists live, so nothing is cached.

export interface BlockDef {
  name: string;
  label: string;
  colour: string;
  pattern?: 'waves' | 'dots' | 'bricks' | 'speckles' | 'tufts' | 'planks';
  onWater?: boolean; // the only kind of block that goes on water
  wall?: boolean; // a door can stand in a wall of these
}

export interface ItemDef {
  name: string;
  label: string;
  colour: string;
  shape: 'tree' | 'flower' | 'sofa' | 'bench' | 'table' | 'fence' | 'board' | 'door' | 'lantern' | 'gate' | 'switch' | 'pad' | 'arrow' | 'box';
  walk?: boolean; // characters can step onto it
  seat?: boolean;
  group?: string; // requests can count a group, e.g. every flower colour
  unlock?: string; // hidden until a finished request unlocks this name
  fixed?: boolean; // part of the island, never placed or removed
  height?: number; // in blocks, for drawing and hit tests
  inWall?: boolean; // only between two wall blocks, like a door
  of?: string; // a state of another item (an open gate): not built directly, and undone as that item
  dir?: [number, number]; // a one-way tile: nobody steps onto it against this direction
  rare?: boolean; // a villager's reward: kept in a player's bag, built only on their own plot, and traded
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
  { name: 'stone', label: 'Stone', colour: '#9c9c92', pattern: 'speckles', wall: true },
  { name: 'path', label: 'Path', colour: '#9c9c92', pattern: 'bricks' },
  { name: 'wood', label: 'Wood', colour: '#d49a5c', pattern: 'planks', wall: true },
  { name: 'roof', label: 'Roof', colour: '#ee7b6a' },
  { name: 'bridge', label: 'Bridge', colour: '#d49a5c', pattern: 'planks', onWater: true },
  { name: 'wall', label: 'Room wall', colour: '#fff3d6', wall: true },
  { name: 'floor', label: 'Floor', colour: '#e8c48f', pattern: 'planks' },
];

const GAME = '#7c89b0';
const GOLD = '#ffd24d';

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
  { name: 'lantern', label: 'Lantern', colour: '#fac775', shape: 'lantern', height: 1.3 }, // lights up at night
  // game parts, for games players make: blue-grey with a cream symbol, told apart by the symbol.
  // A switch opens or closes the gates near it; a walk that ends on a teleporter goes on to the next one.
  // North is up and to the right in the first view.
  { name: 'gate', label: 'Gate', colour: GAME, shape: 'gate', group: 'game', height: 0.9 },
  { name: 'gate-open', label: 'Open gate', colour: GAME, shape: 'gate', group: 'game', walk: true, of: 'gate', height: 0.9 },
  { name: 'switch', label: 'Switch', colour: GAME, shape: 'switch', group: 'game', height: 0.6 },
  { name: 'switch-on', label: 'Switch (on)', colour: GAME, shape: 'switch', group: 'game', of: 'switch', height: 0.6 },
  { name: 'teleporter', label: 'Teleporter', colour: GAME, shape: 'pad', group: 'game', walk: true, height: 0.1 },
  { name: 'arrow-n', label: 'One-way north', colour: GAME, shape: 'arrow', group: 'game', walk: true, dir: [0, -1], height: 0.1 },
  { name: 'arrow-e', label: 'One-way east', colour: GAME, shape: 'arrow', group: 'game', walk: true, dir: [1, 0], height: 0.1 },
  { name: 'arrow-s', label: 'One-way south', colour: GAME, shape: 'arrow', group: 'game', walk: true, dir: [0, 1], height: 0.1 },
  { name: 'arrow-w', label: 'One-way west', colour: GAME, shape: 'arrow', group: 'game', walk: true, dir: [-1, 0], height: 0.1 },
  // rare items: gold with a white sparkle. A villager gives them out; players trade them.
  { name: 'golden-tree', label: 'Golden tree', colour: GOLD, shape: 'tree', rare: true, height: 2.2 },
  { name: 'golden-sofa', label: 'Golden sofa', colour: GOLD, shape: 'sofa', rare: true, seat: true, height: 0.9 },
  { name: 'golden-bench', label: 'Golden bench', colour: GOLD, shape: 'bench', rare: true, seat: true, height: 0.7 },
  { name: 'golden-lantern', label: 'Golden lantern', colour: GOLD, shape: 'lantern', rare: true, height: 1.3 },
  { name: 'door', label: 'Door', colour: '#5a3a1c', shape: 'door', inWall: true, height: 1.6 },
  { name: 'exit', label: 'Way out', colour: '#5a3a1c', shape: 'door', fixed: true, height: 1.6 }, // in every room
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

/** Villagers visit now and then, each with one wish for the island. When it is done, everyone here gets a rare item. */
export const VILLAGERS = ['Olli', 'Pim', 'Juna', 'Taro', 'Lio'];
export const ASKS: (Pick<RequestDef, 'id' | 'text' | 'goal' | 'when'>)[] = [
  { id: 'v-flowers', text: 'Plant 4 flowers', goal: 4, when: { place: 'flower' } },
  { id: 'v-lanterns', text: 'Put up 2 lanterns', goal: 2, when: { place: 'lantern' } },
  { id: 'v-benches', text: 'Build 2 benches', goal: 2, when: { place: 'bench' } },
  { id: 'v-pond', text: 'Dig a pond of 3 water tiles', goal: 3, when: { place: 'water' } },
  { id: 'v-paths', text: 'Lay 6 path blocks', goal: 6, when: { place: 'path' } },
];
export const RARES = () => ITEMS.filter((i) => i.rare).map((i) => i.name);
export const BAG_MAX = 99; // of each rare item

/** Pets come in three kinds, in the character colours or white. */
export const PETS = [
  { name: 'dog', label: 'Dog' },
  { name: 'cat', label: 'Cat' },
  { name: 'bunny', label: 'Bunny' },
];
export const PET_COLOURS = [...COLOURS, { name: 'white', label: 'White', hex: '#ffffff' }];

/** What a pet can wish for, and what its owner does to make the wish come true: hearts. */
export const WISHES: { id: string; short: string; text: string; when: RequestDef['when'] }[] = [
  { id: 'flower', short: 'flower', text: 'a flower', when: { place: 'flower' } },
  { id: 'rest', short: 'rest', text: 'a rest on a sofa or bench', when: { event: 'sit' } },
  { id: 'beach', short: 'beach', text: 'a walk on the beach', when: { event: 'sand' } },
  { id: 'wave', short: 'wave', text: 'a wave', when: { event: 'wave' } },
  { id: 'dance', short: 'dance', text: 'a dance', when: { event: 'dance' } },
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

export const LIMITS = { name: 16, motto: 40, chat: 120, islandName: 24, stack: 6, hearing: 8, plots: 6, plotSize: 6, room: 8 };

export const SIZES = {
  small: { label: 'Small', grid: 32, players: '2–3' },
  medium: { label: 'Medium', grid: 48, players: '3–5' },
  large: { label: 'Large', grid: 64, players: '5–6' },
} as const;
export type Size = keyof typeof SIZES;

export const block = (name: string) => BLOCKS.find((b) => b.name === name);
export const item = (name: string) => ITEMS.find((i) => i.name === name);

/** Things a player can pick in the toolbar, given what the island has unlocked. */
/** Neither a block nor an item: built on a tile with one block, it turns the tile into water. A block built on water fills it. */
export const WATER = 'water';

export const label = (thing: string) => (thing === WATER ? 'Water' : block(thing)?.label ?? item(thing)?.label ?? thing);

export function placeables(unlocked: readonly string[]): string[] {
  return [
    ...BLOCKS.map((b) => b.name),
    WATER,
    ...ITEMS.filter((i) => !i.fixed && !i.of && !i.rare && (!i.unlock || unlocked.includes(i.unlock))).map((i) => i.name),
  ];
}

export function requestMatches(r: Pick<RequestDef, 'when'>, ev: { place?: string; shared?: boolean; event?: string }): boolean {
  if (r.when.event) return r.when.event === ev.event;
  if (!ev.place || !r.when.place) return false;
  const name = ev.place;
  const hit = name === r.when.place || item(name)?.group === r.when.place;
  return hit && (!r.when.shared || !!ev.shared);
}
