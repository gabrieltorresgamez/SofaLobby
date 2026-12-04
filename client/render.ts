// Drawing. Terrain is kept as a ready-made picture (a cache a little larger than the screen) and
// redrawn only when a tile changes, the view moves past its margin, or a slow animation steps.
// Moving things (characters, pets, bubbles, effects) are drawn on top every frame, in depth order,
// with the columns in front of them drawn again so blocks still hide what stands behind them.

import { AIR, block, COLOURS, item, LIMITS, PET_COLOURS, SKIN_TONES, WATER as WATER_THING, WISHES } from '../shared/content.ts';
import {
  at, findPath, floors, ground, grown, height, isWater, laid, plotAt, roomAbove, run, shallow, stepKind, walkable, wallLine, type Island, type Pet, type Plot, type Tile,
} from '../shared/island.ts';
import { AUTUMN, BLOSSOM, INK, NIGHT_SIDES, PANEL, shade, sideTint, sunOf, tint, tintOf, type Part, type Season, type Sun, type Tint } from '../shared/palette.ts';
import type { PlayerView } from '../shared/protocol.ts';

export type XY = [number, number];
const WATER = '#4a9fd8';
const PLOT_GROUND = '#b9e58c';
const LEAVES = '#5cbf68';
const Z_WATER = -0.3; // the foot of the land
const Z_SURFACE = 0.7; // the water's surface, just under the grass, so a pond looks filled and not like a pit
const SEAT_Z = 0.3;
// the slow motions of the terrain (waves, trees, grass) all step on this one tick, so the ready-made terrain picture
// is drawn again once a step, not once for each of them
const TICK = 800;

/** A bridge over water: a plank deck on posts, a little above the land, lower where it meets the shore, so it arches. */
const isBridge = (t: Tile | undefined) => t?.b[0] === 'bridge';
function bridgeTop(is: Island, x: number, y: number) {
  const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
    const n = at(is, x + dx, y + dy);
    return !!n && !isWater(n) && !isBridge(n);
  });
  return shore ? 1.12 : 1.3;
}
const STEP_MS = 120;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// ponytail: quintic ease-out stands in for cubic-bezier(0.23, 1, 0.32, 1); solve the bezier if the curve must match exactly
/** Where a tile of the turned view lies on the island itself. */
const onIsland = (w: number, rot: number, [x, y]: XY): XY => {
  for (let i = 0; i < (4 - rot) % 4; i++) [x, y] = [w - 1 - y, x];
  return [x, y];
};
/** Where blossom can sit on a tree: round the step of the lower crown, outside the top one, and on the top. */
const RING = [[-0.27, -0.27], [0, -0.27], [0.27, -0.27], [0.27, 0], [0.27, 0.27], [0, 0.27], [-0.27, 0.27], [-0.27, 0]];
const CROWN = [[-0.1, -0.08], [0.09, 0.02], [-0.03, 0.11]];
const easeOut = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 5;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const hash = (x: number, y: number) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % 997;
/** A well spread number in [0, 1) for each whole number, for where raindrops and snowflakes start. */
const mix = (k: number) => {
  let t = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
};

interface Tween { from: number; to: number; t0: number; dur: number }
const tween = (tw: Tween, now: number) => tw.from + (tw.to - tw.from) * easeOut((now - tw.t0) / tw.dur);
function retarget(tw: Tween, to: number, now: number, dur: number) {
  if (tw.to === to) return;
  Object.assign(tw, { from: tween(tw, now), to, t0: now, dur });
}

export interface Bubble { text: string; mode: string; t0: number; until: number; off: Tween; lines?: string[] }

/**
 * A step of a walk: the tile and the level stood at after it. how: up or down a ladder; a fall (a jump down, or the floor
 * gone from under them); a teleporter's jump, which is not walked. ms: how long it takes; air: how much of that is in the
 * air, before landing and getting up again.
 */
export type Step = [number, number, number] & { how?: 'ladder' | 'fall' | 'jump'; ms?: number; air?: number; heard?: boolean };

export interface RP {
  v: PlayerView;
  fx: number; fy: number; fz: number; hop: number;
  path: Step[];
  from: [number, number, number]; // where the step under way started: the tile, and the feet's height there
  lvl: number; // the level stood at there
  climbing: boolean; // on a ladder, going up or down
  fallK: number; // how far through a fall's time in the air, 0 to 1; -1 when not falling
  land: { t0: number; h: number } | null; // the last landing from a fall: when, and from how many levels
  hatLift: number; // how far a hat flies off its head in a fall
  stepT0: number;
  facing: 1 | -1;
  bubbles: Bubble[];
  typing: boolean;
  act: { kind: 'wave' | 'dance'; t0: number } | null;
  joinT0: number;
  leaveT0: number | null;
  label: Tween;
  lift: Tween; // bubble stacks move up to stay clear of other players' bubbles
  pet: { x: number; y: number; tx: number; ty: number; hopT0: number; swims: boolean; sit?: boolean } | null;
  hidden: Tween;
  seat: Tween; // 0 standing, 1 sitting: a short settle down onto a seat and back up
  splashT0: number; // when the character last stepped into the water
}

// flat: only a top face moves (a path laid into the ground, or ground painted over `was`)
export interface Anim { kind: 'place' | 'remove'; x: number; y: number; z: number; thing: string; t0: number; flat?: boolean; was?: string }

/** What a screen point hits: a view tile, the level k of the block hit (-1: the water's surface), and which face. */
export interface Hit { x: number; y: number; k: number; face: 'top' | 'left' | 'right' | 'item' }

export interface Scene {
  island: Island; // the grid on view: the island, or the room the player is in
  inside?: boolean; // a room: back walls and a dark backdrop instead of water
  enterT0?: number; // when the view last changed between island and room, for a short fade
  players: RP[];
  me?: RP;
  now: number;
  reduced: boolean;
  ring?: { x: number; y: number; bad: boolean; z?: number; air?: boolean } | null; // z: its height; air: a box in the air
  crossed?: { x: number; y: number; z?: number; until: number } | null;
  anims: Anim[];
  claim?: { plot: number; t0: number } | null;
  site?: { x: number; y: number } | null; // where I could make a home
  foot?: XY; // the way a bed runs from its head to its foot in this view: the island's +y, turned as the view is
  siteIn?: number; // 0 to 1: it fades in over 150 ms when it appears
  todo?: { at: { x: number; y: number }; work: XY[] } | null; // a patch that nearly could be a home, and its tiles left to do
  gift?: { t0: number } | null; // a rare item came to me
  freed?: { x: number; y: number; t0: number } | null; // a plot that was just given up or freed
  burst?: { t0: number } | null;
  hearts?: { id: string; t0: number } | null;
  joinT0: number;
  pets: Map<string, Pet>; // owners' fingerprints, and their pets
  part?: Part; // the part of the day: terrain and buildings tinted for it; from dusk, windows, lanterns and fires lit
  season?: Season; // trees blossom in spring and turn in autumn
  day?: number; // today, in whole days since 1970 (UTC): how far planted trees have grown
  weather?: string | null; // clouds, fog and storms dim the land; rain and snow fall over it
  rainbow?: boolean; // rain has just cleared: a rainbow, in the golden hour
  names?: boolean; // false: no names and no speech bubbles, for a photo
  rot?: number; // quarter turns of the view: the grid comes already turned, but arrows point the island's way
}

/** What keeps its day colours at every time of day, so it stands out: flowers, lanterns, fires, game parts and rare items. */
/** Lying snow: a thin white cushion on what is open to the sky. Tinted at night like the land under it. */
const SNOW = '#f4f6fb';
/** Things too small, too warm or too lit for snow to settle on. */
const NO_SNOW = new Set(['flower', 'lantern', 'campfire', 'reeds', 'ladder', 'pad', 'arrow', 'switch', 'door']);
const DAY_SHAPES = new Set(['flower', 'lantern', 'gate', 'switch', 'pad', 'arrow', 'campfire']);

/** Shadow casters for things not shaped like one box: [half the width, from, to] above the ground they stand on. */
const SHAPE_SHADOWS: Record<string, [number, number, number][]> = {
  tree: [[0.09, 0, 0.6], [0.36, 0.6, 1.45], [0.21, 1.45, 1.85]], // a trunk under the leaves, so the shadow shows the gap
  parasol: [[0.03, 0, 1.2], [0.5, 1.2, 1.44]],
  lantern: [[0.08, 0, 1.3]],
};
/**
 * What on a tile casts a shadow, as upright boxes [half the width, from level, to level]: each run of blocks and its thing,
 * a young tree as tall as it has grown by `day`.
 */
function casters(t: Tile, day: number): [number, number, number][] {
  if (isWater(t) || isBridge(t)) return [];
  const out: [number, number, number][] = [];
  const inlay = laid(t) ? run(t) - 1 : -1; // a laid path is only the ground's top face
  for (let k = 0, lo = -1; k <= t.b.length; k++) {
    const solid = k < t.b.length && t.b[k] !== AIR && k !== inlay;
    if (solid && lo < 0) lo = k;
    else if (!solid && lo >= 0) { out.push([0.5, lo, k]); lo = -1; }
  }
  const def = t.i ? item(t.i) : undefined;
  // what is walked over or through casts none, and neither does a fire
  if (def && !def.walk && !def.inWall && def.shape !== 'campfire') {
    const g = grown(t, day);
    for (const [w, a, b] of SHAPE_SHADOWS[def.shape] ?? [[0.35, 0, def.height ?? 0]]) if (b * g > 0.4) out.push([w * g, height(t) + a * g, height(t) + b * g]);
  }
  return out;
}
/** The outline round some points, all turning the same way, so shadows filled together darken where they overlap only once. */
function hull(p: XY[]): XY[] {
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const side = (pts: XY[]) => {
    const h: XY[] = [];
    for (const q of pts) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...side(p), ...side([...p].reverse())];
}
/** A convex outline cut to the square from (x0, y0) to (x1, y1) on the grid: cheaper to fill than a clip is to set. */
function cut(p: XY[], x0: number, y0: number, x1: number, y1: number): XY[] {
  for (const [k, lim, side] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const) {
    const q: XY[] = [];
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length], ina = (a[k] - lim) * side >= 0;
      if (ina) q.push(a);
      if (ina !== (b[k] - lim) * side >= 0) {
        const t = (lim - a[k]) / (b[k] - a[k]);
        q.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    });
    p = q;
  }
  return p;
}
/** The shadow of an upright box of half-width w on (cx, cy): its square, carried away from the sun (v) from a to b tiles. */
const sweep = (cx: number, cy: number, w: number, a: number, b: number, [vx, vy]: XY) =>
  hull([a, b].flatMap((k) => [[-w, -w], [w, -w], [w, w], [-w, w]].map(([dx, dy]): XY => [cx + dx - vx * k, cy + dy - vy * k])));

const zAt = (is: Island, x: number, y: number) => {
  const t = at(is, x, y);
  if (!t) return 0;
  if (isBridge(t)) return bridgeTop(is, x, y);
  return isWater(t) ? Z_SURFACE : height(t) + seatZ(t.i);
};
/** How high a seat is: a sofa's cushion, or a bench's planks a little higher. */
const seatZ = (i?: string) => (!i || !item(i)?.seat ? 0 : item(i)!.shape === 'bench' ? 0.4 : item(i)!.shape === 'bed' ? 0.38 : SEAT_Z);
const SINK = 0.55; // a swimmer's feet are this far under the surface: head and shoulders show
const swimming = (is: Island, x: number, y: number) => { const t = at(is, x, y); return !!t && isWater(t) && !isBridge(t); };
/** Where a character's feet are on a tile: on the ground, on a seat, or under the water's surface. */
// z: the level stood at, which is up on a roof when it is not the tile's ground
const feetZ = (is: Island, x: number, y: number, z?: number) => {
  const t = at(is, x, y);
  if (t && z !== undefined && !isWater(t) && z !== height(t)) return z;
  return swimming(is, x, y) ? Z_SURFACE - SINK : zAt(is, x, y);
};
const SIT_DROP = 0.4; // how much lower the head is when sitting
/** A plot's ground level, which a home can have up on a hill: the lowest along its edge, where walls are least likely. */
function plotZ(is: Island, p: { x: number; y: number }) {
  let z = Infinity;
  for (let k = 0; k < LIMITS.plotSize; k++) {
    for (const [x, y] of [[p.x + k, p.y], [p.x + k, p.y + LIMITS.plotSize - 1], [p.x, p.y + k], [p.x + LIMITS.plotSize - 1, p.y + k]]) {
      const t = at(is, x, y);
      if (t && !isWater(t)) z = Math.min(z, height(t));
    }
  }
  return z === Infinity ? 1 : z;
}

export function newRP(v: PlayerView, is: Island, now: number, joining: boolean): RP {
  const z = feetZ(is, v.x, v.y, v.z);
  const s = v.sit ? 1 : 0;
  return {
    v, fx: v.x, fy: v.y, fz: z, hop: 0, path: [], from: [v.x, v.y, z], lvl: v.z, climbing: false, fallK: -1, land: null, hatLift: 0, stepT0: now, facing: -1, bubbles: [], typing: false,
    act: null, joinT0: joining ? now : -1e9, leaveT0: null, label: { from: 0, to: 0, t0: 0, dur: 1 }, lift: { from: 0, to: 0, t0: 0, dur: 1 },
    pet: null, hidden: { from: 0, to: 0, t0: 0, dur: 1 }, seat: { from: s, to: s, t0: 0, dur: 1 }, splashT0: -1e9,
  };
}

const FALL_UP = 2; // a fall starts with a little hop up and off the edge, at this speed in levels per fall
const GET_UP_MS = 450; // after a fall: a squash on landing, and a moment to get up before walking on
const CLIMB_MS = 150; // a level up or down a ladder

/** Queue the walk to (x, y) at level z; each browser works the path out itself, so only the destination travels. */
// how: a teleporter's jump, or a fall the server says happened: one step, not walked
export function walkTo(rp: RP, is: Island, x: number, y: number, z: number, sit: boolean, now: number, how?: 'jump' | 'fall') {
  const last = rp.path.length ? rp.path[rp.path.length - 1] : [rp.from[0], rp.from[1], rp.lvl];
  if (!rp.path.length) rp.stepT0 = now;
  const path: Step[] = how ? [Object.assign([x, y, z] as Step, { how })] : findPath(is, last, [x, y, z], { seat: sit }) ?? [[x, y, z]];
  let [px, py, pz] = last;
  for (const s of path) {
    const a = at(is, px, py), b = at(is, s[0], s[1]);
    const kind = s.how ?? (a && b ? stepKind(a, pz, b, s[2]) : null);
    if (kind === 'ladder' || kind === 'fall') s.how = kind;
    const h = feetZ(is, px, py, pz) - feetZ(is, s[0], s[1], s[2]);
    // a fall takes longer the higher it is, as it would: about as the square root of the height
    if (s.how === 'fall') [s.air, s.ms] = [160 + 130 * Math.sqrt(Math.max(1, h)), 160 + 130 * Math.sqrt(Math.max(1, h)) + GET_UP_MS];
    else s.ms = s.how === 'ladder' ? STEP_MS + CLIMB_MS * Math.abs(s[2] - pz) : STEP_MS;
    [px, py, pz] = s;
  }
  rp.path.push(...path);
  if (rp.act?.kind === 'dance') rp.act = null;
}

/**
 * Moves a character along its path: a plain two-frame hop per tile, 120 ms per tile, no easing; up or down a ladder a
 * level at a time, on the ladder's tile; and a fall with a little hop off the edge, faster and faster down, then a squash
 * on landing. Returns true when a fall has just begun, for its sound.
 */
export function advance(rp: RP, is: Island, now: number, reduced: boolean): boolean {
  while (rp.path.length && now - rp.stepT0 >= rp.path[0].ms!) {
    const step = rp.path.shift()!;
    const [x, y, z] = step;
    const prev = rp.from, prevLvl = rp.lvl;
    rp.from = [x, y, feetZ(is, x, y, z)];
    rp.lvl = z;
    if (swimming(is, x, y) && !swimming(is, prev[0], prev[1])) rp.splashT0 = rp.stepT0 + (step.air ?? 0);
    rp.stepT0 += step.ms!;
    // a pet follows a tile behind, on the ground; one that does not swim waits on the shore, and none climb
    const pt = at(is, prev[0], prev[1]);
    if (rp.pet && pt && prevLvl === ground(pt) && (rp.pet.swims || !swimming(is, prev[0], prev[1]))) Object.assign(rp.pet, { tx: prev[0], ty: prev[1] });
    if (rp.pet && step.how === 'jump') {
      const [bx, by] = besideTile(is, x, y);
      Object.assign(rp.pet, { x: bx, y: by, tx: bx, ty: by }); // the pet goes along
    }
  }
  rp.climbing = false;
  rp.fallK = -1;
  let fell = false;
  if (!rp.path.length) {
    rp.stepT0 = now;
    [rp.fx, rp.fy, rp.fz] = rp.from;
    rp.hop = 0;
  } else {
    const step = rp.path[0];
    const [nx, ny, nl] = step;
    const nz = feetZ(is, nx, ny, nl);
    const t = now - rp.stepT0;
    const [x0, y0, z0] = rp.from;
    const lerp = (k: number) => {
      rp.fx = x0 + (nx - x0) * k;
      rp.fy = y0 + (ny - y0) * k;
    };
    rp.hop = 0;
    if (nx !== x0 || ny !== y0) rp.facing = nx > x0 || ny < y0 ? 1 : -1;
    if (step.how === 'fall') {
      if (!step.heard) {
        fell = step.heard = true;
        // when it lands, for the squash, the dust and the stars; with reduced motion it is there at once, and the stars stand still
        rp.land = { t0: rp.stepT0 + (reduced ? 0 : step.air!), h: z0 - nz };
      }
      // in the air: off the edge in the first part, and down along a parabola; reduced motion: there at once
      const k = reduced ? 1 : clamp01(t / step.air!);
      const h = z0 - nz;
      lerp(reduced ? 1 : easeOut(Math.min(1, k / 0.4)));
      rp.fz = z0 + FALL_UP * k - (FALL_UP + h) * k * k;
      if (k < 1) rp.fallK = k;
      rp.hatLift = reduced ? 0 : Math.max(rp.hatLift, 0.5 * k);
    } else if (step.how === 'ladder') {
      // the climbing is done on the ladder's tile: up it and then across onto the floor, or across and then down it
      const k = reduced ? 1 : clamp01(t / step.ms!);
      const up = nz > z0, v = Math.abs(nl - rp.lvl) / (Math.abs(nl - rp.lvl) + 1); // the part of the time spent climbing
      if (up ? k < v : k >= 1 - v) {
        rp.climbing = !reduced;
        lerp(up ? 0 : 1);
        rp.fz = up ? z0 + (nz - z0) * (k / v) : z0 + (nz - z0) * ((k - (1 - v)) / v);
      } else {
        lerp(up ? (k - v) / (1 - v) : k / (1 - v));
        rp.fz = up ? nz : z0;
      }
    } else {
      const k = reduced || step.how === 'jump' ? 0 : t / STEP_MS;
      lerp(k);
      rp.fz = z0 + (nz - z0) * k;
      rp.hop = !reduced && k < 0.5 ? 1 : 0;
    }
  }
  // a hat that flew off in a fall comes back down onto its head a moment after landing
  if (rp.fallK < 0 && rp.hatLift > 0) rp.hatLift = rp.land && now - rp.land.t0 < 120 ? rp.hatLift : Math.max(0, rp.hatLift - 0.04);
  if (rp.pet) {
    const p = rp.pet;
    if (Math.abs(p.tx - p.x) + Math.abs(p.ty - p.y) > 2) {
      // its owner came out of the water, or down from a roof, further along: it hops over to them rather than wade across
      Object.assign(p, { x: p.tx, y: p.ty, hopT0: now });
      return fell;
    }
    const step = Math.min(1, 16 / STEP_MS);
    p.x += Math.sign(p.tx - p.x) * Math.min(Math.abs(p.tx - p.x), step);
    p.y += Math.sign(p.ty - p.y) * Math.min(Math.abs(p.ty - p.y), step);
  }
  return fell;
}

/** Puts a character straight on its tile with no walk: after changing rooms, or while out of sight. */
export function snapRP(rp: RP, g: Island) {
  const { x, y, z } = rp.v;
  rp.path = [];
  rp.from = [x, y, feetZ(g, x, y, z)];
  rp.lvl = z;
  [rp.fx, rp.fy, rp.fz] = rp.from;
  rp.hop = 0;
  if (rp.pet) {
    const [tx, ty] = besideTile(g, x, y);
    Object.assign(rp.pet, { x: tx, y: ty, tx, ty });
  }
}

/** A tile next to (x, y) where a pet can stand. */
export function besideTile(is: Island, x: number, y: number): XY {
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) if (walkable(at(is, x + dx, y + dy))) return [x + dx, y + dy];
  return [x, y];
}

/** A terrain picture being drawn behind the one on show: where it is centred, and the step and time it is drawn for. */
type Job = { it: Generator<void>; cam: { x: number; y: number; tw: number }; key: string; now: number };

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cache = document.createElement('canvas');
  cctx: CanvasRenderingContext2D;
  // the next terrain picture, drawn behind the one on show a few milliseconds a frame, then swapped in (see draw)
  back = document.createElement('canvas');
  bctx: CanvasRenderingContext2D;
  job: Job | null = null;
  cacheNow = 0; // the time the picture on show was drawn for: a strip added to it is drawn for the same time
  strip = document.createElement('canvas'); // a strip uncovered by a move is drawn here on its own, then put on the picture
  sctx: CanvasRenderingContext2D;
  tw = 56;
  dpr = 1;
  W = 0;
  H = 0;
  M = 160; // cache margin in css px
  cam = { x: 0, y: 0 };
  cacheCam = { x: NaN, y: NaN, tw: 0 };
  dirty = true;
  stepKey = '';
  motions: string[] = []; // which motions ran, so tests can see reduced motion at work
  terrainDraws = 0;
  night = false; // dusk or night: windows, lanterns and fires are lit
  tintNow: Tint | null = null; // the time of day's tint (with the weather's touch), or none by plain day
  light = ''; // the part of the day and the weather the picture was drawn for
  snow = false; // it is snowing where the island is: snow lies on it
  season: Season = 'summer'; // the trees' season, by the player's own clock
  day = Infinity; // today, for planted trees: by default every tree is grown
  bowIn: Tween = { from: 0, to: 0, t0: 0, dur: 1 }; // the rainbow, fading in and out
  bowSide = 0; // the side of the screen it stands on, kept while it fades out after the sun has set
  flySpots: XY[] | null = null; // where fireflies hang, on the grid on view: found again with each whole terrain picture
  sun: Sun | null = null; // sunlight: sides lit warm and turned away cool, and shadows on the ground
  sunV: XY = [0, 0]; // the way to the sun on the grid, turned as the view is
  // what casts shadows on each tile, how high each tile's tallest caster reaches, and each top face's shadows once worked
  // out: kept but near what changes, so the picture's steps for the waves and trees cost nothing more
  shadows: { casts: [number, number, number][][]; tops: Float32Array; maxTop: number; memo: Map<number, XY[][]>; light: string } | null = null;
  recheck = true; // something changed: the shadows are kept only where it could not have touched them
  foot: XY = [0, 1]; // the way beds run in this view, from the scene
  // what the current draw call projects with
  ox = 0;
  oy = 0;
  camX = 0;
  camY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.cctx = this.cache.getContext('2d')!;
    this.bctx = this.back.getContext('2d')!;
    this.sctx = this.strip.getContext('2d')!;
  }

  get th() { return this.tw / 2; }
  get bh() { return this.tw * 0.3; }
  get outlines() { return this.tw >= 12; }
  get lw() { return Math.max(1.5, this.tw / 36); }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2); // sharpness capped at twice the base resolution
    this.W = this.canvas.clientWidth;
    this.H = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    for (const c of [this.cache, this.back]) {
      c.width = Math.round((this.W + 2 * this.M) * this.dpr);
      c.height = Math.round((this.H + 2 * this.M) * this.dpr);
    }
    this.job = null;
    this.dirty = true;
  }

  P = (x: number, y: number, z: number): XY => [
    this.ox + ((x - y) - (this.camX - this.camY)) * this.tw / 2,
    this.oy + ((x + y) - (this.camX + this.camY)) * this.tw / 4 - z * this.bh,
  ];

  useScreen() {
    this.ox = this.W / 2;
    this.oy = this.H / 2;
    this.camX = this.cam.x;
    this.camY = this.cam.y;
  }

  /** Centre of a tile's top face, in css px of the canvas. */
  tileScreen(is: Island, x: number, y: number): XY {
    this.useScreen();
    return this.P(x, y, zAt(is, x, y));
  }

  /** The frontmost block or thing under a screen point, and the face of it that was hit. */
  pick(is: Island, sx: number, sy: number): Hit | null {
    this.useScreen();
    for (let s = 2 * is.w - 2; s >= 0; s--) {
      for (let x = Math.min(s, is.w - 1); x >= Math.max(0, s - is.w + 1); x--) {
        const y = s - x;
        const [cx, cy] = this.P(x, y, 0);
        const dx = Math.abs(sx - cx) / (this.tw / 2);
        if (dx > 1) continue;
        // a box's outline: diamond at the top, straight sides, diamond at the bottom
        const half = (1 - dx) * this.th / 2;
        const inside = (z0: number, z1: number) => sy >= cy - z1 * this.bh - half && sy <= cy - z0 * this.bh + half;
        const face = (z1: number): Hit['face'] => (sy <= cy - z1 * this.bh + half ? 'top' : sx < cx ? 'left' : 'right');
        const t = is.tiles[y * is.w + x];
        if (isWater(t)) {
          if (inside(Z_SURFACE, Z_SURFACE)) return { x, y, k: -1, face: 'top' };
          continue;
        }
        if (isBridge(t)) {
          const top = bridgeTop(is, x, y);
          if (inside(Z_WATER, top)) return { x, y, k: 0, face: face(top) };
          continue;
        }
        // front first: the blocks over the ground, the thing standing on the ground, then the ground part
        const n = run(t), floor = height(t);
        for (let k = t.b.length - 1; k >= n; k--) if (t.b[k] !== AIR && inside(k, k + 1)) return { x, y, k, face: face(k + 1) };
        if (t.i && inside(floor, floor + (item(t.i)?.height ?? 0.3))) return { x, y, k: floor - 1, face: 'item' };
        for (let k = floor - 1; k >= 0; k--) {
          if (!inside(k || Z_WATER, k + 1)) continue;
          const f = face(k + 1);
          return { x, y, k: f === 'top' && floor < n ? n - 1 : k, face: f }; // the top of a laid path is the path's
        }
      }
    }
    return null;
  }

  /** The character under a screen point, front first. */
  pickPlayer(players: RP[], sx: number, sy: number): RP | null {
    this.useScreen();
    const sorted = [...players].sort((a, b) => (b.fx + b.fy) - (a.fx + a.fy));
    for (const p of sorted) {
      // the body, and the name label above it, which is the bigger target on a phone
      const [x, y] = this.P(p.fx, p.fy, p.fz);
      const top = y - 1.9 * this.bh - 36;
      if (Math.abs(sx - x) <= Math.max(this.tw * 0.28, 24) && sy >= top && sy <= y + this.th * 0.2) return p;
    }
    return null;
  }

  draw(sc: Scene) {
    const { ctx, dpr } = this;
    this.foot = sc.foot ?? [0, 1];
    const part = sc.inside ? 'day' : sc.part ?? 'day', weather = sc.inside ? null : sc.weather ?? null;
    const sun = sc.inside ? null : sunOf(part, weather), [fx, fy] = this.foot;
    const sunV: XY = sun ? [sun.to[0] * fy + sun.to[1] * fx, sun.to[1] * fy - sun.to[0] * fx] : [0, 0]; // the island's +x is (fy, -fx) here
    const snow = weather === 'snow', season = sc.season ?? 'summer', day = sc.day ?? Infinity, light = `${part} ${weather} ${sunV} ${season} ${day}`;
    if (light !== this.light || snow !== this.snow) {
      this.light = light;
      this.season = season;
      this.day = day; // a new day: planted trees grow
      this.sun = sun;
      this.sunV = sunV;
      this.night = part === 'dusk' || part === 'night';
      const t = tintOf(part, weather);
      this.tintNow = t.every((v, i) => v === [1, 1, 1, 0][i]) ? null : t;
      this.snow = snow;
      this.dirty = true; // colours and snow switch at once: they never animate
    }
    if (this.dirty) this.recheck = true; // the island changed, or the view turned or moved
    const anyRipple = sc.now - sc.joinT0 < 500;
    const key = sc.reduced || this.tw < 24 ? '' : String(Math.floor(sc.now / TICK));
    const dxs = (this.cam.x - this.cam.y - (this.cacheCam.x - this.cacheCam.y)) * this.tw / 2;
    const dys = (this.cam.x + this.cam.y - (this.cacheCam.x + this.cacheCam.y)) * this.tw / 4;
    const far = (k: number) => Math.abs(dxs) > this.M * k || Math.abs(dys) > this.M * k;
    const sync = this.dirty || anyRipple || this.cacheCam.tw !== this.tw || Number.isNaN(dxs);
    const moved = !sync && far(0.95) ? this.moved(sc) : null;
    if (sync || (far(0.95) && !moved)) {
      // a tile changed or the zoom changed, or the view jumped right off the picture: drawn again at once
      this.stepKey = key;
      this.drawTerrain(sc);
    } else if (moved) {
      // the view is about to run off the picture: moved over at once, which draws only the strip it uncovers
      while (!moved.it.next().done) continue;
      this.show(moved);
    } else {
      // the waves and trees step: the next picture is drawn behind this one, 4 ms a frame, so that drawing it all at once
      // (50 ms on a medium island, more on a huge one) never holds up a frame. A pan only moves the picture over and
      // draws the strip it uncovers, the same way
      if (!this.job) this.job = key !== this.stepKey ? { it: this.paint(sc, this.bctx, this.cam), cam: { ...this.cam, tw: this.tw }, key, now: sc.now } : far(0.4) ? this.moved(sc) : null;
      if (this.job) this.pump(4);
    }
    const ox = (this.cam.x - this.cam.y - (this.cacheCam.x - this.cacheCam.y)) * this.tw / 2;
    const oy = (this.cam.x + this.cam.y - (this.cacheCam.x + this.cacheCam.y)) * this.tw / 4;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.fillStyle = sc.inside ? INK : this.tint(WATER);
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    // going through a door fades the new place in over 200 ms, with or without reduced motion
    const fade = Math.min(sc.reduced && anyRipple ? clamp01((sc.now - sc.joinT0) / 200) : 1, clamp01((sc.now - (sc.enterT0 ?? -1e9)) / 200));
    ctx.globalAlpha = fade;
    ctx.drawImage(this.cache, Math.round((-this.M - ox) * dpr), Math.round((-this.M - oy) * dpr));
    ctx.globalAlpha = 1;
    // grey weather dims the land, but not the characters drawn after it
    const dim = sc.inside ? null : { clouds: 'rgba(42, 42, 51, 0.10)', storm: 'rgba(42, 42, 51, 0.22)', fog: 'rgba(255, 248, 231, 0.30)' }[sc.weather ?? ''];
    if (dim) {
      ctx.fillStyle = dim;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.useScreen();
    this.drawMoving(sc);
  }

  /** The terrain picture, at once: after a change, a zoom, or when the view runs off the old one. */
  drawTerrain(sc: Scene) {
    this.job = null;
    this.cacheCam = { x: this.cam.x, y: this.cam.y, tw: this.tw };
    this.cacheNow = sc.now;
    this.dirty = false;
    this.flySpots = null; // a tile changed, or the view turned
    const it = this.paint(sc, this.cctx, this.cam);
    while (!it.next().done) continue;
  }

  /** Carries on drawing the next terrain picture for up to `ms`, and puts it on show when it is done. */
  pump(ms: number) {
    const job = this.job!;
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      if (!job.it.next().done) continue;
      this.show(job);
      return;
    }
  }

  /** Puts a finished picture on show, behind which the next one is drawn. */
  show(job: Job) {
    [this.cache, this.back, this.cctx, this.bctx] = [this.back, this.cache, this.bctx, this.cctx];
    this.cacheCam = job.cam;
    this.stepKey = job.key;
    this.cacheNow = job.now;
    this.job = null;
  }

  /**
   * The next picture, made by moving the one on show to where the view is: copied over by whole device pixels, so
   * nothing blurs, with only the strips it uncovers drawn, each as the whole picture would be there and for the time
   * this one was drawn for, so the waves and trees match across the seam. Null when the view moved so far that
   * drawing the whole picture costs no more.
   */
  moved(sc: Scene): Job | null {
    const { dpr, tw } = this, from = this.cacheCam, c = this.bctx;
    const Wd = c.canvas.width, Hd = c.canvas.height;
    const sx = Math.round((this.cam.x - this.cam.y - (from.x - from.y)) * tw / 2 * dpr);
    const sy = Math.round((this.cam.x + this.cam.y - (from.x + from.y)) * tw / 4 * dpr);
    if (Math.abs(sx) * 2 > Wd || Math.abs(sy) * 2 > Hd) return null;
    const a = sx / dpr / (tw / 2), b = sy / dpr / (tw / 4); // the move along x - y and x + y
    const cam = { x: from.x + (a + b) / 2, y: from.y + (b - a) / 2 };
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, Wd, Hd);
    c.drawImage(this.cache, -sx, -sy);
    // the strips it uncovers, in device pixels: one down a side, full height, and one along the top or bottom
    const strips: [number, number, number, number][] = [];
    if (sx) strips.push([sx > 0 ? Wd - sx : 0, 0, Math.abs(sx), Hd]);
    if (sy) strips.push([Math.max(0, -sx), sy > 0 ? Hd - sy : 0, Wd - Math.abs(sx), Math.abs(sy)]);
    const at = { ...sc, now: this.cacheNow };
    const self = this;
    function* it() {
      for (const [x, y, w, h] of strips) {
        // drawn on a canvas of its own, whose edges cut it as the picture's would: no clip to undo if the job is dropped
        const s = self.strip;
        if (s.width < w || s.height < h) [s.width, s.height] = [Math.max(s.width, w), Math.max(s.height, h)];
        yield* self.paint(at, self.sctx, cam, [x / dpr, y / dpr, w / dpr, h / dpr]);
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.drawImage(s, 0, 0, w, h, x, y, w, h);
      }
    }
    return { it: it(), cam: { ...cam, tw }, key: this.stepKey, now: this.cacheNow };
  }

  /**
   * Draws the terrain picture into c, centred on cam, a diagonal row of tiles at a time: it stops after each, so it can be
   * drawn in slices over several frames. The scene it was started with is the one it draws. With part, only that
   * rectangle of the picture (x, y, width and height, css pixels), drawn into c's corner.
   */
  *paint(sc: Scene, c: CanvasRenderingContext2D, cam: { x: number; y: number }, part?: [number, number, number, number]): Generator<void> {
    const { dpr } = this;
    const is = sc.island;
    if (!part) this.terrainDraws++;
    const [x0, y0, Wc, Hc] = part ?? [0, 0, this.W + 2 * this.M, this.H + 2 * this.M];
    // other drawing moves the projection between slices: each slice puts this picture's back
    const view = { ox: this.W / 2 + this.M - x0, oy: this.H / 2 + this.M - y0, camX: cam.x, camY: cam.y };
    const use = () => Object.assign(this, view);
    use();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the sea under it all, so the picture has no see-through gaps: a shadow multiplied on the soft edge between two
    // water faces would let its own light colour through there
    if (!sc.inside) {
      c.fillStyle = this.tint(WATER);
      c.fillRect(0, 0, Wc, Hc);
    }
    const ripple = sc.now - sc.joinT0 < 500 && !sc.reduced && !sc.inside;
    const mid = is.w / 2;
    if (sc.inside) this.walls(c, is.w);
    else if (this.tw >= 24) {
      // the sea goes on past the grid: its waves fill the rest of the view, under everything else
      const u = (sx: number) => (sx - this.ox) / (this.tw / 2) + (this.camX - this.camY); // x - y at a screen x
      const v = (sy: number) => (sy - this.oy + Z_SURFACE * this.bh) / (this.tw / 4) + (this.camX + this.camY); // x + y at a screen y
      for (let sum = Math.floor(v(0)) - 1; sum <= Math.ceil(v(Hc)) + 1; sum++) {
        for (let dif = Math.floor(u(0)) - 1; dif <= Math.ceil(u(Wc)) + 1; dif++) {
          if ((sum + dif) & 1) continue;
          const x = (sum + dif) / 2, y = (sum - dif) / 2;
          if (x < 0 || y < 0 || x >= is.w || y >= is.w) this.pattern(c, 'waves', x, y, Z_SURFACE, sc);
        }
        yield;
        use();
      }
    }
    for (let s = 0; s <= 2 * is.w - 2; s++) {
      for (let x = Math.max(0, s - is.w + 1); x <= Math.min(s, is.w - 1); x++) {
        const y = s - x;
        const [cx, cy] = this.P(x, y, 0);
        if (cx < -this.tw || cx > Wc + this.tw || cy < -this.th || cy > Hc + 8 * this.bh) continue;
        let lift = 0;
        if (ripple) {
          const delay = (Math.hypot(x - mid, y - mid) / mid) * 300;
          lift = -1.5 * (1 - easeOut((sc.now - sc.joinT0 - delay) / 200));
        }
        this.column(c, sc, x, y, { lift, skip: sc.anims.find((a) => a.x === x && a.y === y && a.kind === 'place') });
      }
      yield;
      use();
    }
    for (let i = 0; i < is.plots.length; i++) {
      if (!is.plots[i].owner || (sc.claim?.plot === i && sc.now - sc.claim.t0 < 600)) continue;
      this.plotEdge(c, is, is.plots[i], 1);
    }
  }

  /** A room's two back walls, along its far edges, in room-wall cream. */
  walls(c: CanvasRenderingContext2D, w: number) {
    const colour = block('wall')!.colour;
    const h = 1 + 2.8 - Z_WATER;
    this.box(c, (w - 1) / 2, -0.6, Z_WATER, w, 0.2, h, colour, { outline: this.outlines });
    this.box(c, -0.6, (w - 1.2) / 2, Z_WATER, 0.2, w + 0.2, h, colour, { outline: this.outlines });
  }

  /**
   * Rain or snow over the island, under the names and bubbles. It moves in steps, eight a second, like the trees,
   * and does not fall at all with reduced motion: the word in the title bar says what the weather is.
   */
  fall(c: CanvasRenderingContext2D, sc: Scene) {
    const kind = sc.weather;
    if (sc.inside || sc.reduced || (kind !== 'rain' && kind !== 'snow' && kind !== 'storm')) return;
    const step = Math.floor(sc.now / 125);
    const snow = kind === 'snow';
    const n = Math.round((this.W * this.H) / (snow ? 9000 : 6000));
    c.save();
    c.strokeStyle = 'rgba(55, 138, 221, 0.7)'; // blue streaks show on sand, grass and roofs alike
    c.fillStyle = 'rgba(255, 255, 255, 0.9)';
    c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const fx = mix(i * 2), fy = mix(i * 2 + 1);
      if (snow) {
        const x = (fx * this.W + Math.sin(step / 4 + i) * 6 + this.W) % this.W;
        const y = (fy * this.H + step * 6) % this.H;
        c.moveTo(x + 2.5, y);
        c.arc(x, y, 2.5, 0, Math.PI * 2);
      } else {
        const x = (fx * this.W - step * 6 + this.W * 4) % this.W;
        const y = (fy * this.H + step * 24) % this.H;
        c.moveTo(x, y);
        c.lineTo(x - 4, y + 12);
      }
    }
    if (snow) c.fill();
    else c.stroke();
    c.restore();
  }

  /**
   * After rain, in the golden hour: a faint rainbow over the side of the screen away from the sun, where the shadows
   * point, behind everyone. It stands still and only fades, slowly in and quicker out, so it is the same with reduced motion.
   */
  bow(c: CanvasRenderingContext2D, sc: Scene) {
    const on = !!sc.rainbow && sc.part === 'golden';
    retarget(this.bowIn, on ? 1 : 0, sc.now, on ? 3000 : 1000);
    const k = tween(this.bowIn, sc.now);
    if (on) this.bowSide = Math.sign(this.sunV[1] - this.sunV[0]); // the grid's way from the sun, across the screen
    if (sc.inside || k < 0.01) return;
    const w = Math.max(4, this.H / 90), r = this.H * 0.95, side = this.bowSide;
    c.save();
    c.globalAlpha = 0.3 * k;
    c.lineWidth = w + 0.5; // a little overlap, so no gap shows between the bands
    ['#ee7b6a', '#f2ae45', '#fac775', '#8fcf5a', '#4a9fd8', '#8f88e6'].forEach((colour, i) => {
      c.strokeStyle = colour;
      c.beginPath();
      c.arc(this.W / 2 + side * this.W * 0.3, this.H * 1.15, r - i * w, Math.PI, 2 * Math.PI);
      c.stroke();
    });
    c.restore();
  }

  /**
   * Fireflies from dusk, by reeds: over a third of the water within two tiles of one. Reeds grow by ponds and rivers, and
   * where a player plants them. They drift and blink; with reduced motion they hang still and lit. None in rain.
   */
  flies(c: CanvasRenderingContext2D, sc: Scene) {
    if (sc.inside || (sc.part !== 'dusk' && sc.part !== 'night') || ['rain', 'snow', 'storm'].includes(sc.weather ?? '')) return;
    const is = sc.island;
    this.flySpots ??= is.tiles.flatMap((t, i): XY[] => {
      const x = i % is.w, y = (i / is.w) | 0;
      if (!isWater(t) || hash(...onIsland(is.w, sc.rot ?? 0, [x, y])) % 3) return [];
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (at(is, x + dx, y + dy)?.i === 'reeds') return [[x, y]];
      return [];
    });
    const r = Math.max(1.5, this.tw / 16);
    c.save();
    c.fillStyle = '#fac775';
    for (const [x, y] of this.flySpots) {
      const k = hash(...onIsland(is.w, sc.rot ?? 0, [y, x])), t = sc.reduced ? 0 : sc.now / (1600 + k);
      // a flash of a second or two, then dark for longer, each at its own pace
      const glow = sc.reduced ? 1 : Math.max(0, Math.sin(sc.now / (600 + k / 2) + k)) ** 3;
      if (glow < 0.05) continue;
      const [sx, sy] = this.P(x + ((k % 7) - 3) / 9 + Math.sin(t) * 0.3, y + ((k % 5) - 2) / 7 + Math.cos(t * 0.7) * 0.3, Z_SURFACE + 0.5 + (k % 4) / 6 + Math.sin(t * 1.3) * 0.15);
      c.globalAlpha = glow * 0.35;
      c.beginPath();
      c.arc(sx, sy, r * 3, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = glow;
      c.beginPath();
      c.arc(sx, sy, r, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  /** A speaker block's cones on its two visible sides: a big one low, a small one high. Only for the look. */
  speaker(c: CanvasRenderingContext2D, x: number, y: number, z: number) {
    const sides = [(u: number, v: number) => this.P(x + u, y + 0.5, z + v), (u: number, v: number) => this.P(x + 0.5, y - u, z + v)];
    c.strokeStyle = INK;
    c.lineWidth = Math.max(1, this.lw * 0.7);
    for (const at of sides) {
      const ring = (v: number, r: number, fill: string) => {
        c.beginPath();
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2, [sx, sy] = at(Math.cos(a) * r, v + Math.sin(a) * r);
          if (k) c.lineTo(sx, sy); else c.moveTo(sx, sy);
        }
        c.closePath();
        c.fillStyle = fill;
        c.fill();
        c.stroke();
      };
      ring(0.38, 0.26, '#3d3a47');
      if (this.tw >= 24) ring(0.38, 0.09, '#aca7bb'); // the dust cap, where it can be seen
      ring(0.8, 0.08, '#3d3a47');
    }
  }

  /** A window block's glass on its two visible sides: water blue by day, lit in flower yellow at night. */
  windows(c: CanvasRenderingContext2D, x: number, y: number, z: number) {
    const sides = [(u: number, v: number) => this.P(x + u, y + 0.5, z + v), (u: number, v: number) => this.P(x + 0.5, y - u, z + v)];
    c.strokeStyle = INK;
    c.lineWidth = Math.max(1, this.lw * 0.7);
    for (const at of sides) {
      const path = (pts: XY[]) => {
        c.beginPath();
        pts.forEach(([u, v], k) => { const [sx, sy] = at(u, v); if (k) c.lineTo(sx, sy); else c.moveTo(sx, sy); });
      };
      path([[-0.3, 0.2], [0.3, 0.2], [0.3, 0.8], [-0.3, 0.8]]);
      c.closePath();
      c.fillStyle = this.night ? '#fac775' : WATER;
      c.fill();
      c.stroke();
      if (this.tw < 24) continue; // the cross only where it can be seen
      path([[0, 0.2], [0, 0.8]]);
      c.stroke();
      path([[-0.3, 0.5], [0.3, 0.5]]);
      c.stroke();
    }
  }

  /** One tile: its stack of blocks, its top pattern and its item. */
  // from: only the blocks from that level up, as an overhang drawn again over someone under it
  column(c: CanvasRenderingContext2D, sc: Scene, x: number, y: number, o: { lift?: number; skip?: Anim; alpha?: number; from?: number } = {}) {
    const is = sc.island;
    const t = is.tiles[y * is.w + x];
    const lift = o.lift ?? 0;
    if (o.alpha !== undefined) c.globalAlpha = o.alpha;
    if (!o.from && (isWater(t) || isBridge(t))) {
      this.face(c, [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]], Z_SURFACE + lift, this.tint(WATER), false);
      if (this.tw >= 24) this.pattern(c, 'waves', x, y, Z_SURFACE + lift, sc);
      if (this.sun) this.shadowOn(c, is, x, y, Z_SURFACE, lift);
    }
    if (isBridge(t)) {
      if (!o.skip && !o.from) this.deck(c, sc, x, y, lift);
    } else if (!isWater(t)) {
      // while a block settles in, the tile shows as it was: without it, or with the ground it was painted over
      let b = t.b;
      const sk = o.skip && block(o.skip.thing) ? o.skip : undefined;
      if (sk) {
        b = [...t.b];
        if (sk.was) b[sk.z - 1] = sk.was;
        else b[sk.z] = AIR;
        while (b.length && b[b.length - 1] === AIR) b.pop();
      }
      const n = run({ b });
      // a path or carpet laid into its ground is only the top face of the ground block under it
      const inlay = laid({ b }) ? block(b[n - 1]) : undefined;
      const inPlot = plotAt(is, x, y) >= 0;
      for (let i = o.from ?? 0; i < b.length; i++) {
        if (b[i] === AIR || (inlay && i === n - 1)) continue;
        const def = block(b[i]);
        const under = !!inlay && i === n - 2;
        const topBlock = under || i === b.length - 1 || b[i + 1] === AIR;
        const colour = topBlock && inPlot && b[i] === 'grass' ? PLOT_GROUND : def?.colour ?? '#ff00ff';
        const face = under ? inlay : def;
        const z0 = (i === 0 ? Z_WATER : i) + lift;
        this.box(c, x, y, z0, 1, 1, i + 1 + lift - z0, colour, { outline: this.outlines, topColour: topBlock ? (under ? inlay!.colour : colour) : undefined, tint: true });
        if (b[i] === 'window') this.windows(c, x, y, i + lift);
        if (b[i] === 'speaker') this.speaker(c, x, y, i + lift);
        if (topBlock && face?.pattern && this.tw >= 24) this.pattern(c, face.pattern, x, y, i + 1 + lift, sc);
        if (topBlock && this.sun) this.shadowOn(c, is, x, y, i + 1, lift);
      }
      // snow lies on the top of the column only: nothing under an overhang gets any
      if (this.snow && !o.from && b.length && item(t.i ?? '')?.shape !== 'campfire') this.snowCap(c, x, y, (inlay && b.length === n ? n - 1 : b.length) + lift, 1);
      if (!o.from && t.i && !(o.skip && o.skip.thing === t.i)) this.item(c, sc, t.i, x, y, (inlay ? n - 1 : n) + lift);
    }
    c.globalAlpha = 1;
  }

  /** A bridge's plank deck on its four posts, standing in the water. */
  deck(c: CanvasRenderingContext2D, sc: Scene, x: number, y: number, lift = 0) {
    const def = block('bridge')!;
    const top = bridgeTop(sc.island, x, y) + lift, deck = 0.16;
    for (const [dx, dy] of [[-0.38, -0.38], [0.38, -0.38], [-0.38, 0.38], [0.38, 0.38]]) {
      this.box(c, x + dx, y + dy, Z_SURFACE + lift, 0.1, 0.1, top - deck - Z_SURFACE - lift, def.colour, { outline: this.outlines, tint: true });
    }
    this.box(c, x, y, top - deck, 1, 1, deck, def.colour, { outline: this.outlines, tint: true });
    if (this.tw >= 24) this.pattern(c, 'planks', x, y, top, sc);
    if (this.snow) this.snowCap(c, x, y, top, 1);
  }

  /**
   * Is a thing on (x, y)'s top face at level z in a shadow? Asked after that face is drawn, so its shadows are known. It
   * looks near the edge towards the sun, clear of the shadow the thing itself throws from its foot.
   */
  inShadow(is: Island, x: number, y: number, z: number) {
    const polys = this.shadowsOf(is).memo.get((y * is.w + x) * 64 + Math.round(z * 2));
    const px = x + this.sunV[0] * 0.45, py = y + this.sunV[1] * 0.45;
    // inside an outline that turns this way: on the inner side of every edge
    return !!polys?.some((p) => p.every(([ax, ay], k) => {
      const [bx, by] = p[(k + 1) % p.length];
      return (bx - ax) * (py - ay) - (by - ay) * (px - ax) >= 0;
    }));
  }

  /**
   * What casts shadows on each tile of the grid on view. After a change, in the same light, the shadows already worked out
   * are kept, but for those near a tile whose casters changed: a block built is a small change, a zoom none at all.
   */
  shadowsOf(is: Island) {
    const old = this.shadows;
    if (old && !this.recheck && old.tops.length === is.tiles.length) return old;
    this.recheck = false;
    const casts = is.tiles.map((t) => casters(t, this.day)), tops = Float32Array.from(casts, (cs) => Math.max(0, ...cs.map((k) => k[2])));
    const sh = { casts, tops, maxTop: Math.max(0, ...tops), memo: new Map<number, XY[][]>(), light: this.light };
    if (old && old.light === this.light && old.tops.length === tops.length) {
      const w = is.w, r = Math.ceil(Math.max(old.maxTop, sh.maxTop) * (this.sun?.len ?? 0)) + 2, near = new Uint8Array(tops.length);
      let changed = 0;
      casts.forEach((cs, i) => {
        const was = old.casts[i];
        if (cs.length === was.length && cs.every((k, j) => k[0] === was[j][0] && k[1] === was[j][1] && k[2] === was[j][2])) return;
        changed++;
        const x = i % w, y = (i - x) / w;
        for (let v = Math.max(0, y - r); v <= Math.min(w - 1, y + r); v++) near.fill(1, v * w + Math.max(0, x - r), v * w + Math.min(w - 1, x + r) + 1);
      });
      if (changed < 200) for (const [k, p] of old.memo) if (!near[Math.floor(k / 64)]) sh.memo.set(k, p);
    }
    return (this.shadows = sh);
  }

  /**
   * The shadows on the top face of (x, y) at level z, from whatever stands between it and the sun: each caster's square
   * carried away from the sun as far as its height throws it, filled together and kept to this face. A multiply, so what
   * lies in shadow keeps its colour, only darker and cooler.
   */
  shadowOn(c: CanvasRenderingContext2D, is: Island, x: number, y: number, z: number, lift = 0) {
    const sh = this.shadowsOf(is), key = (y * is.w + x) * 64 + Math.round(z * 2);
    let polys = sh.memo.get(key);
    if (!polys) {
      polys = [];
      const { len } = this.sun!, [vx, vy] = this.sunV, reach = (sh.maxTop - z) * len + 1;
      // casters lie within a tile and a half of the line from here towards the sun, as far as the tallest one's shadow reaches
      const x0 = Math.max(0, Math.floor(x - 1.5 + Math.min(0, vx * reach))), x1 = Math.min(is.w - 1, Math.ceil(x + 1.5 + Math.max(0, vx * reach)));
      const y0 = Math.max(0, Math.floor(y - 1.5 + Math.min(0, vy * reach))), y1 = Math.min(is.w - 1, Math.ceil(y + 1.5 + Math.max(0, vy * reach)));
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const i = cy * is.w + cx;
          if (sh.tops[i] <= z || Math.abs((cx - x) * vy - (cy - y) * vx) > 1.5 || (cx - x) * vx + (cy - y) * vy < -1.5) continue;
          for (const [w, lo, hi] of sh.casts[i]) {
            if (hi <= z) continue;
            const a = (Math.max(lo, z) - z) * len, b = (hi - z) * len;
            // the bounds of the square carried from a to b reach this face: only then its outline
            if (cx + w - Math.min(a * vx, b * vx) > x - 0.5 && cx - w - Math.max(a * vx, b * vx) < x + 0.5
              && cy + w - Math.min(a * vy, b * vy) > y - 0.5 && cy - w - Math.max(a * vy, b * vy) < y + 0.5) polys.push(sweep(cx, cy, w, a, b, this.sunV));
          }
        }
      }
      sh.memo.set(key, polys);
    }
    if (!polys.length) return;
    // a little over a front edge where the next tile drawn covers it again, as both sides of a shared edge are soft: so no
    // light seam shows where two shadowed faces meet
    const e = 4 / this.tw, over = (n?: Tile) => !!n && (isWater(n) || isBridge(n) ? z <= Z_SURFACE : run(n) >= z);
    const ex = over(at(is, x + 1, y)) ? e : 0, ey = over(at(is, x, y + 1)) ? e : 0;
    this.shadowFill(c, polys.map((p) => cut(p, x - 0.5, y - 0.5, x + 0.5 + ex, y + 0.5 + ey)), [], z + lift);
  }

  /**
   * Shadow polygons on the level z, kept to the given outlines if any, multiplied in the sun's shadow tint. All are filled
   * at once, so where they overlap it is no darker.
   */
  shadowFill(c: CanvasRenderingContext2D, polys: XY[][], on: XY[][], z: number) {
    const path = (pts: XY[]) => {
      pts.forEach(([u, v], k) => {
        const [sx, sy] = this.P(u, v, z);
        if (k) c.lineTo(sx, sy); else c.moveTo(sx, sy);
      });
      c.closePath();
    };
    const [r, g, b] = this.sun!.shadow;
    c.save();
    c.beginPath();
    if (on.length) {
      on.forEach(path);
      c.clip();
    }
    c.beginPath();
    polys.forEach(path);
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = `rgb(${r * 255}, ${g * 255}, ${b * 255})`;
    c.fill();
    c.restore();
  }

  /**
   * A character's shadow, h levels tall from its feet at pz, on the open ground under it. It lies only on tiles level with
   * that ground, open to the sky, with nothing standing on them or in front of them to cover it: it stops at a wall, a
   * step, a sofa or a tree. Up in the air in a fall, it waits on the ground below.
   */
  figureShadow(c: CanvasRenderingContext2D, is: Island, px: number, py: number, pz: number, h: number) {
    const t = at(is, Math.round(px), Math.round(py));
    const g = t ? floors(t).filter((f) => f <= pz + 0.05).pop() : undefined;
    if (g === undefined) return;
    const sh = this.shadowsOf(is), { len } = this.sun!;
    const poly = sweep(px, py, 0.21, (pz - g) * len, (pz + h - g) * len, this.sunV);
    const top = (x: number, y: number) => (x < 0 || y < 0 || x >= is.w || y >= is.w ? 0 : sh.tops[y * is.w + x]);
    const on: XY[][] = [];
    const us = poly.map((q) => q[0]), vs = poly.map((q) => q[1]);
    for (let y = Math.round(Math.min(...vs)); y <= Math.round(Math.max(...vs)); y++) {
      for (let x = Math.round(Math.min(...us)); x <= Math.round(Math.max(...us)); x++) {
        if (top(x, y) === g && [[1, 0], [0, 1], [1, 1]].every(([dx, dy]) => top(x + dx, y + dy) <= g + 0.45)) on.push([[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]]);
      }
    }
    if (on.length) this.shadowFill(c, [poly], on, g);
  }

  face(c: CanvasRenderingContext2D, pts: XY[], z: number, colour: string, outline: boolean) {
    c.beginPath();
    pts.forEach(([x, y], i) => {
      const [sx, sy] = this.P(x, y, z);
      if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy);
    });
    c.closePath();
    c.fillStyle = colour;
    c.fill();
    if (outline) {
      c.strokeStyle = INK;
      c.lineWidth = this.lw;
      c.lineJoin = 'round';
      c.stroke();
    }
  }

  /** An upright box centred on (cx, cy): left side at 85%, right side at 72% of its colour. */
  box(c: CanvasRenderingContext2D, cx: number, cy: number, z0: number, w: number, d: number, h: number, colour: string,
    o: { outline?: boolean; shades?: [number, number]; topColour?: string; tint?: boolean; shaded?: boolean } = {}) {
    const [l, r] = o.tint && this.tintNow ? NIGHT_SIDES : o.shades ?? [0.85, 0.72]; // tinted light: gentler sides, so they stay readable
    if (o.tint && this.tintNow) {
      colour = this.tint(colour);
      if (o.topColour) o = { ...o, topColour: this.tint(o.topColour) };
    }
    const outline = o.outline ?? true;
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2, y1 = cy + d / 2, z1 = z0 + h;
    const quad = (pts: [number, number, number][], fill: string) => {
      c.beginPath();
      pts.forEach(([x, y, z], i) => {
        const [sx, sy] = this.P(x, y, z);
        if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy);
      });
      c.closePath();
      c.fillStyle = fill;
      c.fill();
      if (outline) {
        c.strokeStyle = INK;
        c.lineWidth = this.lw;
        c.lineJoin = 'round';
        c.stroke();
      }
    };
    // in sunlight, a side is as warm and bright as it faces the sun: the left side faces the grid's +y, the right its +x.
    // In a shadow, the top is shaded as the ground is, and both sides are as a side turned away from the sun
    const sun = o.tint ? this.sun : null, sides = sun?.sides, inShade = !!(sun && o.shaded);
    const lit = (k: number) => tint(colour, sideTint(sides!, inShade ? 0 : Math.max(0, this.sunV[k])));
    quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], sides ? lit(1) : shade(colour, l));
    quad([[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], sides ? lit(0) : shade(colour, r));
    const top = o.topColour ?? colour;
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], inShade ? tint(top, sun!.shadow) : top);
  }

  pattern(c: CanvasRenderingContext2D, kind: string, x: number, y: number, z: number, sc: Scene) {
    const h = hash(x, y);
    const line = (a: XY, b: XY, colour = INK, width = 1) => {
      const [ax, ay] = this.P(x + a[0], y + a[1], z);
      const [bx, by] = this.P(x + b[0], y + b[1], z);
      c.beginPath();
      c.moveTo(ax, ay);
      c.lineTo(bx, by);
      c.strokeStyle = colour;
      c.lineWidth = width;
      c.stroke();
    };
    const dot = (u: number, v: number, colour: string, r: number) => {
      const [sx, sy] = this.P(x + u, y + v, z);
      c.fillStyle = colour;
      c.fillRect(sx - r / 2, sy - r / 2, r, r);
    };
    const still = sc.reduced;
    switch (kind) {
      case 'waves': {
        const f = still ? 0 : (Math.floor(sc.now / TICK) + h) % 3;
        const off = (f - 1) * 0.12;
        line([-0.25 + off, -0.1], [-0.05 + off, -0.1], '#ffffff', 1.5);
        line([0.05 - off, 0.18], [0.25 - off, 0.18], '#ffffff', 1.5);
        break;
      }
      case 'dots':
        for (let i = 0; i < 3; i++) dot(((h >> i) % 7) / 10 - 0.3, ((h >> (i + 2)) % 7) / 10 - 0.3, shade('#f7e6b0', 0.8), 2);
        break;
      case 'speckles':
        for (let i = 0; i < 3; i++) dot(((h >> i) % 7) / 10 - 0.3, ((h >> (i + 3)) % 7) / 10 - 0.3, shade('#9c9c92', 0.7), 2);
        break;
      case 'bricks':
        line([-0.5, 0], [0.5, 0], INK, 1);
        line([0, -0.5], [0, 0], INK, 1);
        line([-0.25, 0], [-0.25, 0.5], INK, 1);
        line([0.25, 0], [0.25, 0.5], INK, 1);
        break;
      case 'planks':
        line([-0.5, -0.17], [0.5, -0.17], shade('#d49a5c', 0.6), 1);
        line([-0.5, 0.17], [0.5, 0.17], shade('#d49a5c', 0.6), 1);
        break;
      case 'tufts': {
        if (h % 8) break;
        const f = still ? 0 : (Math.floor(sc.now / TICK) + h) % 4;
        const lean = [0, 1, 0, -1][f] / this.tw;
        const [sx, sy] = this.P(x + 0.1, y + 0.1, z);
        c.strokeStyle = shade('#8fcf5a', 0.6);
        c.lineWidth = 1.5;
        c.beginPath();
        for (const dx of [-3, 0, 3]) {
          c.moveTo(sx + dx, sy);
          c.lineTo(sx + dx * 1.3 + lean * this.tw, sy - this.tw / 10);
        }
        c.stroke();
        break;
      }
    }
  }

  /**
   * A light dusting of snow on a top face at z: the face frosted a little, and two small drifts on a tile, one on a small
   * top. What is under it still shows. No outline: the edge under it frames it, and a second line would double it.
   * In tinted light the snow goes only halfway to the tint, so it stays pale.
   */
  snowCap(c: CanvasRenderingContext2D, x: number, y: number, z: number, w: number, d = w) {
    const t = this.tintNow, snow = t ? tint(SNOW, [t[0], t[1], t[2], 0.5]) : SNOW, a0 = c.globalAlpha;
    const rect = (cx: number, cy: number, a: number, b: number): XY[] => [[cx - a / 2, cy - b / 2], [cx + a / 2, cy - b / 2], [cx + a / 2, cy + b / 2], [cx - a / 2, cy + b / 2]];
    c.globalAlpha = a0 * 0.2;
    this.face(c, rect(x, y, Math.max(0.04, w - 0.08), Math.max(0.04, d - 0.08)), z, snow, false);
    c.globalAlpha = a0;
    const n = Math.max(1, Math.round(2 * w * d)), s = Math.min(0.22, 0.45 * Math.min(w, d)), h = hash(Math.round(x * 8 + z * 5), Math.round(y * 8));
    for (let k = 0; k < n; k++) {
      const r = hash(h + k * 31, k * 17 + 5), a = s * (0.7 + (r % 7) / 10), b = s * (1.3 - (r % 7) / 10);
      const mx = Math.max(0, (w - a) / 2 - 0.06), my = Math.max(0, (d - b) / 2 - 0.06);
      this.face(c, rect(x + ((r % 10) / 4.5 - 1) * mx, y + ((Math.floor(r / 10) % 10) / 4.5 - 1) * my, a, b), z, snow, false);
    }
  }

  /** A colour in the time of day's light. */
  tint(hex: string) {
    return this.tintNow ? tint(hex, this.tintNow) : hex;
  }

  /** A soft pool of warm light round a lantern or a campfire at night. */
  glow(c: CanvasRenderingContext2D, x: number, y: number, z: number, scale: number) {
    const [gx, gy] = this.P(x, y, z);
    const g = c.createRadialGradient(gx, gy, 0, gx, gy, this.tw * 0.9 * scale);
    g.addColorStop(0, 'rgba(250, 199, 117, 0.45)');
    g.addColorStop(1, 'rgba(250, 199, 117, 0)');
    c.fillStyle = g;
    c.fillRect(gx - this.tw, gy - this.tw, this.tw * 2, this.tw * 2);
  }

  item(c: CanvasRenderingContext2D, sc: Scene, name: string, x: number, y: number, z: number, scale = 1) {
    const def = item(name);
    if (!def) return;
    const is = sc.island;
    const tinted = !DAY_SHAPES.has(def.shape) && !def.rare;
    // with snow lying, the highest parts of a thing out in the open get a cushion of it, drawn over them at the end
    const t0 = at(is, x, y);
    const snowy = this.snow && !NO_SNOW.has(def.shape) && (!t0 || roomAbove(t0, z) === Infinity);
    const parts: number[][] = [];
    const shaded = tinted && !!this.sun && this.inShadow(is, x, y, z); // standing in another's shadow: in shade all over
    const b = (dx: number, dy: number, dz: number, w: number, d: number, h: number, colour: string, outline = this.outlines) => {
      if (snowy) parts.push([dx, dy, dz + h, w, d]);
      this.box(c, x + dx * scale, y + dy * scale, z + dz * scale, w * scale, d * scale, h * scale, colour, { outline, tint: tinted, shaded });
    };
    this.itemShape(c, sc, def, name, x, y, z, scale, b);
    if (snowy && parts.length) {
      const top = Math.max(...parts.map((p) => p[2]));
      for (const [dx, dy, pz, w, d] of parts) if (pz >= top - 0.05) this.snowCap(c, x + dx * scale, y + dy * scale, z + pz * scale, w * scale, d * scale);
    }
  }

  itemShape(c: CanvasRenderingContext2D, sc: Scene, def: NonNullable<ReturnType<typeof item>>, name: string, x: number, y: number, z: number, scale: number,
    b: (dx: number, dy: number, dz: number, w: number, d: number, h: number, colour: string, outline?: boolean) => void) {
    const is = sc.island;
    const same = (dx: number, dy: number) => at(is, x + dx, y + dy)?.i === name;
    switch (def.shape) {
      case 'tree': {
        const f = sc.reduced || this.tw < 24 ? 0 : (Math.floor(sc.now / TICK) + hash(x, y)) % 4;
        const lean = [0, 1, 0, -1][f];
        // the season, chosen by the tree's place on the island, so turning the view does not swap the colours round
        const h = hash(...onIsland(is.w, sc.rot ?? 0, [x, y]));
        const t = at(is, x, y), g = t && t.i === name ? grown(t, this.day) : 1; // a planted tree, as far as it has grown
        // spring, on grown trees: a cherry in full pink bloom, blossom on the leaves, or still plain green
        const bloom = name === 'tree' && this.season === 'spring' && g === 1 ? (['cherry', 'blossom', 'blossom', null] as const)[h % 4] : null;
        const leaves = bloom === 'cherry' ? BLOSSOM[0] : name === 'tree' && this.season === 'autumn' ? AUTUMN[h % AUTUMN.length] : def.colour;
        // about half the spots on a step of the crown, different on every tree: white on a cherry, pink and white on leaves
        const flowers = (spots: number[][], z: number) => spots.forEach(([dx, dy], i) => {
          const r = mix(h * 31 + i + z * 100);
          if (bloom && r >= 0.45) b(dx + (r - 0.72) / 10, dy, z, 0.14, 0.14, 0.04, bloom === 'cherry' || r > 0.8 ? BLOSSOM[1] : BLOSSOM[0], false);
        });
        b(0, 0, 0, 0.18 * g, 0.18 * g, 0.7 * g, '#d49a5c');
        c.save();
        c.translate(lean * g, 0);
        b(0, 0, 0.6 * g, 0.72 * g, 0.72 * g, 0.85 * g, leaves);
        flowers(RING, 1.45); // before the top step, which stands in front of those at the back
        b(0, 0, 1.45 * g, 0.42 * g, 0.42 * g, 0.4 * g, leaves);
        flowers(CROWN, 1.85);
        c.restore();
        break;
      }
      case 'flower':
        b(0, 0, 0, 0.05, 0.05, 0.3, LEAVES, true);
        b(0, 0, 0.3, 0.24, 0.24, 0.14, def.colour, true); // flowers always keep their outline
        b(0, 0, 0.44, 0.08, 0.08, 0.04, '#fac775', false);
        break;
      case 'sofa': {
        const l = same(-1, 0) ? -0.5 : -0.42;
        const r = same(1, 0) ? 0.5 : 0.42;
        const w = r - l, cx = (l + r) / 2;
        b(cx, -0.3, 0, w, 0.2, 0.75, def.colour);
        if (!same(-1, 0)) b(-0.36, 0.05, 0, 0.14, 0.6, 0.48, def.colour);
        b(cx, 0.08, 0, w, 0.55, 0.3, def.colour);
        if (!same(1, 0)) b(0.36, 0.05, 0, 0.14, 0.6, 0.48, def.colour);
        break;
      }
      case 'bench':
        b(-0.3, 0, 0, 0.08, 0.3, 0.3, INK, false);
        b(0.3, 0, 0, 0.08, 0.3, 0.3, INK, false);
        b(0, 0, 0.3, 0.8, 0.38, 0.1, def.colour);
        break;
      case 'table':
        b(0, 0, 0, 0.14, 0.14, 0.55, def.colour);
        b(0, 0, 0.55, 0.8, 0.8, 0.1, def.colour);
        break;
      case 'fence': {
        // joins the fences and gates beside it: a straight run either way, or a corner with a post where the arms meet
        const joins = (dx: number, dy: number) => ['fence', 'gate', 'gate-open'].includes(at(is, x + dx, y + dy)?.i ?? '');
        const [w, e, n, s] = [joins(-1, 0), joins(1, 0), joins(0, -1), joins(0, 1)];
        const post = (dx: number, dy: number) => b(dx, dy, 0, 0.14, 0.14, 0.8, def.colour);
        // two boards from a to b along x or y, wide enough that the wood shows between the ink outlines
        const rails = (along: 'x' | 'y', a: number, z: number) => {
          for (const h of [0.44, 0.14]) along === 'x' ? b((a + z) / 2, 0, h, z - a, 0.06, 0.2, def.colour) : b(0, (a + z) / 2, h, 0.06, z - a, 0.2, def.colour);
        };
        if ((w || e) && (n || s)) {
          if (w) rails('x', -0.5, 0);
          if (n) rails('y', -0.5, 0);
          post(0, 0);
          if (e) rails('x', 0, 0.5);
          if (s) rails('y', 0, 0.5);
        } else {
          const along = n || s ? 'y' : 'x';
          const [back, front] = along === 'x' ? [w, e] : [n, s];
          const at2 = (d: number): [number, number] => (along === 'x' ? [d, 0] : [0, d]);
          post(...at2(-0.36));
          rails(along, back ? -0.5 : -0.4, front ? 0.5 : 0.4);
          post(...at2(0.36));
        }
        break;
      }
      case 'door': {
        // along the wall it stands in; a room's way out stands against the room's left wall
        const knob = (dx: number, dy: number) => b(dx, dy, 0.75, 0.07, 0.07, 0.08, PANEL);
        if (name === 'exit') {
          b(-0.42, 0, 0, 0.12, 0.9, def.height!, def.colour);
          knob(-0.34, -0.28);
        } else if (wallLine(is, x, y) === 'x') {
          b(0, 0, 0, 0.9, 0.14, def.height!, def.colour);
          knob(0.28, 0.08);
        } else {
          b(0, 0, 0, 0.14, 0.9, def.height!, def.colour);
          knob(0.08, 0.28);
        }
        break;
      }
      case 'ladder': {
        // against the tallest block beside it, up to just over its top, as far as there is room
        const t = at(is, x, y);
        let lean: XY = [0, -1], top = 0;
        for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]] as XY[]) {
          const n = at(is, x + dx, y + dy)?.b.length ?? 0;
          if (n > top) [lean, top] = [[dx, dy], n];
        }
        const h = Math.max(def.height!, Math.min(top - z + 0.35, t ? roomAbove(t, z) : Infinity));
        const [dx, dy] = lean, o = 0.36;
        const part = (u: number, dz: number, w: number, hh: number) => (dx ? b(dx * o, u, dz, 0.1, w, hh, def.colour) : b(u, dy * o, dz, w, 0.1, hh, def.colour));
        part(-0.22, 0, 0.1, h); // the far rail, the rungs, then the near rail
        for (let k = 0.3; k < h - 0.1; k += 0.35) part(0, k, 0.44, 0.08);
        part(0.22, 0, 0.1, h);
        break;
      }
      case 'parasol':
        // a weighted foot, a pole, and a canopy stepping up in stripes of its colour and cream to a tip
        b(0, 0, 0, 0.3, 0.3, 0.06, '#9c9c92');
        b(0, 0, 0.06, 0.06, 0.06, 1.14, PANEL);
        b(0, 0, 1.2, 1, 1, 0.08, def.colour);
        b(0, 0, 1.28, 0.74, 0.74, 0.08, PANEL);
        b(0, 0, 1.36, 0.48, 0.48, 0.08, def.colour);
        b(0, 0, 1.44, 0.1, 0.1, 0.1, PANEL);
        break;
      case 'campfire': {
        // a ring of stones, two crossed logs, and a flame that flickers in the water's 800 ms steps; it glows at night
        for (const [dx, dy] of [[-0.22, -0.22], [0, -0.32], [0.22, -0.22], [-0.32, 0], [0.32, 0], [-0.22, 0.22], [0, 0.32], [0.22, 0.22]]) {
          b(dx, dy, 0, 0.14, 0.14, 0.08, '#9c9c92', false); // too small for an outline: it would turn them black
        }
        const log = shade('#d49a5c', 0.75);
        b(0, 0, 0, 0.46, 0.1, 0.1, log);
        b(0, 0, 0.1, 0.1, 0.46, 0.1, log);
        if (this.night) this.glow(c, x, y, z + 0.4 * scale, scale);
        const f = sc.reduced || this.tw < 24 ? 0 : (Math.floor(sc.now / TICK) + hash(x, y)) % 2;
        b(0, 0, 0.2, 0.32, 0.32, f ? 0.18 : 0.22, def.colour);
        b(f ? 0.03 : -0.03, f ? -0.02 : 0.02, f ? 0.38 : 0.42, 0.2, 0.2, 0.16, '#fac775');
        b(f ? -0.02 : 0.03, 0, f ? 0.54 : 0.58, 0.09, 0.09, 0.09, '#fac775');
        break;
      }
      case 'bed': {
        // one tile: a headboard, a pillow, the blanket and a lower footboard, along the island's +y as this view shows it.
        // Beds side by side join into one wider bed, as sofas do. u runs along the bed towards the foot, v across it
        const [fx, fy] = sc.foot ?? [0, 1];
        const side = (k: number) => at(is, x - fy * k, y + fx * k)?.i === name;
        const l = side(-1) ? -0.5 : -0.44, r = side(1) ? 0.5 : 0.44, w = r - l, cv = (l + r) / 2;
        const part = (u: number, v: number, dz: number, lu: number, lv: number, h: number, colour: string) =>
          b(u * fx - v * fy, u * fy + v * fx, dz, fx ? lu : lv, fx ? lv : lu, h, colour);
        const wood = '#d49a5c';
        const ends = [() => part(-0.44, cv, 0, 0.12, w, 0.62, wood), () => part(-0.24, cv, 0.32, 0.22, Math.min(0.56, w - 0.12), 0.08, '#ffffff')];
        const foot = [() => part(0.12, cv, 0.32, 0.52, w, 0.06, def.colour), () => part(0.44, cv, 0, 0.12, w, 0.4, wood)];
        // drawn back to front: the head end first when it is the far end from the viewer
        const headBack = fx + fy > 0;
        if (headBack) ends[0](); else foot[1]();
        part(0, cv, 0, 0.76, w, 0.2, wood);
        part(0, cv, 0.2, 0.76, w, 0.12, PANEL);
        if (headBack) { ends[1](); foot[0](); foot[1](); } else { foot[0](); ends[1](); ends[0](); }
        break;
      }
      case 'lantern': {
        b(0, 0, 0, 0.1, 0.1, 0.95, '#d49a5c');
        if (this.night) this.glow(c, x, y, z + 1.1 * scale, scale);
        b(0, 0, 0.95, 0.3, 0.3, 0.3, this.night ? def.colour : PANEL);
        b(0, 0, 1.25, 0.36, 0.36, 0.06, INK, false);
        break;
      }
      case 'gate': {
        // posts on both sides; closed, the bars between them carry two cream stripes; open, they swing back
        const gateish = (dx: number, dy: number) => ['gate', 'gate-open', 'fence'].includes(at(is, x + dx, y + dy)?.i ?? '');
        const alongY = wallLine(is, x, y) === 'y' || gateish(0, 1) || gateish(0, -1);
        const g = (dx: number, dy: number, dz: number, w: number, d: number, h: number, colour: string) =>
          alongY ? b(dy, dx, dz, d, w, h, colour) : b(dx, dy, dz, w, d, h, colour);
        g(-0.4, 0, 0, 0.12, 0.12, 0.9, def.colour);
        if (name === 'gate') {
          g(0, 0, 0.12, 0.68, 0.1, 0.62, def.colour);
          g(-0.14, 0.07, 0.22, 0.07, 0.02, 0.42, PANEL);
          g(0.14, 0.07, 0.22, 0.07, 0.02, 0.42, PANEL);
        } else {
          g(-0.33, -0.28, 0.12, 0.08, 0.5, 0.62, def.colour);
          g(0.33, -0.28, 0.12, 0.08, 0.5, 0.62, def.colour);
        }
        g(0.4, 0, 0, 0.12, 0.12, 0.9, def.colour);
        break;
      }
      case 'switch': {
        // the lever leans left when off and right when on
        b(0, 0, 0, 0.44, 0.44, 0.16, def.colour);
        const lean = name === 'switch-on' ? 1 : -1;
        const [ax, ay] = this.P(x, y, z + 0.16 * scale);
        const [kx, ky] = this.P(x + lean * 0.2 * scale, y - lean * 0.2 * scale, z + 0.55 * scale);
        c.strokeStyle = INK;
        c.lineWidth = Math.max(2, this.tw * 0.06 * scale);
        c.beginPath();
        c.moveTo(ax, ay);
        c.lineTo(kx, ky);
        c.stroke();
        c.beginPath();
        c.arc(kx, ky, Math.max(2.5, this.tw * 0.08 * scale), 0, Math.PI * 2);
        c.fillStyle = PANEL;
        c.fill();
        c.lineWidth = Math.max(1, this.lw);
        c.stroke();
        break;
      }
      case 'pad': {
        // a teleporter: a flat pad with a cream ring
        b(0, 0, 0, 0.8, 0.8, 0.08, def.colour);
        const [px, py] = this.P(x, y, z + 0.08 * scale);
        const ring = (r: number) => {
          c.beginPath();
          c.ellipse(px, py, r * this.tw * 0.707 * scale, r * this.tw * 0.354 * scale, 0, 0, Math.PI * 2);
          c.stroke();
        };
        c.strokeStyle = PANEL;
        c.lineWidth = Math.max(1.5, this.tw * 0.05 * scale);
        ring(0.28);
        ring(0.13);
        break;
      }
      case 'arrow': {
        // a one-way tile: a flat plate with a cream arrow pointing the way
        b(0, 0, 0, 0.84, 0.84, 0.06, def.colour);
        let [dx, dy] = def.dir!;
        for (let i = 0; i < (sc.rot ?? 0); i++) [dx, dy] = [-dy, dx];
        const zt = z + 0.06 * scale;
        const pt = (along: number, across: number) => this.P(x + (dx * along - dy * across) * scale, y + (dy * along + dx * across) * scale, zt);
        const pts = [pt(0.32, 0), pt(0.02, 0.24), pt(0.02, 0.09), pt(-0.3, 0.09), pt(-0.3, -0.09), pt(0.02, -0.09), pt(0.02, -0.24)];
        c.beginPath();
        pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
        c.closePath();
        c.fillStyle = PANEL;
        c.fill();
        c.strokeStyle = INK;
        c.lineWidth = Math.max(1, this.lw * 0.8);
        c.stroke();
        break;
      }
      case 'rock':
        // a low stone with a smaller one beside it
        b(-0.06, -0.04, 0, 0.5, 0.42, 0.3, def.colour);
        b(0.2, 0.14, 0, 0.26, 0.26, 0.18, def.colour);
        break;
      case 'bush':
        b(0, 0, 0, 0.62, 0.62, 0.42, def.colour);
        b(0.04, 0.04, 0.42, 0.36, 0.36, 0.2, def.colour);
        break;
      case 'reeds':
        // thin stalks with brown heads
        for (const [dx, dy, h] of [[-0.18, -0.1, 0.5], [0.12, -0.16, 0.6], [0.16, 0.18, 0.44]]) {
          b(dx, dy, 0, 0.05, 0.05, h, def.colour, false);
          b(dx, dy, h, 0.08, 0.08, 0.14, '#5a3a1c', false);
        }
        break;
      case 'chest':
        if (name === 'chest-open') b(0, -0.2, 0.32, 0.6, 0.06, 0.34, def.colour); // the lid stands open behind
        b(0, 0, 0, 0.6, 0.42, 0.32, def.colour);
        if (name === 'chest') {
          b(0, 0, 0.32, 0.6, 0.42, 0.12, def.colour); // the lid
          b(0, 0.21, 0.2, 0.1, 0.02, 0.14, '#fac775', false); // the clasp
        }
        break;
      case 'board':
        b(-0.32, 0, 0, 0.1, 0.1, 1.3, def.colour);
        b(0.32, 0, 0, 0.1, 0.1, 1.3, def.colour);
        b(0, 0, 0.7, 0.86, 0.12, 0.75, def.colour);
        b(-0.18, 0.08, 0.85, 0.22, 0.03, 0.3, PANEL);
        b(0.16, 0.08, 0.95, 0.22, 0.03, 0.34, PANEL);
        break;
      default:
        b(0, 0, 0, 0.6, 0.6, def.height ?? 0.6, def.colour);
    }
    if (def.rare) {
      // the white sparkle that marks a rare item
      const [sx, sy] = this.P(x + 0.15 * scale, y - 0.15 * scale, z + (def.height ?? 0.6) * scale + 0.1);
      sparkle(c, sx, sy, Math.max(4, this.tw * 0.14 * scale));
    }
  }

  plotEdge(c: CanvasRenderingContext2D, is: Island, p: { x: number; y: number; owner?: unknown }, k: number) {
    // a little inside the plot: on the tile edges it would vanish into the ink outlines of the grid
    const S = LIMITS.plotSize, lo = -0.5 + 0.12, hi = S - 0.5 - 0.12;
    const corners: XY[] = [[p.x + lo, p.y + lo], [p.x + hi, p.y + lo], [p.x + hi, p.y + hi], [p.x + lo, p.y + hi]];
    const z = plotZ(is, p);
    c.save();
    c.strokeStyle = INK;
    c.lineWidth = 1.5;
    if (p.owner) {
      // a claimed plot: a thin dashed line all round, drawn in over 600 ms when claimed
      c.setLineDash([6, 5]);
      c.beginPath();
      const total = 4 * k;
      for (let i = 0; i < 4 && i < total; i++) {
        const a = corners[i], b = corners[(i + 1) % 4];
        const part = Math.min(1, total - i);
        const [ax, ay] = this.P(a[0], a[1], z);
        const [bx, by] = this.P(a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part, z);
        c.moveTo(ax, ay);
        c.lineTo(bx, by);
      }
      c.stroke();
    } else {
      // where a home could go: corner marks, so it shows without relying on colour
      c.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = corners[i], prev = corners[(i + 3) % 4], next = corners[(i + 1) % 4];
        for (const o of [prev, next]) {
          const [ax, ay] = this.P(a[0], a[1], z);
          const [bx, by] = this.P(a[0] + (o[0] - a[0]) * 0.15, a[1] + (o[1] - a[1]) * 0.15, z);
          c.moveTo(ax, ay);
          c.lineTo(bx, by);
        }
      }
      c.stroke();
    }
    c.restore();
  }

  drawMoving(sc: Scene) {
    const { ctx: c } = this;
    const is = sc.island;
    const now = sc.now;

    this.bow(c, sc);
    if (sc.ring) this.ringAt(c, is, sc.ring.x, sc.ring.y, sc.ring.bad, sc.ring.z, sc.ring.air);
    if (sc.crossed && sc.crossed.until > now) this.ringAt(c, is, sc.crossed.x, sc.crossed.y, true, sc.crossed.z);
    if (sc.freed) {
      // a plot given up or freed: its dashed edge runs back the way it was drawn, faster, 300 ms
      const t = now - sc.freed.t0;
      const p = { x: sc.freed.x, y: sc.freed.y, owner: true };
      if (sc.reduced && t < 150) {
        c.save();
        c.globalAlpha = 1 - t / 150;
        this.plotEdge(c, is, p, 1);
        c.restore();
      } else if (!sc.reduced && t < 300) this.plotEdge(c, is, p, 1 - t / 300);
    }
    if (sc.site) {
      // where I could make a home: the plot ground, faint, so the square shows before it is mine
      // ponytail: drawn over the cached terrain, so a hill in front of the square gets tinted too; redraw those columns if it shows
      const S = LIMITS.plotSize, { x, y } = sc.site, k = sc.siteIn ?? 1;
      c.save();
      c.globalAlpha = 0.6 * k;
      this.face(c, [[x - 0.5, y - 0.5], [x + S - 0.5, y - 0.5], [x + S - 0.5, y + S - 0.5], [x - 0.5, y + S - 0.5]], plotZ(is, sc.site), this.tint(PLOT_GROUND), false);
      c.globalAlpha = k;
      this.plotEdge(c, is, sc.site, 1);
      c.restore();
    }
    if (sc.todo) {
      // a patch that nearly could be a home: its corners, and a dashed ring on each tile still to make flat, empty grass
      this.plotEdge(c, is, sc.todo.at, 1);
      c.save();
      c.setLineDash([4, 3]);
      c.strokeStyle = INK;
      c.lineWidth = 1.5;
      for (const [x, y] of sc.todo.work) {
        const t = at(is, x, y);
        const z = !t ? 0 : isWater(t) ? Z_SURFACE : run(t);
        c.beginPath();
        for (const [u, v] of [[-0.32, -0.32], [0.32, -0.32], [0.32, 0.32], [-0.32, 0.32]]) c.lineTo(...this.P(x + u, y + v, z));
        c.closePath();
        c.stroke();
      }
      c.restore();
    }
    if (sc.claim && now - sc.claim.t0 < 600 && is.plots[sc.claim.plot]) {
      this.plotEdge(c, is, is.plots[sc.claim.plot], sc.reduced ? 1 : clamp01((now - sc.claim.t0) / 600));
    }

    // things that move, with their depth
    type Thing = { d: number; draw: () => void };
    const things: Thing[] = [];
    const present = new Set(sc.players.map((p) => p.v.fp));
    for (const p of sc.players) {
      // up on a roof, someone goes over the overhang they stand on, which is drawn again over whoever is under it
      const t = at(is, Math.round(p.fx), Math.round(p.fy));
      const aloft = !!t && !isWater(t) && p.fz > height(t) + 0.6;
      things.push({ d: p.fx + p.fy + (aloft ? 0.7 : 0.01), draw: () => this.character(c, is, p, now, sc.reduced) });
      const kind = sc.pets.get(p.v.fp);
      if (p.pet && kind) {
        const pet = p.pet;
        const sit = !!pet.sit && pet.x === pet.tx && pet.y === pet.ty;
        things.push({ d: pet.x + pet.y, draw: () => this.pet(c, is, pet.x, pet.y, now, false, pet.hopT0, sc.reduced, kind, sit) });
      }
    }
    for (const plot of is.plots) {
      if (!plot.pet || !plot.owner || present.has(plot.owner.fp)) continue;
      const x = plot.x + 2, y = plot.y + 2;
      things.push({ d: x + y, draw: () => this.pet(c, is, x, y, now, true, -1e9, sc.reduced, plot.pet!) });
    }
    for (const a of sc.anims) {
      const k = (now - a.t0) / (a.kind === 'place' ? 120 : 100);
      if (k >= 1) continue;
      things.push({
        d: a.x + a.y,
        draw: () => {
          c.save();
          const def = block(a.thing);
          // it moves about where it is drawn: a bridge's deck stands above the water, a laid path's face lies on the ground
          const [sx, sy] = this.P(a.x, a.y, a.thing === 'bridge' && !a.flat ? bridgeTop(is, a.x, a.y) : a.z);
          let s = 1, drop = 0, alpha = 1;
          if (sc.reduced) alpha = a.kind === 'place' ? k : 1 - k;
          else if (a.kind === 'place') { s = 1.06 - 0.06 * easeOut(k); drop = a.flat ? 0 : -4 * (1 - easeOut(k)); } // laid into the ground: no drop
          else { s = 1 - 0.1 * easeOut(k); alpha = 1 - k; }
          c.globalAlpha = alpha;
          c.translate(sx, sy + drop);
          c.scale(s, s);
          c.translate(-sx, -sy);
          if (def && a.flat) {
            const corners: XY[] = [[a.x - 0.5, a.y - 0.5], [a.x + 0.5, a.y - 0.5], [a.x + 0.5, a.y + 0.5], [a.x - 0.5, a.y + 0.5]];
            const colour = a.thing === 'grass' && plotAt(is, a.x, a.y) >= 0 ? PLOT_GROUND : def.colour;
            this.face(c, corners, a.z, this.tint(colour), this.outlines);
            if (def.pattern && this.tw >= 24) this.pattern(c, def.pattern, a.x, a.y, a.z, sc);
          } else if (def?.onWater) this.deck(c, sc, a.x, a.y);
          else if (def) {
            this.box(c, a.x, a.y, a.z, 1, 1, 1, def.colour, { outline: this.outlines, tint: true });
            if (a.thing === 'window') this.windows(c, a.x, a.y, a.z);
          } else this.item(c, sc, a.thing, a.x, a.y, a.z);
          c.restore();
        },
      });
    }

    // columns in front of a moving thing are drawn again over it; in front of me they turn see-through
    // keyed by tile index; an overhang over someone's own tile is keyed -1 - index, and drawn from its level up
    const redraw = new Map<number, { mine: boolean; clip: [number, number, number, number][]; from?: number }>();
    const meKey = sc.me ? sc.me.v.id : '';
    for (const p of sc.players) {
      const [px, py] = this.P(p.fx, p.fy, p.fz);
      const pTop = py - 1.9 * this.bh - 4, pL = px - this.tw * 0.25 - 2, pR = px + this.tw * 0.25 + 2;
      const rect: [number, number, number, number] = [pL, pTop - 10, pR - pL, py + this.th * 0.3 - pTop + 10];
      const bx = Math.round(p.fx), by = Math.round(p.fy);
      let hides = false;
      // a column k steps in front covers someone when it is taller than about 1.7 × k, so towers far off count too
      for (let k = 1; k <= is.w; k++) {
        for (const [x, y] of [[bx + k, by + k], [bx + k, by + k - 1], [bx + k - 1, by + k], [bx + k, by + k - 2], [bx + k - 2, by + k]] as XY[]) {
          const t = at(is, x, y);
          if (!t || isWater(t)) continue;
          if (x + y <= p.fx + p.fy + 0.01) continue;
          const [cx, cy] = this.P(x, y, 0);
          const itemH = t.i ? (item(t.i)?.height ?? 0.3) : 0;
          const up = run(t) < t.b.length ? t.b.length : height(t); // up to its highest block, over an overhang too
          const top = cy - Math.max(up, height(t) + itemH) * this.bh - this.th / 2;
          if (cx + this.tw / 2 < pL || cx - this.tw / 2 > pR || top > py || cy + this.th < pTop) continue;
          // flowers and low items do not count as hiding someone
          if (up <= Math.round(p.fz) && (!t.i || itemH < 0.9)) continue;
          const idx = y * is.w + x;
          const r = redraw.get(idx) ?? { mine: false, clip: [] };
          r.clip.push(rect);
          if (p.v.id === meKey) { r.mine = true; hides = true; }
          redraw.set(idx, r);
        }
      }
      // an overhang over someone's own tile hangs in front of their head; not one they stand on, up on a roof
      const own = at(is, bx, by);
      if (own && run(own) < own.b.length) {
        let k0 = Math.max(run(own), Math.round(p.fz));
        while (own.b[k0] === AIR) k0++;
        if (k0 < own.b.length && this.P(bx, by, k0)[1] + this.th / 2 > pTop) {
          const key = -1 - (by * is.w + bx);
          const r = redraw.get(key) ?? { mine: false, clip: [], from: k0 };
          r.clip.push(rect);
          if (p.v.id === meKey) { r.mine = true; hides = true; }
          redraw.set(key, r);
        }
      }
      if (p.v.id === meKey) retarget(p.hidden, hides ? 1 : 0, now, sc.reduced ? 1 : 150);
    }
    const seeThrough = sc.me ? 1 - 0.6 * tween(sc.me.hidden, now) : 1;
    // redrawn only inside the outline of who they hide, so their buried lower sides stay buried
    for (const [key, r] of redraw) {
      const idx = key < 0 ? -1 - key : key;
      const x = idx % is.w, y = (idx / is.w) | 0;
      things.push({
        d: x + y + (r.from ? 0.6 : 0), // an overhang goes over whoever is under it, even halfway through a step
        draw: () => {
          c.save();
          c.beginPath();
          for (const [rx, ry, rw, rh] of r.clip) c.rect(rx, ry, rw, rh);
          c.clip();
          this.column(c, sc, x, y, { alpha: r.mine ? seeThrough : 1, from: r.from });
          c.restore();
        },
      });
    }
    things.sort((a, b) => a.d - b.d);
    for (const t of things) t.draw();
    // after a fall: over whatever stands in front, like the names
    for (const p of sc.players) if (p.land && now >= p.land.t0) this.landed(c, p, now - p.land.t0, sc.reduced);

    this.flies(c, sc);
    this.fall(c, sc);
    this.effects(c, sc);
    if (sc.names !== false) this.labels(c, sc);
  }

  /** A ring on a tile at height z (its ground by default). `air`: a whole box, where a block would go in the air. */
  ringAt(c: CanvasRenderingContext2D, is: Island, x: number, y: number, bad: boolean, zAt?: number, air = false) {
    const t = at(is, x, y);
    if (!t) return;
    const z = isWater(t) ? Z_SURFACE : zAt ?? height(t);
    const corners: XY[] = [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]];
    const pts = corners.map(([a, b]) => this.P(a, b, z));
    const lines: [XY[], boolean][] = [[pts, true]];
    if (air) {
      const up = corners.map(([a, b]) => this.P(a, b, z + 1));
      lines.push([up, true], [[pts[1], up[1]], false], [[pts[2], up[2]], false], [[pts[3], up[3]], false]);
    }
    // a double ring, ink outside and white inside, stays visible on every colour
    for (const [w, colour] of [[5, INK], [2, '#ffffff']] as const) {
      c.beginPath();
      for (const [ps, closed] of lines) {
        ps.forEach(([sx, sy], i) => (i ? c.lineTo(sx, sy) : c.moveTo(sx, sy)));
        if (closed) c.closePath();
      }
      c.strokeStyle = colour;
      c.lineWidth = w;
      c.stroke();
    }
    if (bad) {
      // a crossed outline where something is not allowed, instead of a red tint
      c.beginPath();
      c.moveTo(...pts[0]);
      c.lineTo(...pts[2]);
      c.moveTo(...pts[1]);
      c.lineTo(...pts[3]);
      c.strokeStyle = INK;
      c.lineWidth = 4;
      c.stroke();
      c.strokeStyle = '#ffffff';
      c.lineWidth = 1.5;
      c.stroke();
    }
  }

  /**
   * How someone sits. On a seat: back in it, facing out. On the ground: towards a campfire beside them, else out at a ledge
   * or the water beside them with the legs over the edge, else the way they last walked. Only the two sides that face the
   * viewer can be faced: a character is drawn from the front.
   */
  sitPose(is: Island, p: RP): { f: 1 | -1; edge: number; drop: number; back: number } {
    const tx = Math.round(p.fx), ty = Math.round(p.fy), t = at(is, tx, ty);
    if (t?.i && item(t.i)?.seat) return { f: -1, edge: 0, drop: p.fz - Math.floor(p.fz + 1e-6), back: 0.06 };
    const z = Math.round(p.fz);
    const order: (1 | -1)[] = p.facing === 1 ? [1, -1] : [-1, 1];
    const next = (f: 1 | -1) => (f === 1 ? at(is, tx + 1, ty) : at(is, tx, ty + 1));
    for (const f of order) if (item(next(f)?.i ?? '')?.shape === 'campfire') return { f, edge: 0, drop: 0, back: 0 };
    for (const f of order) {
      const n = next(f);
      let below: number;
      if (!n || isWater(n)) below = z - Z_SURFACE;
      else {
        if (n.b[z] && n.b[z] !== AIR) continue; // a wall there: no room for the legs
        let k = z - 1;
        while (k >= 0 && (!n.b[k] || n.b[k] === AIR)) k--;
        below = z - (k + 1);
      }
      if (below >= 0.25) return { f, edge: 0.22, drop: Math.min(0.45, below), back: 0 };
    }
    return { f: order[0], edge: 0, drop: 0, back: 0 };
  }

  character(c: CanvasRenderingContext2D, is: Island, p: RP, now: number, reduced: boolean) {
    const v = p.v;
    c.save();
    let lift = 0;
    let alpha = 1;
    const jk = (now - p.joinT0) / 300;
    if (jk < 1) {
      if (reduced) alpha = clamp01(jk);
      else lift = 8 * (1 - easeOut(jk));
    }
    if (p.leaveT0 !== null) alpha = 1 - clamp01((now - p.leaveT0) / 200);
    c.globalAlpha = alpha;
    let dx = 0;
    let hop = p.hop * 2;
    if (p.act?.kind === 'dance' && !reduced) {
      const ph = Math.floor((now - p.act.t0) / 300) % 2;
      dx = ph ? 0.08 : -0.08;
      hop += ph ? 2 : 0;
    } else if (p.act?.kind === 'wave' && now - p.act.t0 < 600) {
      // characters have no arms: a wave is two little hops in place, kept with reduced motion as it is the only sign of it
      hop += Math.floor((now - p.act.t0) / 150) % 2 ? 0 : 3;
    }
    const wet = p.fz < Z_SURFACE;
    if (wet) {
      // in the water: a ring round the swimmer, and only what is above the surface shows; a slow bob instead of hops
      this.ripple(c, p.fx, p.fy, now, reduced, false);
      this.waterline(c, p.fx, p.fy, 0.26);
      hop = reduced ? 0 : Math.floor(now / TICK) % 2; // in step with the waves
    }
    if (this.sun && !wet) this.figureShadow(c, is, p.fx, p.fy, p.fz, v.sit && !p.path.length ? 1.27 : 1.67);
    c.translate(0, -lift - hop);
    // sitting: a shorter body, so the head sits low on the seat, and back in it; it settles once the walk there is done
    retarget(p.seat, v.sit && !p.path.length ? 1 : 0, now, reduced ? 1 : 150);
    const sit = tween(p.seat, now);
    const pose = sit > 0 ? this.sitPose(is, p) : null;
    const out = pose ? (pose.edge - pose.back) * sit : 0; // out to the edge, or back into the seat
    const x = p.fx + dx + (pose?.f === 1 ? out : 0), y = p.fy - dx + (pose?.f === -1 ? out : 0), z = p.fz;
    const colour = v.colour === 'white' ? '#ffffff' : COLOURS.find((k) => k.name === v.colour)?.hex ?? '#8f88e6'; // white: a villager
    const skin = SKIN_TONES[v.skin] ?? SKIN_TONES[0];
    const ol = this.tw >= 12;
    // landing from a fall: squashed flat and wide for a moment, then a springy bounce back up
    const since = p.land ? now - p.land.t0 : Infinity;
    const up = Math.max(0, since - 110);
    const sq = !reduced && since >= 0 && since < 500 ? 1 - 0.45 * Math.exp(-up / 90) * Math.cos(up / 45) : 1;
    const ws = 1 + (1 - sq) * 0.6;
    const bed = sit > 0.5 ? at(is, Math.round(p.fx), Math.round(p.fy))?.i : undefined;
    if (bed && item(bed)?.shape === 'bed') {
      // lying in bed: the head on the pillow, the rest a bump under the blanket, eyes shut. Back to front, as the bed is drawn
      // the head is as wide as when standing, so it reads as the same character; with the body it fills most of the bed
      const [fx, fy] = this.foot, along = (u: number): XY => [p.fx + u * fx, p.fy + u * fy];
      const headZ = z + 0.02, hs = 0.42, hl = 0.4, hh = 0.32;
      const head = () => {
        this.box(c, ...along(-0.17), headZ, fx ? hl : hs, fx ? hs : hl, hh, skin, { outline: ol, shades: [0.92, 0.84] });
        c.strokeStyle = v.skin <= 2 ? INK : PANEL;
        c.lineWidth = 1.5;
        for (const k of [-0.1, 0.1]) {
          const [ex, ey] = along(-0.08), [a, b] = [-fy * k, fx * k], d = 0.045;
          const [ax, ay] = this.P(ex + a - fy * d, ey + b + fx * d, headZ + hh), [bx, by] = this.P(ex + a + fy * d, ey + b - fx * d, headZ + hh);
          c.beginPath();
          c.moveTo(ax, ay);
          c.lineTo(bx, by);
          c.stroke();
        }
      };
      const bump = () => this.box(c, ...along(0.2), z, fx ? 0.34 : 0.46, fx ? 0.46 : 0.34, 0.18, item(bed)!.colour, { outline: ol, tint: true });
      if (fx + fy > 0) { head(); bump(); } else { bump(); head(); }
      c.restore();
      return;
    }
    const facing = sit > 0.5 && pose ? pose.f : p.facing;
    const body = (0.95 - SIT_DROP * sit) * sq, head = 0.72 * sq;
    this.box(c, x, y, z, 0.32 * ws, 0.32 * ws, body, colour, { outline: ol });
    if (sit > 0.5 && pose) {
      // the lap the way it faces, then the shins down the seat's front, over the edge, or flat on the ground as feet
      const legs = shade(colour, 0.8), { drop } = pose, f1 = pose.f === 1;
      this.box(c, x + (f1 ? 0.17 : 0), y + (f1 ? 0 : 0.17), z, 0.3, 0.3, 0.14, legs, { outline: ol });
      this.box(c, x + (f1 ? 0.35 : 0), y + (f1 ? 0 : 0.35), z - drop, f1 ? 0.1 : 0.3, f1 ? 0.3 : 0.1, drop + 0.08, legs, { outline: ol });
    }
    if (v.hat === 'scarf') this.box(c, x, y, z + body - 0.16, 0.48, 0.48, 0.16, '#ee7b6a', { outline: ol }); // a villager's scarf, wider than the head
    this.box(c, x, y, z + body, 0.42 * ws, 0.42 * ws, head, skin, { outline: ol, shades: [0.92, 0.84] });
    // face on the side the character faces; eyes blink every few seconds, go wide in a fall and cross after a big one
    const blink = (now + hash(v.id.length, v.name.length) * 13) % 4200 < 130;
    const eye = v.skin <= 2 ? INK : PANEL;
    const fz = z + body + 0.42 * sq;
    const dazed = !!p.land && p.land.h >= 2 && since >= 0 && since < 900;
    for (const off of [-0.1, 0.1]) {
      const [ex, ey] = facing === 1 ? this.P(x + 0.21 * ws, y + off, fz) : this.P(x + off, y + 0.21 * ws, fz);
      c.fillStyle = c.strokeStyle = eye;
      if (dazed) {
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(ex - 2, ey - 3);
        c.lineTo(ex + 2, ey + 1);
        c.moveTo(ex + 2, ey - 3);
        c.lineTo(ex - 2, ey + 1);
        c.stroke();
      } else if (p.fallK >= 0) c.fillRect(ex - 2, ey - 3.5, 4, 6);
      else if (blink) c.fillRect(ex - 2, ey, 4, 1.5);
      else c.fillRect(ex - 1.5, ey - 2.5, 3, 4);
    }
    const hz = z + body + head + (v.hat === 'scarf' ? 0 : p.hatLift); // a hat flies off in a fall
    if (v.hat === 'cap') {
      this.box(c, x, y, hz, 0.44, 0.44, 0.14, colour, { outline: ol });
      if (facing === 1) this.box(c, x + 0.3, y, hz, 0.18, 0.36, 0.05, colour, { outline: ol });
      else this.box(c, x, y + 0.3, hz, 0.36, 0.18, 0.05, colour, { outline: ol });
    } else if (v.hat === 'straw') {
      this.box(c, x, y, hz, 0.7, 0.7, 0.05, '#fac775', { outline: ol });
      this.box(c, x, y, hz + 0.05, 0.4, 0.4, 0.18, '#fac775', { outline: ol });
    } else if (v.hat === 'beanie') {
      this.box(c, x, y, hz - 0.12, 0.46, 0.46, 0.3, colour, { outline: ol });
      this.box(c, x, y, hz + 0.18, 0.12, 0.12, 0.08, PANEL, { outline: ol });
    }
    c.restore();
    if (wet) {
      this.ripple(c, p.fx, p.fy, now, reduced, true);
      const k = (now - p.splashT0) / 350;
      if (k < 1 && !reduced) {
        // stepping in: four drops fly up and fall back
        const [sx, sy] = this.P(p.fx, p.fy, Z_SURFACE);
        c.fillStyle = PANEL;
        for (const a of [-2.4, -1.9, -1.2, -0.7]) {
          const r = this.tw * (0.18 + 0.22 * k);
          c.fillRect(sx + Math.cos(a) * r - 1.5, sy + Math.sin(a) * r * 0.5 - this.tw * 0.35 * Math.sin(Math.PI * k) - 1.5, 3, 3);
        }
      }
    }
  }

  /**
   * After a fall: puffs of dust out from the feet as they land, and after a fall of two levels or more, stars circling
   * the head while they come to. With reduced motion the stars stand still, and there is no dust.
   */
  landed(c: CanvasRenderingContext2D, p: RP, since: number, reduced: boolean) {
    const k = since / 350;
    if (k < 1 && !reduced && p.fz >= Z_SURFACE) {
      const [sx, sy] = this.P(p.fx, p.fy, p.fz);
      c.fillStyle = PANEL;
      c.strokeStyle = INK;
      c.lineWidth = 1;
      for (const a of [0.4, 2.7, 3.6, 5.9]) {
        const r = this.tw * (0.2 + 0.25 * easeOut(k)), s = 5 * (1 - k);
        c.globalAlpha = 1 - k;
        c.fillRect(sx + Math.cos(a) * r - s / 2, sy + Math.sin(a) * r * 0.5 - s / 2 - 2, s, s);
        c.strokeRect(sx + Math.cos(a) * r - s / 2, sy + Math.sin(a) * r * 0.5 - s / 2 - 2, s, s);
      }
      c.globalAlpha = 1;
    }
    if (p.land!.h < 2 || since > 1600) return;
    const top = p.fz + 0.95 - SIT_DROP * tween(p.seat, since + p.land!.t0) + 0.72;
    const [hx, hy] = this.P(p.fx, p.fy, top);
    c.globalAlpha = Math.min(1, (1600 - since) / 300);
    for (let i = 0; i < 3; i++) {
      const a = (reduced ? 0 : since / 180) + (i * 2 * Math.PI) / 3;
      star(c, hx + Math.cos(a) * this.tw * 0.3, hy + Math.sin(a) * this.tw * 0.1, Math.max(5, this.tw * 0.09));
    }
    c.globalAlpha = 1;
  }

  /** Clips to what is above the water's surface around (x, y): the surface cuts a square body of half-width h. */
  waterline(c: CanvasRenderingContext2D, x: number, y: number, h: number) {
    const [lx, ly] = this.P(x - h, y + h, Z_SURFACE), [fx, fy] = this.P(x + h, y + h, Z_SURFACE), [rx, ry] = this.P(x + h, y - h, Z_SURFACE);
    c.beginPath();
    c.moveTo(lx - this.tw, -1e5);
    c.lineTo(rx + this.tw, -1e5);
    c.lineTo(rx + this.tw, ry);
    c.lineTo(rx, ry);
    c.lineTo(fx, fy);
    c.lineTo(lx, ly);
    c.lineTo(lx - this.tw, ly);
    c.closePath();
    c.clip();
  }

  /** The rings on the water round a swimmer: the back half before it is drawn, the front half after. */
  ripple(c: CanvasRenderingContext2D, x: number, y: number, now: number, reduced: boolean, front: boolean, r0 = 0.3) {
    const [sx, sy] = this.P(x, y, Z_SURFACE);
    const ring = (r: number, alpha: number) => {
      c.globalAlpha = alpha;
      c.beginPath();
      c.ellipse(sx, sy, r * this.tw * 0.707, r * this.tw * 0.354, 0, front ? 0 : Math.PI, front ? Math.PI : 2 * Math.PI);
      c.stroke();
    };
    c.save();
    c.strokeStyle = PANEL;
    c.lineWidth = Math.max(1, this.lw);
    ring(r0, 0.9);
    if (!reduced) {
      // a wider ring spreads out and fades, every 1.6 seconds
      const k = (now % 1600) / 1600;
      ring(r0 + 0.25 * k, 0.7 * (1 - k));
    }
    c.restore();
  }

  pet(c: CanvasRenderingContext2D, is: Island, x: number, y: number, now: number, asleep: boolean, hopT0: number, reduced: boolean, pet: Pet, sit = false) {
    const wet = swimming(is, Math.round(x), Math.round(y));
    const z = wet ? Z_SURFACE - 0.12 : zAt(is, Math.round(x), Math.round(y)); // a swimming dog keeps its head up
    const colour = PET_COLOURS.find((k) => k.name === pet.colour)?.hex ?? '#f2ae45';
    const b = (dx: number, dy: number, dz: number, w: number, d: number, h: number, col = colour) => this.box(c, x + dx, y + dy, z + dz, w, d, h, col);
    if (wet) this.ripple(c, x, y, now, reduced, false, 0.24);
    c.save();
    if (wet) this.waterline(c, x, y, 0.24);
    const hk = (now - hopT0) / 400;
    if (hk < 1 && !reduced) c.translate(0, -6 * Math.sin(Math.PI * hk));
    const wag = !asleep && !reduced && Math.floor(now / 250) % 2 ? 0.05 : -0.05;
    if (sit) {
      // sitting up on its haunches: the body upright and the head above it, the tail on the seat
      if (pet.kind !== 'cat') b(-0.16, pet.kind === 'dog' ? wag : 0, 0.02, 0.09, 0.07, 0.07, pet.kind === 'bunny' ? (pet.colour === 'white' ? PANEL : '#ffffff') : colour);
      b(-0.02, 0, 0, 0.21, 0.2, 0.28);
      if (pet.kind === 'cat') b(-0.02, 0.13, 0, 0.24, 0.05, 0.05); // curled round its feet
      b(0.08, 0, 0.26, 0.18, 0.18, 0.17);
      if (pet.kind === 'cat') for (const e of [-0.05, 0.05]) b(0.1, e, 0.43, 0.05, 0.05, 0.07);
      if (pet.kind === 'bunny') for (const e of [-0.04, 0.04]) b(0.06, e, 0.43, 0.04, 0.05, 0.2);
    } else if (pet.kind === 'cat') {
      b(-0.2, wag, 0.12, 0.05, 0.05, 0.26); // tail up
      b(0, 0, 0, 0.3, 0.18, 0.2);
      b(0.16, 0, 0.14, 0.18, 0.18, 0.16);
      b(0.18, -0.05, 0.3, 0.05, 0.05, 0.07);
      b(0.18, 0.05, 0.3, 0.05, 0.05, 0.07);
    } else if (pet.kind === 'bunny') {
      b(-0.16, 0, 0.08, 0.09, 0.09, 0.09, pet.colour === 'white' ? PANEL : '#ffffff'); // round tail
      b(0, 0, 0, 0.26, 0.22, 0.22);
      b(0.14, 0, 0.16, 0.17, 0.17, 0.17);
      b(0.12, -0.04, 0.33, 0.04, 0.05, 0.2);
      b(0.12, 0.04, 0.33, 0.04, 0.05, 0.2);
    } else {
      b(0, 0, 0, 0.3, 0.2, 0.22);
      b(0.16, 0, 0.15, 0.2, 0.2, 0.18);
      b(-0.19, wag, 0.18, 0.08, 0.05, 0.12);
    }
    if (pet.wish && !asleep) {
      // a thought bubble with the wish in a word
      const word = WISHES.find((w) => w.id === pet.wish)?.short ?? '';
      const [sx, sy] = this.P(x, y, z + 0.7);
      c.font = `600 12px ${FONT}`;
      const w = c.measureText(word).width + 14;
      const top = sy - 34 - (reduced ? 0 : Math.sin(now / 600) * 2);
      c.fillStyle = PANEL;
      c.strokeStyle = INK;
      c.lineWidth = 1.5;
      for (const [r, dy] of [[2.5, -6], [3.5, -13]] as const) {
        c.beginPath();
        c.arc(sx + 4, sy + dy, r, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
      c.beginPath();
      c.roundRect(sx - w / 2, top, w, 20, 10);
      c.fill();
      c.stroke();
      c.fillStyle = INK;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(word, sx, top + 10.5);
    }
    if (asleep) {
      const [sx, sy] = this.P(x, y, z + 0.6);
      const f = reduced ? 0 : (now % 2000) / 2000;
      c.globalAlpha = reduced ? 1 : 1 - f;
      c.fillStyle = INK;
      c.font = `600 14px ${FONT}`;
      c.fillText('z', sx + 4, sy - f * 12);
    }
    c.restore();
    if (wet) this.ripple(c, x, y, now, reduced, true, 0.24);
  }

  effects(c: CanvasRenderingContext2D, sc: Scene) {
    const now = sc.now;
    const board = sc.island.tiles.findIndex((t) => t.i === 'board');
    const [bx, by] = [board % sc.island.w, (board / sc.island.w) | 0];
    if (sc.burst && board >= 0) {
      const k = (now - sc.burst.t0) / (sc.reduced ? 1500 : 900);
      if (k < 1) {
        const [sx, sy] = this.P(bx, by, height(at(sc.island, bx, by)!) + 2);
        if (sc.reduced) {
          star(c, sx, sy, 14);
        } else {
          const colours = ['#8fcf5a', '#f7e6b0', '#d49a5c', '#ee7b6a', '#4a9fd8', '#fac775'];
          for (let i = 0; i < 18; i++) {
            const a = (i / 18) * Math.PI * 2;
            const sp = 60 + (i % 4) * 25;
            const t = k * 0.9;
            const px = sx + Math.cos(a) * sp * t;
            const py = sy + Math.sin(a) * sp * t - 80 * t + 160 * t * t;
            c.globalAlpha = 1 - k;
            c.fillStyle = colours[i % colours.length];
            c.fillRect(px - 4, py - 4, 8, 8);
            c.strokeStyle = INK;
            c.lineWidth = 1.5;
            c.strokeRect(px - 4, py - 4, 8, 8);
          }
          c.globalAlpha = 1;
          if (k > 0.2) star(c, sx, sy - 20 * easeOut((k - 0.2) / 0.3), 12);
        }
      }
    }
    if (sc.hearts) {
      const p = sc.players.find((q) => q.v.id === sc.hearts!.id);
      const k = (now - sc.hearts.t0) / 900;
      if (p && k < 1) {
        const [sx, sy] = this.P(p.fx, p.fy, p.fz + 2);
        c.globalAlpha = 1 - k;
        for (let i = 0; i < 3; i++) heart(c, sx + (i - 1) * 14, sy - (sc.reduced ? 0 : 24 * k + i * 4), 6);
        c.globalAlpha = 1;
      }
    }
    if (sc.gift && sc.me) {
      // a rare item came to me: a gold sparkle rises over my head and fades, 600 ms in all
      const t = now - sc.gift.t0;
      if (t >= 0 && t < 600) {
        // just above my name label (its middle is 14 px over this point, and it is 22 px tall)
        const [sx, sy] = this.P(sc.me.fx, sc.me.fy, sc.me.fz + 1.9 - SIT_DROP * tween(sc.me.seat, now));
        const rise = sc.reduced ? 0 : 8 * easeOut(t / 600);
        const s = sc.reduced ? 1 : 0.95 + 0.05 * easeOut(t / 150);
        c.globalAlpha = Math.min(1, t / 150, (600 - t) / 200);
        sparkle(c, sx, sy - 14 - sc.me.hop * 2 - 11 - 12 - rise, 7 * s, '#ffd24d');
        c.globalAlpha = 1;
      }
    }
  }

  labels(c: CanvasRenderingContext2D, sc: Scene) {
    const now = sc.now;
    c.font = `600 14px ${FONT}`;
    type L = { p: RP; x: number; y: number; w: number; h: number };
    type R = { x: number; y: number; w: number; h: number };
    const list: L[] = [];
    for (const p of sc.players) {
      const [sx, sy] = this.P(p.fx, p.fy, p.fz + 1.9 - SIT_DROP * tween(p.seat, now));
      if (sx < -200 || sx > this.W + 200 || sy < -200 || sy > this.H + 200) continue;
      list.push({ p, x: sx, y: sy - 14 - p.hop * 2, w: c.measureText(p.v.name).width + 16, h: 22 });
    }
    const hit = (placed: R[], r: R) => placed.find((q) => Math.abs(q.x - r.x) < (q.w + r.w) / 2 && Math.abs(q.y - r.y) < (q.h + r.h) / 2);
    // labels that would overlap stack upward instead of covering each other
    list.sort((a, b) => b.y - a.y);
    const placed: R[] = [];
    const finalY = new Map<RP, number>();
    for (const l of list) {
      let y = l.y;
      for (let guard = 0; guard < 12; guard++) {
        const h = hit(placed, { x: l.x, y, w: l.w, h: l.h });
        if (!h) break;
        y = h.y - h.h / 2 - l.h / 2 - 2;
      }
      placed.push({ x: l.x, y, w: l.w, h: l.h });
      finalY.set(l.p, y);
      retarget(l.p.label, y - l.y, now, 150);
    }
    // each speech bubble stack sits over its label and moves up past labels and other stacks
    for (const l of list) {
      const size = this.stack(c, l.p, now);
      if (!size.h) { retarget(l.p.lift, 0, now, 1); continue; }
      const bottom = finalY.get(l.p)! - l.h / 2 - 6;
      let mid = bottom - size.h / 2;
      for (let guard = 0; guard < 12; guard++) {
        const h = hit(placed, { x: l.x, y: mid, w: size.w, h: size.h });
        if (!h) break;
        mid = h.y - h.h / 2 - size.h / 2 - 4;
      }
      placed.push({ x: l.x, y: mid, w: size.w, h: size.h });
      retarget(l.p.lift, bottom - size.h / 2 - mid, now, sc.reduced ? 1 : 200);
    }
    for (const l of list) {
      const p = l.p;
      const alpha = Math.min(clamp01((now - p.joinT0) / 150), p.leaveT0 !== null ? 1 - clamp01((now - p.leaveT0) / 200) : 1);
      c.globalAlpha = alpha;
      const y = l.y + tween(p.label, now);
      roundRect(c, l.x - l.w / 2, y - l.h / 2, l.w, l.h, 6, PANEL, INK, 1.5);
      c.fillStyle = INK;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `600 14px ${FONT}`;
      c.fillText(p.v.name, l.x, y + 1);
      if (p.v.idle) {
        c.font = `700 14px ${FONT}`;
        c.fillText('zzz', l.x + l.w / 2 + 16, y - 6);
      }
      this.bubbles(c, p, l.x, y - l.h / 2 - 6 - tween(p.lift, now), now, sc.reduced);
      c.globalAlpha = 1;
    }
  }

  bubbleFont = (b: Bubble) => `${b.mode === 'shout' ? '700' : b.mode === 'whisper' ? 'italic 400' : '400'} 16px ${FONT}`;

  /** Lines and size of a bubble, worked out once. */
  measure(c: CanvasRenderingContext2D, b: Bubble) {
    c.font = this.bubbleFont(b);
    b.lines ??= wrap(c, b.mode === 'whisper' ? `(whisper) ${b.text}` : b.text, 220);
    return { w: Math.max(...b.lines.map((l) => c.measureText(l).width)) + 20, h: b.lines.length * 20 + 12 };
  }

  /** The size of a player's bubble stack: the newest three lines and the typing bubble. */
  stack(c: CanvasRenderingContext2D, p: RP, now: number) {
    p.bubbles = p.bubbles.filter((b) => b.until > now);
    let w = 0, h = 0;
    for (const b of p.bubbles.slice(-3)) {
      const m = this.measure(c, b);
      w = Math.max(w, m.w);
      h += m.h + 6;
    }
    if (p.typing) { w = Math.max(w, 48); h += 30; }
    return { w, h: Math.max(0, h - 6) };
  }

  bubbles(c: CanvasRenderingContext2D, p: RP, x: number, bottom: number, now: number, reduced: boolean) {
    const items: (Bubble | 'typing')[] = [...p.bubbles.slice(-3)];
    if (p.typing) items.push('typing');
    let y = bottom;
    c.save();
    for (let i = items.length - 1; i >= 0; i--) {
      const b = items[i];
      if (b === 'typing') {
        roundRect(c, x - 24, y - 24, 48, 24, 10, '#ffffff', INK, 2);
        for (let d = 0; d < 3; d++) {
          const on = reduced || Math.floor(now / 300) % 3 === d;
          c.fillStyle = INK;
          c.globalAlpha = on ? 1 : 0.35;
          c.beginPath();
          c.arc(x - 10 + d * 10, y - 12, 3, 0, Math.PI * 2);
          c.fill();
          c.globalAlpha = 1;
        }
        y -= 30;
        continue;
      }
      const { w, h } = this.measure(c, b);
      // older bubbles slide up as new ones arrive
      retarget(b.off, y - bottom, now, reduced ? 1 : 200);
      const by = bottom + tween(b.off, now);
      const k = clamp01((now - b.t0) / 150);
      const fadeOut = clamp01((b.until - now) / 300);
      c.save();
      c.globalAlpha = Math.min(k, fadeOut);
      const s = reduced ? 1 : 0.95 + 0.05 * easeOut(k);
      c.translate(x, by);
      c.scale(s, s);
      c.translate(-x, -by);
      if (b.mode === 'whisper') c.setLineDash([4, 3]);
      roundRect(c, x - w / 2, by - h, w, h, 10, '#ffffff', INK, 2);
      c.setLineDash([]);
      c.fillStyle = INK;
      c.textAlign = 'center';
      c.textBaseline = 'top';
      c.font = this.bubbleFont(b);
      b.lines!.forEach((line, j) => c.fillText(line, x, by - h + 7 + j * 20));
      c.restore();
      y -= h + 6;
    }
    c.restore();
  }
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke: string, lw: number) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = stroke;
  c.lineWidth = lw;
  c.stroke();
}

function wrap(c: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (c.measureText(next).width <= max || !line) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  // a single very long word is cut so it cannot run off the bubble
  return lines.flatMap((l) => {
    if (c.measureText(l).width <= max) return [l];
    const parts: string[] = [];
    let cur = '';
    for (const ch of l) {
      if (c.measureText(cur + ch).width > max) {
        parts.push(cur);
        cur = ch;
      } else cur += ch;
    }
    return [...parts, cur];
  });
}

function star(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  c.fillStyle = '#fac775';
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 2;
  c.stroke();
}

/** A four-pointed white sparkle with an ink edge. */
function sparkle(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill = '#ffffff') {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const d = i % 2 ? r * 0.3 : r;
    c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 1.2;
  c.stroke();
}

function heart(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  c.moveTo(x, y + r);
  c.bezierCurveTo(x - r * 2, y - r * 0.5, x - r * 0.6, y - r * 1.8, x, y - r * 0.6);
  c.bezierCurveTo(x + r * 0.6, y - r * 1.8, x + r * 2, y - r * 0.5, x, y + r);
  c.fillStyle = '#ed93b1';
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 1.5;
  c.stroke();
}

/** Draws one block or item, or a character, into a small canvas for buttons and previews. */
export function drawIcon(canvas: HTMLCanvasElement, thing: string | { char: PlayerView }) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || Number(canvas.getAttribute('width')) || 40;
  const h = canvas.clientHeight || Number(canvas.getAttribute('height')) || 40;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const r = new Renderer(canvas);
  const c = r.ctx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const is: Island = { id: '', name: '', size: 'small', w: 1, tiles: [{ b: [] }], plots: [], progress: {}, unlocked: [], bags: {} };
  const sc = { island: is, now: 0, reduced: true } as Scene;
  if (typeof thing === 'string') {
    r.tw = Math.min(w, h) * 0.62;
    r.ox = w / 2;
    r.oy = h * 0.62;
    if (thing === WATER_THING) r.box(c, 0, 0, 0, 1, 1, 0.35, WATER);
    else if (block(thing)) {
      r.box(c, 0, 0, 0, 1, 1, 1, block(thing)!.colour);
      if (thing === 'window') r.windows(c, 0, 0, 0);
    }
    else {
      const shape = item(thing)?.shape;
      r.tw = Math.min(w, h) * (shape === 'tree' ? 0.5 : shape === 'flower' ? 1.9 : 0.9);
      r.oy = h * (shape === 'flower' ? 0.95 : 0.8);
      r.item(c, sc, thing, 0, 0, 0);
    }
  } else {
    r.tw = Math.min(w * 1.7, h * 0.85);
    r.ox = w / 2;
    r.oy = h * 0.88;
    const rp = newRP(thing.char, { ...is, tiles: [{ b: [] }] }, -1e9, false);
    rp.fz = 0;
    r.character(c, is, rp, 1000, true);
  }
}

/** Where a map's tiles go on its canvas: the island from above, turned `rot` quarter turns as the view is, as a diamond twice as wide as tall. */
export function mapMatrix(canvas: HTMLCanvasElement, w: number, rot = 0) {
  const k = canvas.width / (2 * w);
  let m = new DOMMatrix([k, k / 2, -k, k / 2, canvas.width / 2, (canvas.height - k * w) / 2]);
  for (let i = 0; i < rot; i++) m = m.multiply(new DOMMatrix([0, 1, -1, 0, w, 0])); // a quarter turn: (x, y) to (w - y, x)
  return m;
}

/** The tile under a point on a map, from a pointer event's client coordinates. */
export function mapTile(canvas: HTMLCanvasElement, w: number, rot: number, cx: number, cy: number): XY {
  const r = canvas.getBoundingClientRect();
  const p = mapMatrix(canvas, w, rot).inverse().transformPoint({ x: ((cx - r.left) * canvas.width) / r.width, y: ((cy - r.top) * canvas.height) / r.height });
  return [Math.floor(p.x), Math.floor(p.y)];
}

export interface MapMark { x: number; y: number; colour: string; me?: boolean }

/** The island from above, a pixel a tile: water, light where it is shallow enough to swim; ground by height; trees, homes, the board and chests. */
export function drawMap(canvas: HTMLCanvasElement, is: Island, marks: MapMark[] = [], rot = 0) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round((canvas.clientWidth || 320) * dpr);
  canvas.height = Math.round(canvas.width / 2);
  const w = is.w;
  const img = new ImageData(w, w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const t = at(is, x, y)!;
    const def = t.i ? item(t.i) : undefined;
    let col: string;
    if (isWater(t)) col = shallow(is, x, y) ? '#7cc0ea' : WATER;
    else if (t.i === 'chest' || t.i === 'chest-open') col = '#ffd24d';
    else if (t.i === 'board') col = INK;
    else if (def && def.shape !== 'flower' && def.shape !== 'reeds') col = def.shape === 'tree' || def.shape === 'bush' ? shade(def.colour, 0.8) : def.colour;
    else col = shade(block(t.b[t.b.length - 1])?.colour ?? WATER, 0.88 + 0.06 * Math.min(4, height(t))); // what is on top: a roof shows a home
    const i = (y * w + x) * 4;
    for (let k = 0; k < 3; k++) img.data[i + k] = parseInt(col.slice(1 + 2 * k, 3 + 2 * k), 16);
    img.data[i + 3] = 255;
  }
  const tiles = document.createElement('canvas');
  tiles.width = tiles.height = w;
  tiles.getContext('2d')!.putImageData(img, 0, 0);
  const c = canvas.getContext('2d')!;
  const m = mapMatrix(canvas, w, rot);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.setTransform(m);
  c.imageSmoothingEnabled = false;
  c.drawImage(tiles, 0, 0);
  // homes: a line round each claimed plot
  c.strokeStyle = INK;
  c.lineWidth = 0.35;
  for (const p of is.plots) if (p.owner) c.strokeRect(p.x, p.y, LIMITS.plotSize, LIMITS.plotSize);
  c.setTransform(1, 0, 0, 1, 0, 0);
  for (const mk of [...marks].sort((a, b) => Number(!!a.me) - Number(!!b.me))) {
    const p = m.transformPoint({ x: mk.x + 0.5, y: mk.y + 0.5 });
    c.beginPath();
    c.arc(p.x, p.y, (mk.me ? 5 : 3.5) * dpr, 0, Math.PI * 2);
    c.fillStyle = mk.colour;
    c.fill();
    c.lineWidth = 1.5 * dpr;
    c.strokeStyle = INK;
    c.stroke();
    if (mk.me) {
      // me: a white ring outside the dot, so it shows without relying on colour
      c.beginPath();
      c.arc(p.x, p.y, 8 * dpr, 0, Math.PI * 2);
      c.strokeStyle = '#ffffff';
      c.lineWidth = 2 * dpr;
      c.stroke();
    }
  }
}
