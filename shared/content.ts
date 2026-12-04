// Content is data. Adding an entry to one of these lists is all it takes to add a
// block, item, hat or request. Lookups read the lists live, so nothing is cached.

export interface BlockDef {
  name: string;
  label: string;
  colour: string;
  pattern?: 'waves' | 'dots' | 'bricks' | 'speckles' | 'tufts' | 'planks' | 'speaker';
  onWater?: boolean; // the only kind of block that goes on water
  wall?: boolean; // a door can stand in a wall of these
  unlock?: string; // hidden until a finished request unlocks this name
  ground?: boolean; // placed on other ground it takes its place; on its own kind it stacks
}

export interface ItemDef {
  name: string;
  label: string;
  colour: string;
  shape: 'tree' | 'flower' | 'sofa' | 'bench' | 'table' | 'fence' | 'board' | 'door' | 'lantern' | 'gate' | 'switch' | 'pad' | 'arrow' | 'box'
    | 'rock' | 'bush' | 'reeds' | 'chest' | 'ladder' | 'parasol' | 'campfire' | 'bed';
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
  climb?: boolean; // a ladder: leans on a block beside it, and climbs from its tile to any floor beside it, as high as there is room
}

export interface RequestDef {
  id: string;
  text: string;
  goal: number;
  when: { place?: string; shared?: boolean; room?: boolean; event?: string };
  reward: string;
  unlocks: string[];
  rare?: string; // every player on the island gets one of these rare items when it is done
  after?: string; // shows, and counts, only once this request is done
  minPlayers?: number;
  sizes?: Size[]; // shows only on islands of these sizes
}

export const BLOCKS: BlockDef[] = [
  { name: 'grass', label: 'Grass', colour: '#8fcf5a', pattern: 'tufts', ground: true },
  { name: 'sand', label: 'Sand', colour: '#f7e6b0', pattern: 'dots', ground: true },
  { name: 'stone', label: 'Stone', colour: '#9c9c92', pattern: 'speckles', wall: true },
  { name: 'path', label: 'Path', colour: '#9c9c92', pattern: 'bricks' },
  { name: 'wood', label: 'Wood', colour: '#d49a5c', pattern: 'planks', wall: true },
  { name: 'roof', label: 'Roof', colour: '#ee7b6a' },
  { name: 'window', label: 'Window', colour: '#d49a5c', wall: true }, // a wooden frame with glass on its sides, lit at night
  { name: 'bridge', label: 'Bridge', colour: '#d49a5c', pattern: 'planks', onWater: true },
  { name: 'wall', label: 'Room wall', colour: '#fff3d6', wall: true },
  { name: 'floor', label: 'Floor', colour: '#e8c48f', pattern: 'planks', ground: true },
  // unlocked by requests
  { name: 'hedge', label: 'Hedge', colour: '#5cbf68', pattern: 'speckles', unlock: 'hedge' },
  { name: 'brick', label: 'Brick', colour: '#f2ae45', pattern: 'bricks', wall: true, unlock: 'brick' },
  { name: 'carpet', label: 'Carpet', colour: '#ed93b1', pattern: 'dots', unlock: 'carpet' }, // laid into a floor, like a path into grass
  { name: 'marble', label: 'Marble', colour: '#fff8e7', pattern: 'speckles', unlock: 'marble', ground: true },
  { name: 'speaker', label: 'Speaker', colour: '#aca7bb', pattern: 'speaker', unlock: 'speaker' }, // only for the look: it plays nothing
];

const GAME = '#7c89b0';
const GOLD = '#ffd24d';

export const ITEMS: ItemDef[] = [
  { name: 'tree', label: 'Tree', colour: '#5cbf68', shape: 'tree', height: 2.2 },
  { name: 'flower', label: 'White flower', colour: '#ffffff', shape: 'flower', walk: true, group: 'flower' },
  { name: 'flower-pink', label: 'Pink flower', colour: '#ed93b1', shape: 'flower', walk: true, group: 'flower', unlock: 'flower-pink' },
  { name: 'flower-yellow', label: 'Yellow flower', colour: '#fac775', shape: 'flower', walk: true, group: 'flower', unlock: 'flower-yellow' },
  { name: 'flower-purple', label: 'Purple flower', colour: '#8f88e6', shape: 'flower', walk: true, group: 'flower', unlock: 'flower-purple' },
  { name: 'sofa', label: 'Sofa', colour: '#ee7b6a', shape: 'sofa', seat: true, height: 0.9 },
  { name: 'armchair', label: 'Armchair', colour: '#5dcaa5', shape: 'sofa', seat: true, unlock: 'armchair', height: 0.9 },
  { name: 'bench', label: 'Bench', colour: '#d49a5c', shape: 'bench', seat: true, height: 0.7 },
  { name: 'table', label: 'Table', colour: '#d49a5c', shape: 'table', unlock: 'table', height: 0.8 },
  { name: 'fence', label: 'Fence', colour: '#e8c48f', shape: 'fence', unlock: 'fence', height: 0.8 },
  { name: 'board', label: 'Notice board', colour: '#d49a5c', shape: 'board', fixed: true, height: 1.6 },
  { name: 'lantern', label: 'Lantern', colour: '#fac775', shape: 'lantern', height: 1.3 }, // lights up at night
  { name: 'ladder', label: 'Ladder', colour: '#d49a5c', shape: 'ladder', walk: true, climb: true, height: 1.6 },
  { name: 'parasol', label: 'Parasol', colour: '#ee7b6a', shape: 'parasol', unlock: 'parasol', height: 1.6 },
  { name: 'campfire', label: 'Campfire', colour: '#f2ae45', shape: 'campfire', unlock: 'campfire', height: 0.6 }, // glows at night; people sit round it
  // one tile, its head towards the island's -y; beds side by side join into a wider one
  { name: 'bed', label: 'Bed', colour: '#8f88e6', shape: 'bed', seat: true, unlock: 'bed', height: 0.7 },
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
  { name: 'golden-ladder', label: 'Golden ladder', colour: GOLD, shape: 'ladder', rare: true, walk: true, climb: true, height: 1.6 },
  { name: 'golden-campfire', label: 'Golden campfire', colour: GOLD, shape: 'campfire', rare: true, height: 0.6 },
  { name: 'door', label: 'Door', colour: '#5a3a1c', shape: 'door', inWall: true, height: 1.6 },
  // wild things the generator puts on the island: anyone can clear them, and a request unlocks them for building
  { name: 'rock', label: 'Rock', colour: '#9c9c92', shape: 'rock', unlock: 'wild', height: 0.5 },
  { name: 'bush', label: 'Bush', colour: '#5cbf68', shape: 'bush', unlock: 'wild', height: 0.7 },
  { name: 'reeds', label: 'Reeds', colour: '#5cbf68', shape: 'reeds', walk: true, unlock: 'wild', height: 0.6 },
  // on each little island, opened once for a rare item
  { name: 'chest', label: 'Chest', colour: '#d49a5c', shape: 'chest', fixed: true, height: 0.6 },
  { name: 'chest-open', label: 'Open chest', colour: '#d49a5c', shape: 'chest', fixed: true, of: 'chest', height: 0.6 },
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
  { id: 'v-trees', text: 'Plant 3 trees', goal: 3, when: { place: 'tree' } },
  { id: 'v-roofs', text: 'Lay 4 roof blocks', goal: 4, when: { place: 'roof' } },
  { id: 'v-windows', text: 'Put in 2 windows', goal: 2, when: { place: 'window' } },
  { id: 'v-ladder', text: 'Put up a ladder', goal: 1, when: { place: 'ladder' } },
  { id: 'v-roof', text: 'Climb onto a roof', goal: 1, when: { event: 'roof' } },
  { id: 'v-campfire', text: 'Light a campfire', goal: 1, when: { place: 'campfire' } },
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
  { id: 'rest', short: 'rest', text: 'a sit-down', when: { event: 'sit' } },
  { id: 'beach', short: 'beach', text: 'a walk on the beach', when: { event: 'sand' } },
  { id: 'wave', short: 'wave', text: 'a wave', when: { event: 'wave' } },
  { id: 'dance', short: 'dance', text: 'a dance', when: { event: 'dance' } },
];

export const SKIN_TONES = ['#fbe0c8', '#e8b88a', '#c68c5c', '#a26a40', '#5e3b24'];

// Requests come in strands. One with `after` shows, and counts, only once that one is done, so each
// strand starts small and grows. Some need friends on the island (minPlayers), some happen in rooms.
export const REQUESTS: RequestDef[] = [
  // the garden
  { id: 'flowers', text: 'Plant 5 flowers', goal: 5, when: { place: 'flower' }, reward: 'Pink and yellow flowers', unlocks: ['flower-pink', 'flower-yellow'] },
  { id: 'paths', text: 'Lay 10 path blocks', goal: 10, when: { place: 'path' }, reward: 'The fence item', unlocks: ['fence'], after: 'flowers' },
  { id: 'trees', text: 'Plant 3 trees on shared land', goal: 3, when: { place: 'tree', shared: true }, reward: 'The pet can be adopted', unlocks: ['pet'], after: 'paths' },
  { id: 'garden', text: 'Plant 20 flowers', goal: 20, when: { place: 'flower' }, reward: 'Purple flowers and the hedge block', unlocks: ['flower-purple', 'hedge'], after: 'trees' },
  { id: 'lanterns', text: 'Put up 5 lanterns on shared land', goal: 5, when: { place: 'lantern', shared: true }, reward: 'A golden lantern for everyone here', unlocks: [], rare: 'golden-lantern', after: 'garden' },
  // the water
  // ponytail: counts bridge blocks placed, not 3 in one line; check connectivity if players game it
  { id: 'bridge', text: 'Build a bridge of 3 blocks', goal: 3, when: { place: 'bridge' }, reward: 'The table item', unlocks: ['table'] },
  { id: 'pond', text: 'Dig a pond of 8 water tiles', goal: 8, when: { place: 'water' }, reward: 'The brick block', unlocks: ['brick'], after: 'bridge' },
  // a home, and the room behind its door
  { id: 'tidy', text: 'Tidy a marked tile where a home could go', goal: 1, when: { event: 'tidy' }, reward: 'The campfire item', unlocks: ['campfire'] },
  { id: 'home', text: 'Make a home on flat, empty grass', goal: 1, when: { event: 'home' }, reward: 'The carpet block and the bed', unlocks: ['carpet', 'bed'], after: 'tidy' },
  { id: 'door', text: 'Put a door in a wall', goal: 1, when: { place: 'door' }, reward: 'The armchair', unlocks: ['armchair'], after: 'home' },
  { id: 'cosy', text: 'Put 2 armchairs in a room', goal: 2, when: { place: 'armchair', room: true }, reward: 'A golden sofa for everyone here', unlocks: [], rare: 'golden-sofa', after: 'door' },
  { id: 'fire', text: 'Sit by a campfire', goal: 1, when: { event: 'campfire' }, reward: 'The speaker block', unlocks: ['speaker'], after: 'tidy' },
  { id: 'lights', text: 'Put up 3 lanterns in rooms', goal: 3, when: { place: 'lantern', room: true }, reward: 'A golden tree for everyone here', unlocks: [], rare: 'golden-tree', after: 'cosy' },
  // together
  { id: 'sofa', text: 'Two players sit on a sofa together', goal: 1, when: { event: 'sofa-together' }, reward: "A star next to the island's name", unlocks: ['star'], minPlayers: 2 },
  { id: 'dance', text: 'Two players dance at the same time', goal: 1, when: { event: 'dance-together' }, reward: 'The marble block', unlocks: ['marble'], minPlayers: 2, after: 'sofa' },
  { id: 'fire-together', text: 'Two players sit round a campfire', goal: 1, when: { event: 'campfire-together' }, reward: 'A golden campfire for everyone here', unlocks: [], rare: 'golden-campfire', minPlayers: 2, after: 'fire' },
  { id: 'visit', text: 'Visit a room with a friend', goal: 1, when: { event: 'visit' }, reward: 'A golden bench for everyone here', unlocks: [], rare: 'golden-bench', minPlayers: 2, after: 'home' },
  // up on the roofs
  { id: 'roof', text: 'Climb onto a roof', goal: 1, when: { event: 'roof' }, reward: 'The parasol item', unlocks: ['parasol'] },
  { id: 'tumble', text: 'Take 3 tumbles off a roof', goal: 3, when: { event: 'fall' }, reward: 'A golden ladder for everyone here', unlocks: [], rare: 'golden-ladder', after: 'roof' },
  // out at sea, on the islands big enough to have little islands
  { id: 'islet', text: 'Build a bridge to a little island and open its chest', goal: 1, when: { event: 'chest' }, reward: 'Rocks, bushes and reeds to build with', unlocks: ['wild'], sizes: ['large', 'huge'] },
];

/** A request shows, and counts, on islands of its sizes, once the one it comes after is done. */
export function requestOpen(r: RequestDef, progress: Record<string, number>, size: Size): boolean {
  if (r.sizes && !r.sizes.includes(size)) return false;
  const a = r.after ? REQUESTS.find((q) => q.id === r.after) : undefined;
  return !a || (progress[a.id] ?? 0) >= a.goal;
}

export const LIMITS = { name: 16, motto: 40, chat: 120, islandName: 24, stack: 16, hearing: 8, plotSize: 6, room: 8 };

/** Each size has room for its number of homes, and takes that many players: one home each. */
export const SIZES = {
  small: { label: 'Small', grid: 32, players: '2–3', homes: 4 },
  medium: { label: 'Medium', grid: 48, players: '3–5', homes: 6 },
  large: { label: 'Large', grid: 64, players: '5–6', homes: 6 },
  huge: { label: 'Huge', grid: 96, players: '6–10', homes: 10 },
} as const;
export type Size = keyof typeof SIZES;
export const MAX_HOMES = Math.max(...Object.values(SIZES).map((s) => s.homes));

export const block = (name: string) => BLOCKS.find((b) => b.name === name);
export const item = (name: string) => ITEMS.find((i) => i.name === name);

/** Things a player can pick in the toolbar, given what the island has unlocked. */
/** Neither a block nor an item: built on a tile with one block, it turns the tile into water. A block built on water fills it. */
export const WATER = 'water';
/** A gap in a column, under an overhang. Not a block: it is never placed, and never starts or ends a column. */
export const AIR = 'air';

export const label = (thing: string) => (thing === WATER ? 'Water' : block(thing)?.label ?? item(thing)?.label ?? thing);

export function placeables(unlocked: readonly string[]): string[] {
  return [
    ...BLOCKS.filter((b) => !b.unlock || unlocked.includes(b.unlock)).map((b) => b.name),
    WATER,
    ...ITEMS.filter((i) => !i.fixed && !i.of && !i.rare && (!i.unlock || unlocked.includes(i.unlock))).map((i) => i.name),
  ];
}

export function requestMatches(r: Pick<RequestDef, 'when'>, ev: { place?: string; shared?: boolean; room?: boolean; event?: string }): boolean {
  if (r.when.event) return r.when.event === ev.event;
  if (!ev.place || !r.when.place) return false;
  const name = ev.place;
  const hit = name === r.when.place || item(name)?.group === r.when.place;
  return hit && (!r.when.shared || !!ev.shared) && (!r.when.room || !!ev.room);
}
