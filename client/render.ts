// Drawing. Terrain is kept as a ready-made picture (a cache a little larger than the screen) and
// redrawn only when a tile changes, the view moves past its margin, or a slow animation steps.
// Moving things (characters, pets, bubbles, effects) are drawn on top every frame, in depth order,
// with the columns in front of them drawn again so blocks still hide what stands behind them.

import { block, COLOURS, item, LIMITS, PET_COLOURS, SKIN_TONES, WATER as WATER_THING, WISHES } from '../shared/content.ts';
import { at, findPath, height, isWater, plotAt, walkable, wallLine, type Island, type Pet, type Plot } from '../shared/island.ts';
import { INK, night as nightTint, NIGHT_SIDES, PANEL, shade } from '../shared/palette.ts';
import type { PlayerView } from '../shared/protocol.ts';

export type XY = [number, number];
const WATER = '#4a9fd8';
const PLOT_GROUND = '#b9e58c';
const LEAVES = '#5cbf68';
const Z_WATER = -0.3; // the foot of the land
const Z_SURFACE = 0.7; // the water's surface, just under the grass, so a pond looks filled and not like a pit
const SEAT_Z = 0.3;
const STEP_MS = 120;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// ponytail: quintic ease-out stands in for cubic-bezier(0.23, 1, 0.32, 1); solve the bezier if the curve must match exactly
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

export interface RP {
  v: PlayerView;
  fx: number; fy: number; fz: number; hop: number;
  path: XY[];
  from: [number, number, number];
  stepT0: number;
  facing: 1 | -1;
  bubbles: Bubble[];
  typing: boolean;
  act: { kind: 'wave' | 'dance'; t0: number } | null;
  joinT0: number;
  leaveT0: number | null;
  label: Tween;
  lift: Tween; // bubble stacks move up to stay clear of other players' bubbles
  pet: { x: number; y: number; tx: number; ty: number; hopT0: number } | null;
  hidden: Tween;
}

export interface Anim { kind: 'place' | 'remove'; x: number; y: number; z: number; thing: string; t0: number }

export interface Scene {
  island: Island; // the grid on view: the island, or the room the player is in
  inside?: boolean; // a room: back walls and a dark backdrop instead of water
  enterT0?: number; // when the view last changed between island and room, for a short fade
  players: RP[];
  me?: RP;
  now: number;
  reduced: boolean;
  ring?: { x: number; y: number; bad: boolean } | null;
  crossed?: { x: number; y: number; until: number } | null;
  anims: Anim[];
  claim?: { plot: number; t0: number } | null;
  burst?: { t0: number } | null;
  hearts?: { id: string; t0: number } | null;
  joinT0: number;
  pets: Map<string, Pet>; // owners' fingerprints, and their pets
  night?: boolean; // the viewer's own evening: terrain and buildings tinted, windows and lanterns lit
  weather?: string | null; // clouds, fog and storms dim the land; rain and snow fall over it
  rot?: number; // quarter turns of the view: the grid comes already turned, but arrows point the island's way
}

/** What keeps its day colours at night, so it stands out: flowers, lanterns, game parts and rare items. */
const DAY_SHAPES = new Set(['flower', 'lantern', 'gate', 'switch', 'pad', 'arrow']);

const zAt = (is: Island, x: number, y: number) => {
  const t = at(is, x, y);
  if (!t) return 0;
  return isWater(t) ? Z_SURFACE : height(t) + (t.i && item(t.i)?.seat ? SEAT_Z : 0);
};

export function newRP(v: PlayerView, is: Island, now: number, joining: boolean): RP {
  const z = zAt(is, v.x, v.y);
  return {
    v, fx: v.x, fy: v.y, fz: z, hop: 0, path: [], from: [v.x, v.y, z], stepT0: now, facing: -1, bubbles: [], typing: false,
    act: null, joinT0: joining ? now : -1e9, leaveT0: null, label: { from: 0, to: 0, t0: 0, dur: 1 }, lift: { from: 0, to: 0, t0: 0, dur: 1 },
    pet: null, hidden: { from: 0, to: 0, t0: 0, dur: 1 },
  };
}

/** Queue the walk to (x, y); each browser works the path out itself, so only the destination travels. */
export function walkTo(rp: RP, is: Island, x: number, y: number, sit: boolean, now: number, jump = false) {
  const last = rp.path.length ? rp.path[rp.path.length - 1] : [rp.from[0], rp.from[1]] as XY;
  if (!rp.path.length) rp.stepT0 = now;
  // a teleporter's jump is one step that is not walked: the character appears on the next teleporter
  const path = jump ? [Object.assign([x, y] as XY, { jump: true })] : findPath(is, last, [x, y], { seat: sit }) ?? [[x, y] as XY];
  rp.path.push(...path);
  if (rp.act?.kind === 'dance') rp.act = null;
}

/** Moves a character along its path: a plain two-frame hop per tile, 120 ms per tile, no easing. */
export function advance(rp: RP, is: Island, now: number, reduced: boolean) {
  while (rp.path.length && now - rp.stepT0 >= STEP_MS) {
    const step = rp.path.shift()!;
    const [x, y] = step;
    const prev = rp.from;
    rp.from = [x, y, zAt(is, x, y)];
    rp.stepT0 += STEP_MS;
    if (rp.pet) Object.assign(rp.pet, { tx: prev[0], ty: prev[1] });
    if (rp.pet && (step as { jump?: boolean }).jump) {
      const [bx, by] = besideTile(is, x, y);
      Object.assign(rp.pet, { x: bx, y: by, tx: bx, ty: by }); // the pet goes along
    }
  }
  if (!rp.path.length) {
    rp.stepT0 = now;
    [rp.fx, rp.fy, rp.fz] = rp.from;
    rp.hop = 0;
  } else {
    const [nx, ny] = rp.path[0];
    const k = reduced || (rp.path[0] as { jump?: boolean }).jump ? 0 : (now - rp.stepT0) / STEP_MS;
    const nz = zAt(is, nx, ny);
    rp.fx = rp.from[0] + (nx - rp.from[0]) * k;
    rp.fy = rp.from[1] + (ny - rp.from[1]) * k;
    rp.fz = rp.from[2] + (nz - rp.from[2]) * k;
    rp.hop = !reduced && k < 0.5 ? 1 : 0;
    rp.facing = nx > rp.from[0] || ny < rp.from[1] ? 1 : -1;
  }
  if (rp.pet) {
    const p = rp.pet;
    const step = Math.min(1, 16 / STEP_MS);
    p.x += Math.sign(p.tx - p.x) * Math.min(Math.abs(p.tx - p.x), step);
    p.y += Math.sign(p.ty - p.y) * Math.min(Math.abs(p.ty - p.y), step);
  }
}

/** Puts a character straight on its tile with no walk: after changing rooms, or while out of sight. */
export function snapRP(rp: RP, g: Island) {
  const { x, y } = rp.v;
  rp.path = [];
  rp.from = [x, y, zAt(g, x, y)];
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

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cache = document.createElement('canvas');
  cctx: CanvasRenderingContext2D;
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
  night = false;
  // what the current draw call projects with
  ox = 0;
  oy = 0;
  camX = 0;
  camY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.cctx = this.cache.getContext('2d')!;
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
    this.cache.width = Math.round((this.W + 2 * this.M) * this.dpr);
    this.cache.height = Math.round((this.H + 2 * this.M) * this.dpr);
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

  /** Frontmost tile under a screen point, counting what stands on it. */
  pick(is: Island, sx: number, sy: number): XY | null {
    this.useScreen();
    for (let s = 2 * is.w - 2; s >= 0; s--) {
      for (let x = Math.min(s, is.w - 1); x >= Math.max(0, s - is.w + 1); x--) {
        const y = s - x;
        const [cx, cy] = this.P(x, y, 0);
        if (Math.abs(sx - cx) > this.tw / 2) continue;
        const t = is.tiles[y * is.w + x];
        const zTop = isWater(t) ? Z_SURFACE : height(t) + (t.i ? (item(t.i)?.height ?? 0.3) : 0);
        const zBot = isWater(t) ? Z_SURFACE : Z_WATER;
        const top = cy - zTop * this.bh;
        const bot = cy - zBot * this.bh;
        // column outline: diamond at the top, straight sides, diamond at the bottom
        const dx = Math.abs(sx - cx) / (this.tw / 2);
        const half = (1 - dx) * this.th / 2;
        if (sy >= top - half && sy <= bot + half) return [x, y];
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
    const night = !!sc.night && !sc.inside;
    if (night !== this.night) {
      this.night = night;
      this.dirty = true; // colours switch at once: they never animate
    }
    const anyRipple = sc.now - sc.joinT0 < 500;
    const key = sc.reduced || this.tw < 24 ? '' : `${Math.floor(sc.now / 800)}.${Math.floor(sc.now / 750)}.${Math.floor(sc.now / 1000)}`;
    const dxs = (this.cam.x - this.cam.y - (this.cacheCam.x - this.cacheCam.y)) * this.tw / 2;
    const dys = (this.cam.x + this.cam.y - (this.cacheCam.x + this.cacheCam.y)) * this.tw / 4;
    if (this.dirty || key !== this.stepKey || anyRipple || this.cacheCam.tw !== this.tw
      || Math.abs(dxs) > this.M * 0.8 || Math.abs(dys) > this.M * 0.8 || Number.isNaN(dxs)) {
      this.stepKey = key;
      this.drawTerrain(sc);
    }
    const ox = (this.cam.x - this.cam.y - (this.cacheCam.x - this.cacheCam.y)) * this.tw / 2;
    const oy = (this.cam.x + this.cam.y - (this.cacheCam.x + this.cacheCam.y)) * this.tw / 4;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.fillStyle = sc.inside ? INK : this.night ? nightTint(WATER) : WATER;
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

  drawTerrain(sc: Scene) {
    const { cctx: c, dpr } = this;
    const is = sc.island;
    this.terrainDraws++;
    this.cacheCam = { x: this.cam.x, y: this.cam.y, tw: this.tw };
    this.dirty = false;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.cache.width, this.cache.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ox = this.W / 2 + this.M;
    this.oy = this.H / 2 + this.M;
    this.camX = this.cam.x;
    this.camY = this.cam.y;
    const Wc = this.W + 2 * this.M;
    const Hc = this.H + 2 * this.M;
    const ripple = sc.now - sc.joinT0 < 500 && !sc.reduced && !sc.inside;
    const mid = is.w / 2;
    if (sc.inside) this.walls(c, is.w);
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
    }
    for (let i = 0; i < is.plots.length; i++) {
      if (sc.claim?.plot === i && sc.now - sc.claim.t0 < 600) continue;
      this.plotEdge(c, is.plots[i], 1);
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

  /** Two small lit windows on the visible sides of the block at height i. */
  windows(c: CanvasRenderingContext2D, x: number, y: number, z: number) {
    const lit = '#fac775';
    const quad = (pts: [number, number, number][]) => {
      c.beginPath();
      pts.forEach(([px, py, pz], k) => {
        const [sx, sy] = this.P(px, py, pz);
        if (k) c.lineTo(sx, sy); else c.moveTo(sx, sy);
      });
      c.closePath();
      c.fillStyle = lit;
      c.fill();
      c.strokeStyle = INK;
      c.lineWidth = Math.max(1, this.lw * 0.7);
      c.stroke();
    };
    quad([[x - 0.15, y + 0.5, z + 0.7], [x + 0.15, y + 0.5, z + 0.7], [x + 0.15, y + 0.5, z + 0.3], [x - 0.15, y + 0.5, z + 0.3]]);
    quad([[x + 0.5, y + 0.15, z + 0.7], [x + 0.5, y - 0.15, z + 0.7], [x + 0.5, y - 0.15, z + 0.3], [x + 0.5, y + 0.15, z + 0.3]]);
  }

  /** One tile: its stack of blocks, its top pattern and its item. */
  column(c: CanvasRenderingContext2D, sc: Scene, x: number, y: number, o: { lift?: number; skip?: Anim; alpha?: number } = {}) {
    const is = sc.island;
    const t = is.tiles[y * is.w + x];
    const lift = o.lift ?? 0;
    if (o.alpha !== undefined) c.globalAlpha = o.alpha;
    if (isWater(t)) {
      this.face(c, [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]], Z_SURFACE + lift, this.night ? nightTint(WATER) : WATER, false);
      if (this.tw >= 24) this.pattern(c, 'waves', x, y, Z_SURFACE + lift, sc);
    } else {
      const blocks = o.skip && !t.i ? t.b.slice(0, -1) : t.b;
      const inPlot = plotAt(is, x, y) >= 0;
      for (let i = 0; i < blocks.length; i++) {
        const def = block(blocks[i]);
        const topBlock = i === blocks.length - 1;
        const colour = topBlock && inPlot && blocks[i] === 'grass' ? PLOT_GROUND : def?.colour ?? '#ff00ff';
        const z0 = (i === 0 ? Z_WATER : i) + lift;
        this.box(c, x, y, z0, 1, 1, i + 1 + lift - z0, colour, { outline: this.outlines, topColour: topBlock ? colour : undefined, night: this.night });
        // a house's wooden walls show lit windows at night
        if (this.night && blocks[i] === 'wood' && i >= 1 && hash(x, y + i) % 2 === 0) this.windows(c, x, y, i + lift);
        if (topBlock && def?.pattern && this.tw >= 24) this.pattern(c, def.pattern, x, y, i + 1 + lift, sc);
      }
      if (t.i && !(o.skip && o.skip.thing === t.i)) this.item(c, sc, t.i, x, y, blocks.length + lift);
    }
    c.globalAlpha = 1;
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
    o: { outline?: boolean; shades?: [number, number]; topColour?: string; night?: boolean } = {}) {
    const [l, r] = o.night ? NIGHT_SIDES : o.shades ?? [0.85, 0.72];
    if (o.night) {
      colour = nightTint(colour);
      if (o.topColour) o = { ...o, topColour: nightTint(o.topColour) };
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
    quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], shade(colour, l));
    quad([[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], shade(colour, r));
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], o.topColour ?? colour);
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
        const f = still ? 0 : (Math.floor(sc.now / 800) + h) % 3;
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
        const f = still ? 0 : (Math.floor(sc.now / 1000) + h) % 4;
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

  item(c: CanvasRenderingContext2D, sc: Scene, name: string, x: number, y: number, z: number, scale = 1) {
    const def = item(name);
    if (!def) return;
    const is = sc.island;
    const tint = this.night && !DAY_SHAPES.has(def.shape) && !def.rare;
    const b = (dx: number, dy: number, dz: number, w: number, d: number, h: number, colour: string, outline = this.outlines) =>
      this.box(c, x + dx * scale, y + dy * scale, z + dz * scale, w * scale, d * scale, h * scale, colour, { outline, night: tint });
    const same = (dx: number, dy: number) => at(is, x + dx, y + dy)?.i === name;
    switch (def.shape) {
      case 'tree': {
        const f = sc.reduced || this.tw < 24 ? 0 : (Math.floor(sc.now / 750) + hash(x, y)) % 4;
        const lean = [0, 1, 0, -1][f];
        b(0, 0, 0, 0.18, 0.18, 0.7, '#d49a5c');
        c.save();
        c.translate(lean, 0);
        b(0, 0, 0.6, 0.72, 0.72, 0.85, def.colour);
        b(0, 0, 1.45, 0.42, 0.42, 0.4, def.colour);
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
        const l = same(-1, 0) ? -0.5 : -0.4;
        const r = same(1, 0) ? 0.5 : 0.4;
        b(-0.36, 0, 0, 0.1, 0.1, 0.75, def.colour);
        b((l + r) / 2, 0, 0.42, r - l, 0.07, 0.12, def.colour);
        b((l + r) / 2, 0, 0.18, r - l, 0.07, 0.12, def.colour);
        b(0.36, 0, 0, 0.1, 0.1, 0.75, def.colour);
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
      case 'lantern': {
        b(0, 0, 0, 0.1, 0.1, 0.95, '#d49a5c');
        if (this.night) {
          // a soft pool of light around the lamp
          const [gx, gy] = this.P(x, y, z + 1.1 * scale);
          const g = c.createRadialGradient(gx, gy, 0, gx, gy, this.tw * 0.9 * scale);
          g.addColorStop(0, 'rgba(250, 199, 117, 0.45)');
          g.addColorStop(1, 'rgba(250, 199, 117, 0)');
          c.fillStyle = g;
          c.fillRect(gx - this.tw, gy - this.tw, this.tw * 2, this.tw * 2);
        }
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

  plotEdge(c: CanvasRenderingContext2D, p: Plot, k: number) {
    const S = LIMITS.plotSize;
    const corners: XY[] = [[p.x - 0.5, p.y - 0.5], [p.x + S - 0.5, p.y - 0.5], [p.x + S - 0.5, p.y + S - 0.5], [p.x - 0.5, p.y + S - 0.5]];
    const z = 1;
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
      // a free plot site: corner marks, so it shows without relying on colour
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

    if (sc.ring) this.ringAt(c, is, sc.ring.x, sc.ring.y, sc.ring.bad);
    if (sc.crossed && sc.crossed.until > now) this.ringAt(c, is, sc.crossed.x, sc.crossed.y, true);
    if (sc.claim && now - sc.claim.t0 < 600 && is.plots[sc.claim.plot]) {
      this.plotEdge(c, is.plots[sc.claim.plot], sc.reduced ? 1 : clamp01((now - sc.claim.t0) / 600));
    }

    // things that move, with their depth
    type Thing = { d: number; draw: () => void };
    const things: Thing[] = [];
    const present = new Set(sc.players.map((p) => p.v.fp));
    for (const p of sc.players) {
      things.push({ d: p.fx + p.fy + 0.01, draw: () => this.character(c, p, now, sc.reduced) });
      const kind = sc.pets.get(p.v.fp);
      if (p.pet && kind) {
        const pet = p.pet;
        things.push({ d: pet.x + pet.y, draw: () => this.pet(c, is, pet.x, pet.y, now, false, pet.hopT0, sc.reduced, kind) });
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
          const [sx, sy] = this.P(a.x, a.y, a.z);
          let s = 1, drop = 0, alpha = 1;
          if (sc.reduced) alpha = a.kind === 'place' ? k : 1 - k;
          else if (a.kind === 'place') { s = 1.06 - 0.06 * easeOut(k); drop = -4 * (1 - easeOut(k)); }
          else { s = 1 - 0.1 * easeOut(k); alpha = 1 - k; }
          c.globalAlpha = alpha;
          c.translate(sx, sy + drop);
          c.scale(s, s);
          c.translate(-sx, -sy);
          if (block(a.thing)) this.box(c, a.x, a.y, a.z, 1, 1, 1, block(a.thing)!.colour, { outline: this.outlines });
          else this.item(c, sc, a.thing, a.x, a.y, a.z);
          c.restore();
        },
      });
    }

    // columns in front of a moving thing are drawn again over it; in front of me they turn see-through
    const redraw = new Map<number, { mine: boolean; clip: [number, number, number, number][] }>();
    const meKey = sc.me ? sc.me.v.id : '';
    for (const p of sc.players) {
      const [px, py] = this.P(p.fx, p.fy, p.fz);
      const pTop = py - 1.9 * this.bh - 4, pL = px - this.tw * 0.25 - 2, pR = px + this.tw * 0.25 + 2;
      const rect: [number, number, number, number] = [pL, pTop - 10, pR - pL, py + this.th * 0.3 - pTop + 10];
      const bx = Math.round(p.fx), by = Math.round(p.fy);
      let hides = false;
      for (let k = 1; k <= 14; k++) {
        for (const [x, y] of [[bx + k, by + k], [bx + k, by + k - 1], [bx + k - 1, by + k], [bx + k, by + k - 2], [bx + k - 2, by + k]] as XY[]) {
          const t = at(is, x, y);
          if (!t || isWater(t)) continue;
          if (x + y <= p.fx + p.fy + 0.01) continue;
          const [cx, cy] = this.P(x, y, 0);
          const top = cy - (height(t) + (t.i ? (item(t.i)?.height ?? 0.3) : 0)) * this.bh - this.th / 2;
          if (cx + this.tw / 2 < pL || cx - this.tw / 2 > pR || top > py || cy + this.th < pTop) continue;
          // flowers and low items do not count as hiding someone
          if (height(t) <= Math.round(p.fz) && (!t.i || (item(t.i)?.height ?? 0) < 0.9)) continue;
          const idx = y * is.w + x;
          const r = redraw.get(idx) ?? { mine: false, clip: [] };
          r.clip.push(rect);
          if (p.v.id === meKey) { r.mine = true; hides = true; }
          redraw.set(idx, r);
        }
      }
      if (p.v.id === meKey) retarget(p.hidden, hides ? 1 : 0, now, sc.reduced ? 1 : 150);
    }
    const seeThrough = sc.me ? 1 - 0.6 * tween(sc.me.hidden, now) : 1;
    // redrawn only inside the outline of who they hide, so their buried lower sides stay buried
    for (const [idx, r] of redraw) {
      const x = idx % is.w, y = (idx / is.w) | 0;
      things.push({
        d: x + y,
        draw: () => {
          c.save();
          c.beginPath();
          for (const [rx, ry, rw, rh] of r.clip) c.rect(rx, ry, rw, rh);
          c.clip();
          this.column(c, sc, x, y, { alpha: r.mine ? seeThrough : 1 });
          c.restore();
        },
      });
    }
    things.sort((a, b) => a.d - b.d);
    for (const t of things) t.draw();

    this.fall(c, sc);
    this.effects(c, sc);
    this.labels(c, sc);
  }

  ringAt(c: CanvasRenderingContext2D, is: Island, x: number, y: number, bad: boolean) {
    const t = at(is, x, y);
    if (!t) return;
    const z = isWater(t) ? Z_SURFACE : height(t);
    const pts = ([[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]] as XY[]).map(([a, b]) => this.P(a, b, z));
    const path = () => {
      c.beginPath();
      pts.forEach(([sx, sy], i) => (i ? c.lineTo(sx, sy) : c.moveTo(sx, sy)));
      c.closePath();
    };
    // a double ring, ink outside and white inside, stays visible on every colour
    path();
    c.strokeStyle = INK;
    c.lineWidth = 5;
    c.stroke();
    path();
    c.strokeStyle = '#ffffff';
    c.lineWidth = 2;
    c.stroke();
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

  character(c: CanvasRenderingContext2D, p: RP, now: number, reduced: boolean) {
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
    }
    c.translate(0, -lift - hop);
    const x = p.fx + dx, y = p.fy - dx, z = p.fz;
    const colour = v.colour === 'white' ? '#ffffff' : COLOURS.find((k) => k.name === v.colour)?.hex ?? '#8f88e6'; // white: a villager
    const skin = SKIN_TONES[v.skin] ?? SKIN_TONES[0];
    const ol = this.tw >= 12;
    const body = v.sit ? 0.55 : 0.95; // sitting: a shorter body, so the head sits low on the seat
    this.box(c, x, y, z, 0.32, 0.32, body, colour, { outline: ol });
    if (v.hat === 'scarf') this.box(c, x, y, z + body - 0.16, 0.48, 0.48, 0.16, '#ee7b6a', { outline: ol }); // a villager's scarf, wider than the head
    if (p.act?.kind === 'wave' && now - p.act.t0 < 600) {
      const up = Math.floor((now - p.act.t0) / 150) % 2;
      this.box(c, x + 0.24, y, z + body - 0.4 + (up ? 0.35 : 0.15), 0.1, 0.1, 0.4, skin, { outline: ol });
    }
    this.box(c, x, y, z + body, 0.42, 0.42, 0.72, skin, { outline: ol, shades: [0.92, 0.84] });
    // face on the side the character faces; eyes blink every few seconds
    const blink = (now + hash(v.id.length, v.name.length) * 13) % 4200 < 130;
    const eye = v.skin <= 2 ? INK : PANEL;
    const fz = z + body + 0.42;
    for (const off of [-0.1, 0.1]) {
      const [ex, ey] = p.facing === 1 ? this.P(x + 0.21, y + off, fz) : this.P(x + off, y + 0.21, fz);
      c.fillStyle = eye;
      if (blink) c.fillRect(ex - 2, ey, 4, 1.5);
      else c.fillRect(ex - 1.5, ey - 2.5, 3, 4);
    }
    const hz = z + body + 0.72;
    if (v.hat === 'cap') {
      this.box(c, x, y, hz, 0.44, 0.44, 0.14, colour, { outline: ol });
      if (p.facing === 1) this.box(c, x + 0.3, y, hz, 0.18, 0.36, 0.05, colour, { outline: ol });
      else this.box(c, x, y + 0.3, hz, 0.36, 0.18, 0.05, colour, { outline: ol });
    } else if (v.hat === 'straw') {
      this.box(c, x, y, hz, 0.7, 0.7, 0.05, '#fac775', { outline: ol });
      this.box(c, x, y, hz + 0.05, 0.4, 0.4, 0.18, '#fac775', { outline: ol });
    } else if (v.hat === 'beanie') {
      this.box(c, x, y, hz - 0.12, 0.46, 0.46, 0.3, colour, { outline: ol });
      this.box(c, x, y, hz + 0.18, 0.12, 0.12, 0.08, PANEL, { outline: ol });
    }
    c.restore();
  }

  pet(c: CanvasRenderingContext2D, is: Island, x: number, y: number, now: number, asleep: boolean, hopT0: number, reduced: boolean, pet: Pet) {
    const z = zAt(is, Math.round(x), Math.round(y));
    const colour = PET_COLOURS.find((k) => k.name === pet.colour)?.hex ?? '#f2ae45';
    const b = (dx: number, dy: number, dz: number, w: number, d: number, h: number, col = colour) => this.box(c, x + dx, y + dy, z + dz, w, d, h, col);
    c.save();
    const hk = (now - hopT0) / 400;
    if (hk < 1 && !reduced) c.translate(0, -6 * Math.sin(Math.PI * hk));
    const wag = !asleep && !reduced && Math.floor(now / 250) % 2 ? 0.05 : -0.05;
    if (pet.kind === 'cat') {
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
  }

  labels(c: CanvasRenderingContext2D, sc: Scene) {
    const now = sc.now;
    c.font = `600 14px ${FONT}`;
    type L = { p: RP; x: number; y: number; w: number; h: number };
    type R = { x: number; y: number; w: number; h: number };
    const list: L[] = [];
    for (const p of sc.players) {
      const [sx, sy] = this.P(p.fx, p.fy, p.fz + (p.v.sit ? 1.5 : 1.9));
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
function sparkle(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const d = i % 2 ? r * 0.3 : r;
    c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  c.closePath();
  c.fillStyle = '#ffffff';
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
    else if (block(thing)) r.box(c, 0, 0, 0, 1, 1, 1, block(thing)!.colour);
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
    r.character(c, rp, 1000, true);
  }
}
