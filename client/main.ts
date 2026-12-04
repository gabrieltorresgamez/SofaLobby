import { AIR, ASKS, COLOURS, WATER, HATS, item, label as thingLabel, LIMITS, PET_COLOURS, PETS, placeables, REQUESTS, requestOpen, SIZES, SKIN_TONES, WISHES, type Size } from '../shared/content.ts';
import {
  at, boardAt, canBuildAt, dayOf, findPath, floors, generate, gridOf, ground, height, inTheWay, isWater, laid, placeDeny, plotAt, removeDeny, run, shallow, siteNear, siteToDo, siteWork,
  type DoorMode, type Island, type Pet, type Plot, type Tile, type XYZ,
} from '../shared/island.ts';
import { clockPart, seasonOf, type Part } from '../shared/palette.ts';
import { CODE_RE, MAX_LOAD, type Char, type ClientMsg, type PlayerView, type ServerMsg, type Villager } from '../shared/protocol.ts';
import { advance, besideTile, drawIcon, drawMap, mapTile, newRP, Renderer, snapRP, walkTo, type Anim, type Hit, type RP, type XY } from './render.ts';
import { play, setMood, setSound, sound, unlock } from './sound.ts';

// ---------- small helpers ----------

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const store = {
  get: <T>(k: string): T | null => {
    try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; }
  },
  set: (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v)),
  del: (k: string) => localStorage.removeItem(k),
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
/** The part of the day: the sun in the host's city when the host chose it, else this player's own clock, which is never sent. */
const partNow = (): Part => S.sun ?? clockPart(new Date());

/** A secret key made on this device on first start and kept. Plots are tied to it. */
function playerKey(): string {
  let key = store.get<string>('sofa.key');
  if (!key || !/^[0-9a-f]{64}$/.test(key)) {
    key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    store.set('sofa.key', key);
  }
  return key;
}

// ---------- state ----------

type Tool = 'walk' | 'build' | 'remove';
const ZOOMS = [16, 24, 32, 40, 48, 56, 72, 96];
const phone = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;

const S = {
  ws: null as WebSocket | null,
  code: '',
  name: '',
  island: null as Island | null,
  me: '',
  host: false,
  players: new Map<string, RP>(),
  leaving: [] as RP[],
  tool: 'walk' as Tool,
  recent: ['grass', 'path', 'wood', 'tree', 'flower'],
  selected: 'grass',
  cursor: null as XY | null,
  hover: null as Aims | null, // what the mouse points at, for each tool
  kbLevel: null as number | null, // the keyboard cursor's height, after Page Up or Page Down; none: the top of the stack
  crossed: null as { x: number; y: number; z?: number; until: number } | null,
  anims: [] as Anim[],
  claim: null as { plot: number; t0: number } | null,
  site: null as [number, number] | null, // where I could make a home, shown while I have none
  todo: null as { at: XY; work: XY[] } | null, // or else a patch near me that nearly could be one, and what is left to do on it
  burst: null as { t0: number } | null,
  hearts: null as { id: string; t0: number } | null,
  gift: null as { t0: number } | null, // a gold sparkle over me when a rare item arrives
  freed: null as { x: number; y: number; t0: number } | null, // a plot given up or freed: its edge runs back
  joinT0: -1e9,
  muted: new Set<string>(),
  whisperTo: '',
  pending: null as XYZ | null, // where my last keyboard step goes, before the server says so
  pan: { x: 0, y: 0 },
  panFrom: null as { x: number; y: number; t0: number } | null,
  // the height the view follows: held through my own fall, so the tumble shows, then a glide down to where I landed
  viewZ: { z: 0, held: false, from: 0, t0: -1e9 },
  siteT0: -1e9, // when the square for a home appeared, for its fade

  zoom: phone ? 5 : 3,
  zoomFrom: null as { tw: number; t0: number } | null,
  lastJoin: null as ClientMsg | null,
  retries: 0,
  closing: false,
  hint: -1,
  typingSent: false,
  lastStep: 0,
  held: null as { key: string; dir: XY; high: boolean } | null, // a step key held down: the frame loop walks on
  kbCursor: false, // the tile cursor shows once the keyboard moves it
  focus: 0, // how far above the middle the character is drawn, to stay clear of the open chat
  rings: [] as { id: string; name: string }[], // players ringing at the door of the room I am in
  through: null as XY | null, // a door to go through once the walk up to it ends
  enterT0: -1e9, // when I last went through a door
  zoomOutside: null as number | null, // the island zoom, kept while in a room
  villager: null as { info: Villager; rp: RP } | null, // a visiting villager, on the island
  offers: [] as { from: string; give: string; want: string }[], // trades other players offer me
  weather: null as string | null, // clear, clouds, fog, rain, snow or storm, when the host turned it on
  rainbow: false, // the rain has just cleared
  photo: false, // photo mode: the buttons put away
  city: '', // the host only: the city the weather follows
  sunCity: false, // the host only: the time of day follows the sun there
  sun: null as Part | null, // the part of the day in the host's city, when it follows the sun there
  rot: 0, // quarter turns of the view, on the island
};

const canvas = $<HTMLCanvasElement>('game');
const R = new Renderer(canvas);
R.tw = ZOOMS[S.zoom];

const me = () => S.players.get(S.me);
const myPlot = (): number => S.island ? S.island.plots.findIndex((p) => p.owner && p.owner.fp === me()?.v.fp) : -1;
/** The room I am in (-1 on the island), the grid of tiles I see, and the players there with me. */
const myRoom = () => me()?.v.room ?? -1;
const grid = () => gridOf(S.island!, myRoom());
const here = () => [...S.players.values()].filter((p) => p.v.room === myRoom());

// ---------- turning the view ----------
// The renderer always draws from the front. To turn the view, the grid and everything on it is turned into
// view space before drawing, and tiles picked on screen are turned back. Rooms always show from the front.
// ponytail: furniture that joins its neighbours (sofas, fences) joins along the view, not the island, and
// characters keep facing left or right on screen; turning those with the island needs shape rotation.
const turns = () => (myRoom() < 0 ? S.rot : 0);
const turn1 = (w: number, [x, y]: XY): XY => [w - 1 - y, x]; // a quarter turn clockwise
function toView(w: number, p: XY, r = turns()): XY {
  for (let i = 0; i < r; i++) p = turn1(w, p);
  return p;
}
const toWorld = (w: number, p: XY, r = turns()): XY => toView(w, p, (4 - r) % 4);
/** A step on screen (W A S D, arrows) as a step on the island. */
function dirToWorld([dx, dy]: XY): XY {
  for (let i = 0; i < (4 - turns()) % 4; i++) [dx, dy] = [-dy, dx];
  return [dx, dy];
}
/** The grid on view, turned. Its tiles are the same objects, so the renderer reads every change. */
function viewGrid(): Island {
  const g = grid();
  const r = turns();
  if (!r) return g;
  const tiles: Tile[] = new Array(g.w * g.w);
  for (let y = 0; y < g.w; y++) for (let x = 0; x < g.w; x++) {
    const [vx, vy] = toView(g.w, [x, y], r);
    tiles[vy * g.w + vx] = g.tiles[y * g.w + x];
  }
  return { ...g, tiles, plots: g.plots.map((p) => ({ ...p, ...viewSquare(g.w, p.x, p.y, r) })) };
}
/** A plot-sized square's top-left corner on view. */
function viewSquare(w: number, x: number, y: number, r = turns()) {
  const a = toView(w, [x, y], r), b = toView(w, [x + LIMITS.plotSize - 1, y + LIMITS.plotSize - 1], r);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]) };
}
/** A character as the renderer sees it: where it is in view space. Its tweens and bubbles stay shared. */
function inView(rp: RP): RP {
  const r = turns();
  if (!r) return rp;
  const w = grid().w;
  const [fx, fy] = toView(w, [rp.fx, rp.fy], r);
  const pet = rp.pet && { ...rp.pet, ...((([x, y]) => ({ x, y }))(toView(w, [rp.pet.x, rp.pet.y], r))) };
  return Object.assign(Object.create(rp) as RP, { fx, fy, pet });
}
function turn(d: number) {
  if (myRoom() >= 0) return toast('Rooms are always seen from the front.');
  S.rot = (S.rot + d + 4) % 4;
  S.pan = { x: 0, y: 0 };
  S.enterT0 = performance.now(); // a short fade, as through a door
  R.dirty = true;
}
/** Beside (x, y), on about the level of its ground: not up on a roof over it. */
const nextTo = (a: { x: number; y: number; z: number }, [x, y]: XY) =>
  Math.abs(a.x - x) + Math.abs(a.y - y) === 1 && Math.abs(a.z - ground(at(grid(), x, y)!)) <= 1;
const char = (): Char | null => store.get<Char>('sofa.char');

// ---------- screens and states ----------

function show(screen: 'start' | 'character' | 'hud' | null) {
  for (const id of ['start', 'character']) $(id).hidden = screen !== id;
  $('hud').hidden = screen !== 'hud' && !(screen === 'character' && S.island);
  if (screen !== 'hud' && S.photo) photo(false, false);
  if (screen === 'start') renderStart();
  for (const c of document.querySelectorAll<HTMLCanvasElement>('.logo-sofa')) if (c.offsetParent) drawIcon(c, 'sofa');
}

const STATES: Record<string, string> = {
  invalid: "This island link doesn't work. Ask the host for a new one.",
  closed: 'This island has closed. Ask the host to open it again.',
  full: 'This island is full.',
  removed: 'The host removed you from this island.',
  name: "That name's already taken here. Try another.",
  save: "This save file can't be loaded.",
  busy: 'The server has too many islands open right now. Try again later.',
  elsewhere: 'You opened this island somewhere else, so it closed here.',
  restart: 'The server is restarting. The host can open the island again in a moment, and share the new link.',
  lost: "Couldn't reach the island.",
};

function state(text: string | null, button?: { label: string; run: () => void }) {
  $('state').hidden = text === null;
  $('state-text').textContent = text ?? '';
  const b = $<HTMLButtonElement>('state-btn');
  b.hidden = !button;
  if (button) {
    b.textContent = button.label;
    b.onclick = button.run;
    b.focus();
  }
}

let toastTimer = 0;
function toast(text: string) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 2600);
}
// a toast waits while the tab is hidden, so a gift or a wish is not missed
document.addEventListener('visibilitychange', () => {
  if (!$('toast').classList.contains('show')) return;
  clearTimeout(toastTimer);
  if (!document.hidden) toastTimer = window.setTimeout(() => $('toast').classList.remove('show'), 2600);
});

function backToStart() {
  S.closing = true;
  S.ws?.close();
  S.ws = null;
  S.island = null;
  S.players.clear();
  for (const d of document.querySelectorAll('dialog')) d.close();
  history.replaceState(null, '', location.pathname);
  state(null);
  show('start');
}

// ---------- character screen ----------

let afterChar: () => void = () => show('start');

/** Fills a box with radio buttons: colour swatches, or choices in words. */
function radios(box: string | HTMLElement, name: string, list: { value: string; label: string; colour?: string; hint?: string }[], current: string) {
  (typeof box === 'string' ? $(box) : box).replaceChildren(...list.map((o) => {
    const input = el('input', { type: 'radio', name, value: o.value, checked: o.value === current });
    input.setAttribute('aria-label', o.label);
    const span = el('span', {}, ...(o.colour ? [] : [o.label]), ...(o.hint ? [el('small', {}, o.hint)] : []));
    if (o.colour) span.style.background = o.colour;
    return el('label', { title: o.label }, input, span);
  }));
}

function buildCharForm() {
  const c = char() ?? { name: '', skin: 1, colour: 'purple', hat: 'none', motto: '' };
  $<HTMLInputElement>('char-name').value = c.name;
  $<HTMLInputElement>('char-motto').value = c.motto;
  radios('skins', 'skin', SKIN_TONES.map((hex, i) => ({ value: String(i), label: `Skin tone ${i + 1}`, colour: hex })), String(c.skin));
  radios('colours', 'colour', COLOURS.map((k) => ({ value: k.name, label: k.label, colour: k.hex })), c.colour);
  radios('hats', 'hat', HATS.map((h) => ({ value: h.name, label: h.label })), c.hat);
  previewChar();
}

function formChar(): Char {
  const f = $<HTMLFormElement>('char-form');
  const v = (n: string) => (f.querySelector(`input[name="${n}"]:checked`) as HTMLInputElement | null)?.value;
  return {
    name: $<HTMLInputElement>('char-name').value.trim().slice(0, LIMITS.name),
    skin: Number(v('skin') ?? 0),
    colour: v('colour') ?? 'purple',
    hat: v('hat') ?? 'none',
    motto: $<HTMLInputElement>('char-motto').value.trim().slice(0, LIMITS.motto),
  };
}

function previewChar() {
  const c = formChar();
  drawIcon($<HTMLCanvasElement>('char-preview'), { char: { ...c, name: c.name || ' ', id: 'preview', fp: '', x: 0, y: 0, z: 0, sit: false, idle: false, host: false, noBuild: false, room: -1, bag: {} } });
}

function openChar(then: () => void) {
  afterChar = then;
  buildCharForm();
  show('character');
  $('char-name').focus();
}

$('char-form').addEventListener('input', previewChar);
$('char-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = formChar();
  $('char-error').hidden = !!c.name;
  if (!c.name) return $('char-name').focus();
  store.set('sofa.char', c);
  if (S.island && S.ws) send({ type: 'char', char: c });
  afterChar();
});

// ---------- start screen ----------

function renderStart() {
  const c = char()!;
  $('start-name').textContent = c.name;
  drawIcon($<HTMLCanvasElement>('start-me'), { char: { ...c, id: 'me', fp: '', x: 0, y: 0, z: 0, sit: false, idle: false, host: false, noBuild: false, room: -1, bag: {} } });
  const auto = store.get<{ save: { island: { name: string } }; at: number }>('sofa.autosave');
  $('continue').hidden = !auto;
  if (auto) $('continue').textContent = `Continue "${auto.save.island.name}" from the autosave`;
  if (!$('sizes').childElementCount) {
    $('sizes').replaceChildren(...(Object.keys(SIZES) as Size[]).map((k) => el('label', {},
      el('input', { type: 'radio', name: 'size', value: k, checked: k === 'medium' }),
      el('span', {}, `${SIZES[k].label}${k === 'medium' ? ' (default)' : ''}`, el('small', {}, `${SIZES[k].grid}×${SIZES[k].grid} · ${SIZES[k].homes} homes · suggested for ${SIZES[k].players} players`)))));
  }
  drawPreview();
}

// the island the host will get: the same seed makes the same island on the server
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
let seed = newSeed();
const chosenSize = () => ($('create-form').querySelector('input[name="size"]:checked') as HTMLInputElement).value as Size;
function drawPreview() {
  const size = chosenSize(), { label, grid, homes } = SIZES[size];
  drawMap($<HTMLCanvasElement>('preview-map'), generate(seed, size, '', ''));
  $('preview-map').setAttribute('aria-label', `The new island from above: ${label.toLowerCase()}, ${grid} by ${grid} tiles, with room for ${homes} homes.`);
}
$('sizes').addEventListener('change', drawPreview);
$('reroll').onclick = () => {
  seed = newSeed();
  drawPreview();
};

$('edit-char').onclick = () => openChar(() => show('start'));
$('create-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>('island-name').value.trim().slice(0, LIMITS.islandName);
  $('island-error').hidden = !!name;
  if (!name) return $('island-name').focus();
  connect({ type: 'create', key: playerKey(), char: char()!, name, size: chosenSize(), seed }, name);
});
$('load-btn').onclick = () => $('load-file').click();
$<HTMLInputElement>('load-file').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let save: unknown;
  try { save = JSON.parse(await file.text()); } catch { save = null; }
  if (!save || typeof save !== 'object') {
    return state(`${STATES.save} It isn't a Sofa Lobby save file.`, { label: 'Back to start', run: backToStart });
  }
  const name = (save as { island?: { name?: unknown } }).island?.name;
  connect({ type: 'load', key: playerKey(), char: char()!, save }, typeof name === 'string' ? name : '');
};
$('continue').onclick = () => {
  const auto = store.get<{ save: { island: { name: string } } }>('sofa.autosave');
  if (auto) connect({ type: 'load', key: playerKey(), char: char()!, save: auto.save }, auto.save.island.name);
};

// ---------- connection ----------

function send(m: ClientMsg) {
  if (S.ws?.readyState === WebSocket.OPEN) S.ws.send(JSON.stringify(m));
}

function connect(first: ClientMsg, name: string) {
  const raw = JSON.stringify(first);
  // the server takes at most MAX_LOAD bytes in one message, and would drop the connection
  if (new TextEncoder().encode(raw).length > MAX_LOAD) {
    return state(`${STATES.save} The island is too big to load in one go.`, { label: 'Back to start', run: backToStart });
  }
  S.closing = false;
  S.lastJoin = first;
  S.name = name;
  state(name ? `Joining island… ${name}` : 'Joining island…');
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  S.ws = ws;
  let welcomed = false;
  let failed = false;
  ws.onopen = () => ws.send(raw);
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data) as ServerMsg;
    if (m.type === 'welcome') welcomed = true;
    if (m.type === 'fail') failed = true;
    if (S.ws === ws) onMessage(m);
  };
  ws.onclose = () => {
    if (S.ws !== ws || failed || S.closing) return;
    if (welcomed || S.retries > 0) reconnect();
    else lost();
  };
}

function reconnect() {
  if (S.retries >= 3) return lost();
  S.retries++;
  state('Reconnecting…');
  const join: ClientMsg = { type: 'join', key: playerKey(), char: char()!, code: S.code };
  window.setTimeout(() => {
    if (S.closing) return;
    connect(join, '');
    state('Reconnecting…');
  }, 1000 * 2 ** (S.retries - 1));
}

function lost() {
  S.retries = 0;
  state(STATES.lost, {
    label: 'Try again',
    run: () => connect(S.code ? { type: 'join', key: playerKey(), char: char()!, code: S.code } : S.lastJoin!, S.name),
  });
}

// ---------- messages from the server ----------

function onMessage(m: ServerMsg) {
  const now = performance.now();
  const is = S.island;
  switch (m.type) {
    case 'welcome': {
      S.retries = 0;
      S.island = m.island;
      S.me = m.you;
      S.host = m.host;
      S.code = m.code;
      S.players.clear();
      S.rings = [];
      S.offers = [];
      S.through = null;
      S.weather = m.weather;
      S.rainbow = !!m.rainbow;
      S.sun = m.sun;
      S.city = '';
      setVillager(m.villager, now);
      if (S.zoomOutside !== null) [S.zoom, S.zoomOutside] = [S.zoomOutside, null];
      for (const v of m.players) S.players.set(v.id, newRP(v, gridOf(m.island, v.room), now, false));
      syncPets(now);
      S.joinT0 = now;
      R.motions.push(reducedMotion.matches ? 'join-fade' : 'join-ripple');
      R.dirty = true;
      S.pan = { x: 0, y: 0 };
      history.replaceState(null, '', `#${m.code}`);
      state(null);
      show('hud');
      renderHud();
      canvas.focus();
      if (!store.get('sofa.hints')) setHint(0);
      break;
    }
    case 'fail':
      if (m.reason === 'name') {
        return state(STATES.name, {
          label: 'Change name',
          run: () => {
            state(null);
            openChar(() => connect({ ...S.lastJoin!, char: char()! } as ClientMsg, S.name));
          },
        });
      }
      if (m.reason === 'full') return state(`${STATES.full} It has room for ${m.cap} players.`, { label: 'Back to start', run: backToStart });
      if (m.reason === 'save') return state(`${STATES.save} ${m.detail ?? ''}`.trim(), { label: 'Back to start', run: backToStart });
      if (m.reason === 'restart' && S.host) {
        return state('The server is restarting. Your island is saved on this device: continue it from the start screen in a moment.', { label: 'Back to start', run: backToStart });
      }
      return state(STATES[m.reason], { label: 'Back to start', run: backToStart });
    case 'joined': {
      const rp = newRP(m.player, gridOf(is!, m.player.room), now, true);
      S.players.set(m.player.id, rp);
      syncPets(now, rp);
      R.motions.push(reducedMotion.matches ? 'arrive-fade' : 'arrive-drop');
      play('join');
      logLine(`${m.player.name} joined the island.`);
      renderPlayers();
      break;
    }
    case 'weather':
      S.weather = m.kind;
      S.rainbow = !!m.rainbow;
      renderWeather();
      break;
    case 'weather-city':
      S.city = m.city;
      S.sunCity = m.sun;
      renderWeather();
      break;
    case 'sun':
      S.sun = m.part;
      break;
    case 'villager':
      setVillager(m.villager, now);
      if (!$('board').hidden) renderBoard();
      break;
    case 'gift':
      if (m.from === 'chest') {
        toast(`The chest holds a ${thingLabel(m.item).toLowerCase()}! Find it under Build.`);
        logLine(`You found a ${thingLabel(m.item).toLowerCase()} in a chest.`);
      } else {
        toast(`${m.from} thanks you with a ${thingLabel(m.item).toLowerCase()}! Find it under Build.`);
        logLine(`${m.from} gave you a ${thingLabel(m.item).toLowerCase()}.`);
      }
      play('join');
      S.gift = { t0: now };
      R.motions.push(reducedMotion.matches ? 'gift-still' : 'gift-rise');
      break;
    case 'offer': {
      const from = S.players.get(m.from);
      if (!from) break;
      S.offers = [...S.offers.filter((o) => o.from !== m.from), { from: m.from, give: m.give, want: m.want }];
      logLine(`${from.v.name} offers you a trade.`);
      updatePrompt();
      break;
    }
    case 'traded': {
      const what = (n: string) => `a ${thingLabel(n).toLowerCase()}`;
      const text = m.got && m.gave ? `You traded ${what(m.gave)} for ${what(m.got)} with ${m.with}.`
        : m.got ? `${m.with} gave you ${what(m.got)}.` : `You gave ${m.with} ${what(m.gave)}.`;
      toast(text);
      logLine(text);
      break;
    }
    case 'left': {
      const rp = S.players.get(m.id);
      if (!rp) break;
      S.players.delete(m.id);
      S.offers = S.offers.filter((o) => o.from !== m.id);
      updatePrompt();
      rp.leaveT0 = now;
      S.leaving.push(rp);
      logLine(`${rp.v.name} left the island.`);
      renderPlayers();
      break;
    }
    case 'player': {
      const rp = S.players.get(m.player.id);
      if (rp) rp.v = { ...m.player, x: rp.v.x, y: rp.v.y, z: rp.v.z, sit: rp.v.sit, room: rp.v.room };
      if (m.player.id === S.me) renderHud(); // my bag shows in the build drawer
      else renderPlayers();
      break;
    }
    case 'moved': {
      const rp = S.players.get(m.id);
      if (!rp || !is) break;
      const changed = rp.v.room !== m.room;
      if (!changed && m.room === myRoom()) walkTo(rp, grid(), m.x, m.y, m.z, m.sit, now, m.jump ? 'jump' : m.fall ? 'fall' : undefined);
      Object.assign(rp.v, { x: m.x, y: m.y, z: m.z, sit: m.sit, room: m.room });
      if ($<HTMLDialogElement>('menu').open) renderMap();
      // someone out of sight, or going through a door, is put straight on their tile
      if (changed || m.room !== myRoom()) snapRP(rp, gridOf(is, m.room));
      if (m.id === S.me && changed) wentThrough(now);
      if (m.id === S.me) {
        S.pending = null;
        if (S.pan.x || S.pan.y) S.panFrom = { ...S.pan, t0: now };
        if (S.hint === 0) setHint(1);
        updatePrompt();
      }
      break;
    }
    case 'room': {
      // coming into a room: its contents, and where the players already in it are
      if (!is) break;
      is.plots[m.room].room.tiles = m.tiles;
      for (const v of m.players) {
        const rp = S.players.get(v.id);
        if (!rp) continue;
        Object.assign(rp.v, { x: v.x, y: v.y, z: v.z, sit: v.sit, room: v.room });
        snapRP(rp, gridOf(is, m.room));
      }
      break;
    }
    case 'tile': {
      if (!is) break;
      const g = gridOf(is, m.room);
      const old = at(g, m.x, m.y)!;
      g.tiles[m.y * g.w + m.x] = m.tile;
      const anim = m.room === myRoom() ? tileAnim(old, m.tile, m.x, m.y, now) : null;
      if (anim) {
        S.anims.push(anim);
        R.motions.push(`${anim.kind}-${reducedMotion.matches ? 'fade' : anim.kind === 'remove' ? 'shrink' : anim.flat ? 'settle' : 'drop'}`);
      }
      R.dirty = true;
      if (m.by === S.me && S.hint === 2 && anim?.kind === 'place') setHint(3);
      if (m.room < 0 && S.todo) updatePrompt(); // a tile tidied on the patch I could make my home
      break;
    }
    case 'chat': {
      if (S.muted.has(m.from)) break;
      if (m.from !== S.me) play(m.mode);
      const rp = S.players.get(m.from);
      if (rp) {
        const dur = Math.max(4000, 2500 + m.text.length * 60); // at least 4 seconds, longer for long lines
        rp.bubbles.push({ text: m.text, mode: m.mode, t0: now, until: now + dur, off: { from: 0, to: 0, t0: now, dur: 1 } });
        rp.typing = false;
      }
      const to = m.to ? S.players.get(m.to)?.v.name : '';
      const prefix = m.mode === 'whisper' ? (m.from === S.me ? `${m.name} whispers to ${to}: ` : `${m.name} whispers: `)
        : m.mode === 'shout' ? `${m.name} shouts: ` : `${m.name}: `;
      logLine(m.text, prefix);
      break;
    }
    case 'typing': {
      const rp = S.players.get(m.id);
      if (rp && !S.muted.has(m.id)) rp.typing = m.on;
      break;
    }
    case 'act': {
      const rp = S.players.get(m.id);
      if (rp) rp.act = { kind: m.kind, t0: now };
      break;
    }
    case 'plots': {
      if (!is) break;
      const before = is.plots;
      is.plots = m.plots;
      // rooms' contents come only to the players inside (the room message), so keep what we have
      m.plots.forEach((p, i) => (p.room.tiles = before[i]?.room.tiles ?? []));
      m.plots.forEach((p, i) => {
        if (p.owner && !before[i]?.owner) {
          S.claim = { plot: i, t0: now };
          R.motions.push(reducedMotion.matches ? 'claim-still' : 'claim-draw');
        }
        if (before[i]?.owner && !p.owner) {
          S.freed = { x: before[i].x, y: before[i].y, t0: now };
          R.motions.push(reducedMotion.matches ? 'plot-fade' : 'plot-undraw');
        }
        // hearts for a new pet, and for a wish that came true
        const was = before[i]?.pet;
        const owner = p.owner && [...S.players.values()].find((q) => q.v.fp === p.owner!.fp);
        const mine = owner && owner.v.id === S.me;
        if (p.pet && (!was || (was.wish && !p.pet.wish)) && owner) {
          S.hearts = { id: owner.v.id, t0: now };
          R.motions.push(reducedMotion.matches ? 'hearts-fade' : 'hearts-rise');
          if (mine && was) toast(`Your ${petName(p.pet)} is happy!`);
        }
        const wish = WISHES.find((w) => w.id === p.pet?.wish);
        if (mine && wish && wish.id !== was?.wish) {
          toast(`Your ${petName(p.pet!)} would love ${wish.text}.`);
          logLine(`Your ${petName(p.pet!)} would love ${wish.text}.`);
        }
      });
      syncPets(now);
      R.dirty = true;
      updatePrompt();
      renderPlayers();
      renderBoard();
      renderHud();
      break;
    }
    case 'ring': {
      S.rings = S.rings.filter((r) => r.id !== m.id);
      if (m.on) {
        S.rings.push({ id: m.id, name: m.name });
        logLine(`${m.name} rang the doorbell.`);
        toast(`${m.name} rang the doorbell.`); // the status toast is read out even with the chat closed
      }
      updatePrompt();
      break;
    }
    case 'requests': {
      if (!is) break;
      is.progress = m.progress;
      is.unlocked = m.unlocked;
      if (m.done) {
        S.burst = { t0: now };
        R.motions.push(reducedMotion.matches ? 'request-star' : 'request-burst');
        const r = REQUESTS.find((q) => q.id === m.done);
        if (r) toast(`Request done: ${r.text}. ${r.reward}!`);
      }
      renderHud();
      renderBoard();
      break;
    }
    case 'deny':
      return onDeny(m.reason, m.x, m.y, m.name);
    case 'save':
      download(new Blob([JSON.stringify(m.save, null, 1)], { type: 'application/json' }), `${(S.island?.name ?? 'island').replace(/[^\w-]+/g, '-')}.sofalobby.json`);
      return toast('Island saved');
    case 'autosave':
      store.set('sofa.autosave', { save: m.save, at: Date.now() });
      return;
    case 'code':
      S.code = m.code;
      history.replaceState(null, '', `#${m.code}`);
      if (S.host) toast('The island has a new link. The old one no longer works.');
      return;
  }
}

function tileAnim(old: Tile, now_: Tile, x: number, y: number, t0: number): Anim | null {
  if (now_.i && now_.i !== old.i) return { kind: 'place', thing: now_.i, x, y, z: height(now_), t0 };
  if (old.i && !now_.i) return { kind: 'remove', thing: old.i, x, y, z: height(now_), t0 };
  // a path or carpet laid into the ground: only its face settles in, or shrinks away
  if (laid(now_) && !laid(old)) return { kind: 'place', thing: now_.b[run(now_) - 1], x, y, z: run(now_) - 1, t0, flat: true };
  if (laid(old) && !laid(now_)) return { kind: 'remove', thing: old.b[run(old) - 1], x, y, z: run(old) - 1, t0, flat: true };
  // otherwise the level that changed: a block came or went there, or ground was painted over other ground
  for (let k = 0; k < Math.max(old.b.length, now_.b.length); k++) {
    const a = old.b[k] ?? AIR, b = now_.b[k] ?? AIR;
    if (a === b) continue;
    if (a === AIR) return { kind: 'place', thing: b, x, y, z: k, t0 };
    if (b === AIR) return { kind: 'remove', thing: a, x, y, z: k, t0 };
    return { kind: 'place', thing: b, x, y, z: k + 1, t0, flat: true, was: a }; // the new face settles over the old one
  }
  return null;
}

/**
 * A pet sits when its owner sits: up beside them on the same sofa or bench when that seat is free, with a hop, or else
 * where it is. It gets down again if someone comes to sit there.
 */
function sitPets(now: number) {
  const all = [...S.players.values()];
  for (const rp of all) {
    const p = rp.pet;
    if (!p) continue;
    p.sit = rp.v.sit && !rp.path.length;
    if (!p.sit) continue;
    const g = gridOf(S.island!, rp.v.room);
    const free = (x: number, y: number) => !all.some((q) => q.v.room === rp.v.room && q.v.x === x && q.v.y === y);
    const seat = (x: number, y: number) => { const t = at(g, x, y); return !!t?.i && !!item(t.i)?.seat && free(x, y); };
    if (seat(p.tx, p.ty)) continue;
    const by = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as XY[]).map(([dx, dy]): XY => [rp.v.x + dx, rp.v.y + dy]).find(([x, y]) => seat(x, y) && height(at(g, x, y)!) === height(at(g, rp.v.x, rp.v.y)!));
    if (by) Object.assign(p, { tx: by[0], ty: by[1], hopT0: now });
    else if (!free(p.tx, p.ty)) [p.tx, p.ty] = besideTile(g, rp.v.x, rp.v.y);
  }
}

/** Pets follow their owner; an owner who returns gets a hop. */
function syncPets(now: number, arrived?: RP) {
  const is = S.island!;
  for (const rp of S.players.values()) {
    const pet = is.plots.find((p) => p.pet && p.owner?.fp === rp.v.fp)?.pet;
    const has = !!pet;
    if (pet && !rp.pet) {
      const [tx, ty] = besideTile(gridOf(is, rp.v.room), rp.v.x, rp.v.y);
      rp.pet = { x: tx, y: ty, tx, ty, hopT0: rp === arrived ? now : -1e9, swims: pet.kind === 'dog' }; // cats and bunnies wait on the shore
      if (rp === arrived) R.motions.push(reducedMotion.matches ? 'pet-still' : 'pet-hop');
    }
    if (!has) rp.pet = null;
  }
}

const DENY: Record<string, string> = {
  'plots-full': 'All the homes on this island are taken. The host can free one.',
  taken: "That land is part of someone's plot.",
  near: 'Homes keep one tile of space between them. Move a step away from the other home.',
  site: 'A home needs flat, empty grass, 6 by 6 tiles, all at one height: no water, slopes, trees or building.',
  'chest-empty': 'Someone opened this chest already.',
  hasplot: 'You already have a home.',
  nobuild: 'The host switched building off for you.',
  name: "That name's already taken here. Try another.",
  undo: 'Nothing to undo.',
  'pet-locked': 'Pets come with a request on the notice board: plant 3 trees on shared land.',
  'pet-home': 'Make a home first. Your pet will live there.',
  'pet-has': 'You already have a pet.',
  seat: 'Someone is sitting there.',
  whisper: 'That player has left.',
  locked: 'Finish a request on the notice board to unlock that.',
  full: 'That stack is as high as it goes.',
  laid: 'That lies flat in the ground. Take it up first, then build there.',
  wall: 'A door goes in a wall: put wood, stone or room wall blocks on both sides of it first.',
  'door-plot': "Only a door on someone's plot leads to a room.",
  'room-locked': 'The door is locked.',
  'bell-empty': 'Nobody is home. Try again later.',
  'bell-rang': 'You rang the doorbell. Wait for someone to open.',
  'bell-wait': 'You rang already. Wait a moment.',
  'bell-no': 'Nobody opened the door.',
  'sent-out': 'The owner asked you to leave the room.',
  'no-way': "This door doesn't lead anywhere.",
  edge: 'The sea around the island stays. Fill water further in.',
  'room-water': 'Rooms have no water.',
  far: 'Stand next to it first.',
  'weather-wait': 'Wait a few seconds before looking up another city.',
  'weather-city': 'No city by that name was found. Try another spelling, or add the country.',
  'weather-down': "The weather can't be looked up right now. Try again later.",
  'rare-plot': 'Rare items go on your own plot or in your own room.',
  'rare-none': "You don't have that rare item any more.",
  offer: 'Pick something to give or to ask for.',
  high: 'Only a tile with one block turns into water. Remove the blocks on top first.',
  air: 'A block in the air holds on to another: build it beside, above or below one.',
  low: 'There is not enough room under the overhang. Things need two blocks of space, a tree three.',
  hang: 'Things stand on the ground, not on top of an overhang.',
  lean: 'A ladder leans on something: put it beside a wall or a block at least two levels high.',
};

function onDeny(reason: string, x?: number, y?: number, name?: string) {
  if (reason === 'plot') return toast(`This is ${name}'s plot. Ask them for building rights.`);
  if (reason === 'offer-no') return toast(`${name} turned down your trade.`);
  if (reason === 'offer-gone') return toast(`The trade with ${name} can't go through: the item is no longer there.`);
  if (reason === 'host' || reason === 'rights' || reason === 'hand' || reason === 'answer') return;
  if (DENY[reason]) toast(DENY[reason]);
  if (x !== undefined && y !== undefined) crossed(x, y);
  if (reason === 'blocked') S.pending = S.through = null;
}

/** I went through a door: show the other place, with the players there standing still on their tiles. */
function wentThrough(now: number) {
  const is = S.island!;
  for (const rp of S.players.values()) snapRP(rp, gridOf(is, rp.v.room));
  S.rings = [];
  S.through = null;
  S.cursor = S.hover = null;
  S.anims = [];
  S.pan = { x: 0, y: 0 };
  S.panFrom = null;
  S.enterT0 = now;
  // a room fits the screen as you come in; the island's zoom comes back when you leave
  if (myRoom() >= 0) {
    S.zoomOutside ??= S.zoom;
    S.zoom = Math.max(0, ZOOMS.findLastIndex((tw) => tw * LIMITS.room <= R.W - 64 && tw * LIMITS.room * 0.65 <= R.H - 160));
  } else if (S.zoomOutside !== null) {
    S.zoom = S.zoomOutside;
    S.zoomOutside = null;
  }
  S.zoomFrom = null;
  R.dirty = true;
  R.motions.push('room-fade');
  renderHud();
}

function crossed(x: number, y: number, z?: number) {
  S.crossed = { x, y, z, until: performance.now() + 700 };
}

/** Hands a file made here to the browser to keep: a save, or a photo. */
function download(blob: Blob, name: string) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- HUD ----------

function renderHud() {
  const is = S.island;
  if (!is) return;
  const room = myRoom();
  $('island-name-label').textContent = room >= 0 ? `${is.plots[room].owner?.name ?? 'Nobody'}'s room` : is.name;
  $('star').hidden = !is.unlocked.includes('star') || room >= 0;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === S.tool));
  const bag = me()?.v.bag ?? {};
  const all = [...placeables(is.unlocked), ...Object.keys(bag)];
  S.recent = S.recent.filter((t) => all.includes(t));
  for (const t of all) if (S.recent.length < 5 && !S.recent.includes(t)) S.recent.push(t);
  const n = innerWidth < 380 ? 4 : 5;
  const building = S.tool === 'build';
  $('slots').hidden = !building;
  $('more-btn').hidden = !building;
  if (!building) closeDrawer();
  const slot = (t: string, i?: number) => {
    const label = bag[t] ? `${thingLabel(t)} (${bag[t]})` : thingLabel(t);
    const b = el('button', { type: 'button', title: i !== undefined ? `${label} (${i + 1})` : label });
    b.setAttribute('aria-pressed', String(t === S.selected));
    b.setAttribute('aria-label', label);
    b.dataset.thing = t;
    const cv = el('canvas', { width: 36, height: 36 });
    b.append(cv);
    if (i !== undefined) b.append(el('span', { className: 'key' }, String(i + 1)));
    else b.append(label);
    b.onclick = () => pick(t);
    queueMicrotask(() => drawIcon(cv, t));
    return b;
  };
  $('slots').replaceChildren(...S.recent.slice(0, n).map((t, i) => slot(t, i)));
  $('drawer-grid').replaceChildren(...all.map((t) => slot(t)));
  document.querySelectorAll('.host-only').forEach((e) => ((e as HTMLElement).hidden = !S.host));
  renderWeather();
  $('host-plots').hidden = !S.host;
  updatePrompt();
  renderPlayers();
}

function pick(t: string) {
  S.selected = t;
  S.recent = [t, ...S.recent.filter((x) => x !== t)];
  setTool('build');
  closeDrawer();
}

function setTool(t: Tool) {
  S.tool = t;
  S.kbLevel = null;
  if (t !== 'walk' && !S.cursor && me()) S.cursor = [me()!.v.x + 1, me()!.v.y];
  renderHud();
}

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.onclick = () => setTool(b.dataset.tool as Tool);
$('zoom-in').onclick = () => zoom(1);
$('zoom-out').onclick = () => zoom(-1);
$('turn').onclick = () => turn(1);
$('undo').onclick = () => send({ type: 'undo' });

function zoom(d: number) {
  const z = Math.max(0, Math.min(ZOOMS.length - 1, S.zoom + d));
  if (z === S.zoom) return;
  S.zoomFrom = { tw: R.tw, t0: performance.now() };
  S.zoom = z;
}

let drawerTimer = 0;
function openDrawer() {
  clearTimeout(drawerTimer); // opened again while closing: the open wins
  $('drawer').classList.remove('leaving');
  $('drawer').hidden = false;
  $('more-btn').setAttribute('aria-expanded', 'true');
  ($('drawer-grid').querySelector('button') as HTMLElement | null)?.focus();
}
function closeDrawer() {
  const d = $('drawer');
  if (d.hidden || d.classList.contains('leaving')) return;
  $('more-btn').setAttribute('aria-expanded', 'false');
  d.classList.add('leaving');
  drawerTimer = window.setTimeout(() => { d.hidden = true; d.classList.remove('leaving'); }, 200);
}
$('more-btn').onclick = () => ($('drawer').hidden || $('drawer').classList.contains('leaving') ? openDrawer() : closeDrawer());

/**
 * In a room, someone at the door asks to come in. On the island, a player without a home who stands
 * on flat, empty grass can make one there: the square shows with corner marks.
 */
function updatePrompt() {
  const is = S.island;
  const m = me();
  const b = $<HTMLButtonElement>('prompt-btn');
  const no = $<HTMLButtonElement>('prompt-no');
  if (!is || !m) return;
  // the prompt is a status region: text is set only when it changes, so a screen reader reads it once, not on every tile
  const put = (el: HTMLElement, t: string) => { if (el.textContent !== t) el.textContent = t; };
  const ring = S.rings[0];
  const offer = S.offers[0];
  const homeless = m.v.room < 0 && myPlot() < 0 && is.plots.some((p) => !p.owner);
  const site = homeless ? siteNear(is, m.v.x, m.v.y) : null;
  if (site && !S.site) S.siteT0 = performance.now();
  S.site = site;
  const todo = S.todo = homeless && !site ? siteToDo(is, m.v.x, m.v.y, 6) : null;
  $('prompt').hidden = !ring && !offer && !site && !todo;
  no.hidden = !ring && !offer;
  put(no, offer && !ring ? 'Turn down' : 'Not now');
  b.hidden = !ring && !offer && !site; // a patch with work left to do only says what
  $('prompt-text').hidden = ring || offer ? !offer || !!ring : !todo || !!site;
  if (ring) {
    put(b, `Let ${ring.name} in`);
    b.onclick = () => send({ type: 'answer', id: ring.id, on: true });
    no.onclick = () => send({ type: 'answer', id: ring.id, on: false });
  } else if (offer) {
    const name = S.players.get(offer.from)?.v.name ?? 'Someone';
    const a = (n: string) => `a ${thingLabel(n).toLowerCase()}`;
    put($('prompt-text'), offer.give && offer.want ? `${name} offers ${a(offer.give)} for your ${thingLabel(offer.want).toLowerCase()}.`
      : offer.give ? `${name} would like to give you ${a(offer.give)}.` : `${name} asks you for your ${thingLabel(offer.want).toLowerCase()}.`);
    put(b, offer.give && !offer.want ? 'Thank you' : 'Accept');
    const answer = (on: boolean) => () => {
      S.offers.shift();
      send({ type: 'deal', id: offer.from, on, give: offer.give, want: offer.want });
      updatePrompt();
    };
    b.onclick = answer(true);
    no.onclick = answer(false);
  } else if (site) {
    put(b, 'Make your home here');
    b.onclick = () => send({ type: 'claim', x: site[0], y: site[1] });
  } else if (todo) {
    const n = todo.work.length;
    put($('prompt-text'), `A home could go here. First make the ${n === 1 ? 'marked tile' : `${n} marked tiles`} flat, empty grass, level with the rest.`);
  }
}

// ---------- chat ----------

function openChat(focus = true) {
  $('chat').hidden = false;
  $('chat-btn').setAttribute('aria-expanded', 'true');
  if (focus) $('chat-input').focus();
  const log = $('log');
  log.scrollTop = log.scrollHeight;
}
function closeChat() {
  $('chat').hidden = true;
  $('chat-btn').setAttribute('aria-expanded', 'false');
  stopTyping();
  canvas.focus();
}
$('chat-btn').onclick = () => ($('chat').hidden ? openChat() : closeChat());
$('chat-close').onclick = closeChat;
$('sit').onclick = () => sitDown();
$('wave').onclick = () => send({ type: 'act', kind: 'wave' });
$('dance').onclick = () => send({ type: 'act', kind: 'dance' });
$('whisper-off').onclick = () => setWhisper('');

function setWhisper(id: string) {
  S.whisperTo = id;
  $('whisper-chip').hidden = !id;
  $('chat-mode').hidden = !!id;
  $('whisper-name').textContent = id ? `Whisper to ${S.players.get(id)?.v.name ?? ''}` : '';
}

let typingTimer = 0;
function stopTyping() {
  clearTimeout(typingTimer);
  if (S.typingSent) send({ type: 'typing', on: false });
  S.typingSent = false;
}
$('chat-input').addEventListener('input', () => {
  if (!S.typingSent) send({ type: 'typing', on: true });
  S.typingSent = true;
  clearTimeout(typingTimer);
  typingTimer = window.setTimeout(stopTyping, 3000);
});
$('chat-input').addEventListener('blur', stopTyping);
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('chat-input');
  const text = input.value.trim().slice(0, LIMITS.chat);
  if (!text) return;
  if (S.whisperTo) {
    if (!S.players.has(S.whisperTo)) { setWhisper(''); return toast(DENY.whisper); }
    send({ type: 'chat', text, mode: 'whisper', to: S.whisperTo });
  } else send({ type: 'chat', text, mode: $<HTMLSelectElement>('chat-mode').value as 'say' | 'shout' });
  input.value = '';
  stopTyping();
  if (S.hint === 1) setHint(2);
});
$('chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeChat();
  }
});

/** The chat log lists what this player could hear in this session. It is never stored. */
function logLine(text: string, who?: string) {
  const li = who ? el('li', {}, el('b', {}, who), text) : el('li', { className: 'system' }, text);
  const log = $('log');
  log.append(li);
  while (log.childElementCount > 200) log.firstElementChild!.remove();
  log.scrollTop = log.scrollHeight;
}

// ---------- menu, board and card ----------

function openDialog(id: string) {
  const d = $<HTMLDialogElement>(id);
  if (!d.open) d.showModal();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-close]')) b.onclick = () => (b.closest('dialog') as HTMLDialogElement).close();
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', () => canvas.focus());

$('menu-btn').onclick = () => {
  openDialog('menu'); // open first: the map takes its size from the dialog
  renderPlayers();
};

/** The map in the menu: the island turned as the view is, everyone out on it, and places to walk to. */
function renderMap() {
  const is = S.island!;
  const inRoom = myRoom() >= 0;
  const marks = [...S.players.values()].filter((rp) => rp.v.room < 0).map((rp) => ({
    x: rp.v.x, y: rp.v.y, me: rp.v.id === S.me, colour: COLOURS.find((k) => k.name === rp.v.colour)?.hex ?? '#ffffff', // white: a villager
  }));
  drawMap($<HTMLCanvasElement>('map'), is, marks, turns());
  $('map-note').textContent = inRoom ? 'Leave the room to walk around the island.' : 'Tap the map to walk there, or pick a place.';
  const fp = me()?.v.fp;
  const places: [string, XY][] = [['The notice board', boardAt(is)], ...is.plots.flatMap((p): [string, XY][] =>
    p.owner ? [[p.owner.fp === fp ? 'Your home' : `${p.owner.name}'s home`, [p.x + 2, p.y + 2]]] : [])];
  $('walk-to').replaceChildren(...places.map(([text, xy]) => el('button', { type: 'button', textContent: text, disabled: inRoom, onclick: () => walkNear(xy) })));
}
$('map').addEventListener('click', (e) => {
  if (S.island && myRoom() < 0) walkNear(mapTile($<HTMLCanvasElement>('map'), S.island.w, turns(), e.clientX, e.clientY));
});

/** Walks to the tile nearest (x, y) that there is a way to, and closes the menu to watch. */
function walkNear([x, y]: XY) {
  const m = me();
  if (!m) return;
  for (let r = 0; r <= 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !findPath(grid(), [m.v.x, m.v.y], [x + dx, y + dy], { blocked: taken(m) })) continue;
    $<HTMLDialogElement>('menu').close();
    return send({ type: 'walk', x: x + dx, y: y + dy });
  }
  toast("There's no way there from here.");
}
$('copy-link').onclick = async () => {
  const link = `${location.origin}${location.pathname}#${S.code}`;
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    // no clipboard access: show the link so it can be copied by hand
    return toast(link);
  }
  toast('Link copied');
};
$('relink').onclick = () => {
  if (confirm('Replace the island link? The old link stops working. Players on the island stay.')) send({ type: 'relink' });
};
$('save').onclick = () => send({ type: 'save' });

// ---------- photo mode: the island with the buttons put away, and saved as a picture ----------
function photo(on: boolean, focus = true) {
  S.photo = on;
  document.body.classList.toggle('photo', on);
  $('photo-bar').hidden = !on;
  const menu = $<HTMLDialogElement>('menu'), to = () => focus && $(on ? 'photo-save' : 'menu-btn').focus();
  if (on) {
    closeChat();
    closeDrawer();
    setTool('walk'); // no cursor in the picture; walking and turning still frame it
  }
  if (on && menu.open) {
    menu.addEventListener('close', to, { once: true }); // after the dialog has handed the focus back to the island
    menu.close();
  } else to();
}
$('photo').onclick = () => photo(true);
$('photo-done').onclick = () => photo(false);
const photoNames = $<HTMLInputElement>('photo-names');
$('photo-save').onclick = () => canvas.toBlob((b) => {
  if (!b) return toast('The picture could not be made.');
  // the canvas holds only the island, never the buttons: it is the picture as it is drawn
  download(b, `${S.island?.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Island'}.png`);
}, 'image/png');
$('delete-autosave').onclick = () => {
  if (!store.get('sofa.autosave')) return toast('There is no autosave on this device.');
  if (confirm('Delete the autosave on this device?')) {
    store.del('sofa.autosave');
    toast('Autosave deleted');
  }
};
$('give-up').onclick = () => {
  const mine = myPlot();
  if (mine >= 0 && confirm('Give up your plot? What you built on it stays as shared land that anyone can change. Your room is emptied, and rare items go back into your bag.')) {
    send({ type: 'free', plot: mine });
  }
};
$('menu-char').onclick = () => {
  $<HTMLDialogElement>('menu').close();
  openChar(() => show('hud'));
};
$('leave').onclick = () => backToStart();

const WEATHER_WORDS: Record<string, string> = { clear: 'Clear', clouds: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Storm' };

/** The weather word in the title bar, and the weather part of the menu. */
function renderWeather() {
  const word = S.weather ? WEATHER_WORDS[S.weather] ?? '' : '';
  $('weather-chip').hidden = !word;
  $('weather-chip').textContent = word;
  $('weather-now').textContent = !S.weather ? 'The island has sunshine of its own.'
    : S.host && S.city ? `${word}, as in ${S.city} right now.` : `${word}: the island has the weather of a real place right now.`;
  $('weather-credits').hidden = !S.weather && !S.city;
  $('weather-off').hidden = !S.city;
  $('sun-row').hidden = !S.city;
  $<HTMLInputElement>('sun-city').checked = S.sunCity;
}
$('sun-city').onchange = () => send({ type: 'sun', on: $<HTMLInputElement>('sun-city').checked });
$('weather-form').onsubmit = (e) => {
  e.preventDefault();
  const city = $<HTMLInputElement>('weather-city').value.trim();
  if (city) send({ type: 'weather', city });
};
$('weather-off').onclick = () => send({ type: 'weather', city: '' });

function renderPlayers() {
  const is = S.island;
  if (!is) return;
  const rows = [...S.players.values()].map((rp) => {
    const v = rp.v;
    const tags = [v.id === S.me ? 'you' : '', v.host ? 'host' : '', v.idle ? 'away' : '', v.noBuild ? 'building off' : ''].filter(Boolean).join(', ');
    const li = el('li', {}, el('span', { className: 'name' }, v.name, tags ? el('span', { className: 'tag' }, ` (${tags})`) : ''));
    if (v.id !== S.me) {
      const muted = S.muted.has(v.id);
      li.append(el('button', { type: 'button', textContent: muted ? 'Unmute' : 'Mute', onclick: () => toggleMute(v.id) }));
      if (v.room >= 0 && v.room === myPlot()) li.append(el('button', { type: 'button', textContent: 'Send out', onclick: () => send({ type: 'out', id: v.id }) }));
      if (S.host) {
        li.append(el('button', { type: 'button', textContent: v.noBuild ? 'Allow building' : 'Building off', onclick: () => send({ type: 'nobuild', id: v.id, on: !v.noBuild }) }));
        li.append(el('button', { type: 'button', className: 'ink', textContent: 'Kick', onclick: () => confirm(`Remove ${v.name} from the island?`) && send({ type: 'kick', id: v.id }) }));
        li.append(el('button', { type: 'button', className: 'ink', textContent: 'Ban', onclick: () => confirm(`Ban ${v.name} while the island runs?`) && send({ type: 'ban', id: v.id }) }));
      }
    }
    return li;
  });
  $('player-list').replaceChildren(...rows);
  renderMap();
  renderDoor();
  if (S.host) {
    const homeless = [...S.players.values()].filter((rp) => !is.plots.some((p) => p.owner?.fp === rp.v.fp));
    $('host-plots').hidden = !is.plots.some((p) => p.owner);
    $('plot-list').replaceChildren(...is.plots.flatMap((p, i) => {
      if (!p.owner) return [];
      const sel = el('select', {}, el('option', { value: '', textContent: 'Hand to…' }), ...homeless.map((rp) => el('option', { value: rp.v.id, textContent: rp.v.name })));
      sel.setAttribute('aria-label', `Hand ${p.owner.name}'s plot to`);
      sel.onchange = () => sel.value && confirm(`Hand ${p.owner!.name}'s plot to ${S.players.get(sel.value)?.v.name}?`) && send({ type: 'hand', plot: i, id: sel.value });
      return el('li', {}, el('span', { className: 'name' }, `${p.owner.name}'s plot`),
        el('button', { type: 'button', className: 'ink', textContent: 'Free', onclick: () => confirm(`Free ${p.owner!.name}'s plot? What is built on it stays as shared land, and the room is emptied.`) && send({ type: 'free', plot: i }) }),
        sel);
    }));
  }
}

const DOOR_MODES: { mode: DoorMode; label: string; hint: string }[] = [
  { mode: 'open', label: 'Open', hint: 'Anyone can come in.' },
  { mode: 'bell', label: 'Doorbell', hint: 'Visitors ring, and someone inside lets them in.' },
  { mode: 'locked', label: 'Locked', hint: 'Only you and friends with building rights.' },
];

/** A plot owner picks who may come into their room. */
function renderDoor() {
  const mine = myPlot();
  $('room-door').hidden = $('give-up').hidden = mine < 0;
  if (mine < 0) return;
  const now = S.island!.plots[mine].room.door;
  $('door-modes').replaceChildren(...DOOR_MODES.map((d) => {
    const input = el('input', { type: 'radio', name: 'door', value: d.mode, checked: d.mode === now, onchange: () => send({ type: 'door', mode: d.mode }) });
    return el('label', {}, input, el('span', {}, d.label, el('small', {}, d.hint)));
  }));
}

function toggleMute(id: string) {
  if (S.muted.has(id)) S.muted.delete(id);
  else {
    S.muted.add(id);
    const rp = S.players.get(id);
    if (rp) { rp.bubbles = []; rp.typing = false; }
  }
  renderPlayers();
  if ($<HTMLDialogElement>('card').open) openCard(id);
}

function openCard(id: string) {
  const rp = S.players.get(id);
  if (!rp) return;
  const v = rp.v;
  $('card-name').textContent = v.name;
  $('card-motto').textContent = v.motto ? `“${v.motto}”` : 'No motto yet.';
  const actions: HTMLElement[] = [];
  if (id !== S.me) {
    actions.push(el('button', { type: 'button', textContent: `Whisper to ${v.name}`, onclick: () => { $<HTMLDialogElement>('card').close(); setWhisper(id); openChat(); } }));
    actions.push(el('button', { type: 'button', textContent: S.muted.has(id) ? 'Unmute' : 'Mute', onclick: () => toggleMute(id) }));
    const mine = myPlot();
    if (mine >= 0) {
      const has = S.island!.plots[mine].friends.includes(v.fp);
      actions.push(el('button', { type: 'button', textContent: has ? 'Take back building rights' : 'Give building rights on my plot', onclick: () => { send({ type: 'rights', id, on: !has }); $<HTMLDialogElement>('card').close(); } }));
      if (v.room === mine) actions.push(el('button', { type: 'button', textContent: 'Send out of my room', onclick: () => { send({ type: 'out', id }); $<HTMLDialogElement>('card').close(); } }));
    }
    const mineBag = me()?.v.bag ?? {};
    if (Object.keys(mineBag).length || Object.keys(v.bag).length) actions.push(tradeForm(id, v.name, mineBag, v.bag));
  } else {
    actions.push(el('button', { type: 'button', textContent: 'Edit character', onclick: () => { $<HTMLDialogElement>('card').close(); openChar(() => show('hud')); } }));
  }
  $('card-actions').replaceChildren(...actions);
  openDialog('card');
}

/** Offer a trade of rare items: one of mine, one of theirs, or both. */
function tradeForm(id: string, name: string, mine: Record<string, number>, theirs: Record<string, number>) {
  const options = (bag: Record<string, number>) => [
    el('option', { value: '' }, 'Nothing'),
    ...Object.entries(bag).map(([n, count]) => el('option', { value: n }, `${thingLabel(n)} (${count})`)),
  ];
  const give = el('select', { name: 'give' }, ...options(mine));
  const want = el('select', { name: 'want' }, ...options(theirs));
  const form = el('form', { className: 'trade' },
    el('h3', {}, 'Trade rare items'),
    el('label', {}, 'You give', give),
    el('label', {}, `You ask ${name} for`, want),
    el('button', { type: 'submit', textContent: 'Offer the trade' }));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!give.value && !want.value) return toast(DENY.offer);
    send({ type: 'offer', id, give: give.value, want: want.value });
    $<HTMLDialogElement>('card').close();
    toast(`Offer sent to ${name}.`);
  };
  return form;
}

const labelled = <T extends HTMLElement>(e: T, label: string) => (e.setAttribute('aria-label', label), e);

function renderBoard() {
  const is = S.island;
  if (!is) return;
  const isDone = (r: (typeof REQUESTS)[number]) => (is.progress[r.id] ?? 0) >= r.goal;
  // open requests first, then the done ones; a request that comes after another shows once that one is done
  const visible = REQUESTS.filter((r) => (!r.minPlayers || S.players.size >= r.minPlayers) && requestOpen(r, is.progress, is.size))
    .sort((a, b) => +isDone(a) - +isDone(b));
  const open = visible.filter((r) => !isDone(r));
  const v = S.villager?.info;
  const ask = ASKS.find((a) => a.id === v?.ask);
  const visit = v && ask ? [el('li', { className: 'villager' },
    el('span', { className: 'name' }, `${v.name} is visiting: ${ask.text}`), el('span', {}, `${Math.min(v.n, ask.goal)} of ${ask.goal}`),
    labelled(el('progress', { max: ask.goal, value: v.n }), `${ask.text}: ${v.n} of ${ask.goal}`),
    el('span', { className: 'reward' }, 'Reward: a rare golden item for everyone on the island'))] : [];
  $('requests').replaceChildren(...visit, ...visible.map((r) => {
    const n = Math.min(r.goal, is.progress[r.id] ?? 0);
    const done = n >= r.goal;
    const bar = el('progress', { max: r.goal, value: n });
    bar.setAttribute('aria-label', `${r.text}: ${n} of ${r.goal}`);
    return el('li', {}, el('span', { className: done ? 'name done' : 'name' }, r.text), el('span', {}, `${n} of ${r.goal}`), bar, el('span', { className: 'reward' }, `Reward: ${r.reward}`));
  }));
  const left = REQUESTS.filter((r) => !isDone(r) && (!r.sizes || r.sizes.includes(is.size))); // the chest needs little islands
  $('requests-done').hidden = open.length > 0 && left.length === open.length;
  $('requests-done').textContent = !left.length ? 'All requests are done.'
    : open.length ? 'More requests show up as you finish these.' : 'The next requests need more players on the island.';
  const adopt = $('adopt');
  const mine = myPlot();
  if (!is.unlocked.includes('pet')) adopt.replaceChildren();
  else if (mine < 0) adopt.replaceChildren(el('p', {}, 'A pet is ready for adoption. Make a home first: your pet will live there.'));
  else if (is.plots[mine].pet) {
    const pet = is.plots[mine].pet!;
    const wish = WISHES.find((w) => w.id === pet.wish);
    adopt.replaceChildren(el('p', {}, `Your ${petName(pet)} lives on your plot and follows you around. ${wish ? `Right now it would love ${wish.text}.` : 'It will make a wish now and then.'}`));
  } else adopt.replaceChildren(adoptForm());
}

const petName = (pet: Pet) => `${PET_COLOURS.find((c) => c.name === pet.colour)?.label.toLowerCase() ?? ''} ${PETS.find((k) => k.name === pet.kind)?.label.toLowerCase() ?? 'pet'}`.trim();

/** Choose a kind and a colour, then adopt. */
function adoptForm() {
  const kinds = el('div', { className: 'choices' });
  const colours = el('div', { className: 'swatches' });
  radios(kinds, 'pet-kind', PETS.map((k) => ({ value: k.name, label: k.label })), PETS[0].name);
  radios(colours, 'pet-colour', PET_COLOURS.map((c) => ({ value: c.name, label: c.label, colour: c.hex })), 'orange');
  const form = el('form', {},
    el('fieldset', {}, el('legend', {}, 'Kind'), kinds),
    el('fieldset', {}, el('legend', {}, 'Colour'), colours),
    el('button', { type: 'submit', className: 'main', textContent: 'Adopt the pet' }));
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(form);
    send({ type: 'adopt', kind: String(f.get('pet-kind')), colour: String(f.get('pet-colour')) });
  };
  return el('div', {}, el('p', {}, 'A pet is ready for adoption. It will live on your plot and follow you around.'), form);
}

function openBoard() {
  renderBoard();
  openDialog('board');
}

// ---------- welcome hints ----------

const HINTS = [
  'Tap or click a tile to walk there.',
  'Open Chat and say hello.',
  'Pick Build, then tap a tile to place a block.',
];
function setHint(i: number) {
  S.hint = i < HINTS.length ? i : -1;
  $('hint').hidden = S.hint < 0;
  if (S.hint >= 0) $('hint-text').textContent = HINTS[S.hint];
  else store.set('sofa.hints', 'done');
}
$('hint-skip').onclick = () => setHint(HINTS.length);

// ---------- input: touch, mouse and keyboard ----------

const pointers = new Map<number, { x: number; y: number; sx: number; sy: number; moved: boolean }>();
let pinch: { d: number } | null = null;

const local = (e: { clientX: number; clientY: number }): XY => {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};

canvas.addEventListener('pointerdown', (e) => {
  canvas.focus();
  S.kbCursor = false;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
  }
});

canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) {
    if (e.pointerType === 'mouse' && S.tool !== 'walk' && S.island) {
      const h = R.pick(viewGrid(), ...local(e));
      S.hover = h && aims(h);
    }
    return;
  }
  if (pinch && pointers.size === 2) {
    p.x = e.clientX;
    p.y = e.clientY;
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d / pinch.d > 1.25) { zoom(1); pinch.d = d; }
    if (d / pinch.d < 0.8) { zoom(-1); pinch.d = d; }
    for (const q of pointers.values()) q.moved = true;
    return;
  }
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  if (!p.moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 8) return;
  p.moved = true;
  p.x = e.clientX;
  p.y = e.clientY;
  // dragging always moves the view; building is one block per tap
  const a = -dx / (R.tw / 2), b = -dy / (R.tw / 4);
  S.pan.x += (a + b) / 2;
  S.pan.y += (b - a) / 2;
  S.panFrom = null;
});

const endPointer = (e: PointerEvent) => {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  if (!p || p.moved || e.type === 'pointercancel' || pointers.size) return;
  tap(...local(e), e.button === 2);
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerleave', () => (S.hover = null));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1 : -1);
}, { passive: false });

function tap(sx: number, sy: number, secondary: boolean) {
  const is = S.island;
  if (!is) return;
  // other characters come first: standing next to someone should not make them hard to tap
  const who = R.pickPlayer([...here().filter((p) => p.v.id !== S.me), ...villagerHere()].map(inView), sx, sy);
  if (who && S.tool === 'walk' && !secondary) return who.v.id === 'villager' ? openBoard() : openCard(who.v.id);
  const h = R.pick(viewGrid(), sx, sy);
  if (!h) return;
  const a = aims(h), tool = secondary ? 'remove' : S.tool;
  const aim = tool === 'build' ? a.build : tool === 'remove' ? a.remove : a.walk;
  if (aim) act(aim.at, tool, aim.z);
}

/** A tile and a level: where a block goes (build), or which block comes off (remove). No level: the top. */
type Aim = { at: XY; z?: number };
type Aims = { tile: XY; walk: Aim; build: Aim | null; remove: Aim };
/**
 * What a hit means for each tool. A gap splits a stack into parts, and a tap works on the part it hits, as a tap on a
 * stack always did: build on its top, remove its top block. A side builds beside it only where that is in the air.
 */
function aims(h: Hit): Aims {
  const g = grid(), w = g.w;
  const tile = toWorld(w, [h.x, h.y]);
  const t = at(g, ...tile)!;
  if (h.face === 'item') return { tile, walk: { at: tile }, build: { at: tile, z: height(t) }, remove: { at: tile } };
  let top = h.k; // the top block of the part that was hit
  while (top >= 0 && top + 1 < t.b.length && t.b[top + 1] !== AIR) top++;
  const side: XY | null = h.face === 'left' ? [h.x, h.y + 1] : h.face === 'right' ? [h.x + 1, h.y] : null;
  const beside = side && side[0] < w && side[1] < w ? toWorld(w, side) : null;
  const n = beside && at(g, ...beside);
  const air = !!n && !isWater(n) && h.k > 0 && (n.b[h.k - 1] ?? AIR) === AIR;
  // walking goes onto the part that was hit: up on a roof, or the ground
  const walk = { at: tile, ...(top >= run(t) && { z: top + 1 }) };
  return { tile, walk, build: air ? { at: beside!, z: h.k } : { at: tile, z: top + 1 }, remove: h.k < 0 ? { at: tile } : { at: tile, z: top } };
}

/** The keyboard cursor's aim: Page Up and Page Down move it up and down; a block comes off from just under it. */
function kbAim(tool: Tool): Aim | null {
  if (!S.cursor) return null;
  if (S.kbLevel === null) return { at: S.cursor };
  return { at: S.cursor, z: tool === 'build' ? S.kbLevel : S.kbLevel - 1 };
}

/** Someone else at (x, y) at level z, or the villager on its ground. */
const taken = (m: RP) => (tx: number, ty: number, tz: number) => here().some((q) => q !== m && q.v.x === tx && q.v.y === ty && q.v.z === tz)
  || (myRoom() < 0 && S.villager?.info.x === tx && S.villager.info.y === ty && tz === ground(at(grid(), tx, ty)!));
const villagerHere = () => (S.villager && myRoom() < 0 ? [S.villager.rp] : []);

/** The visiting villager: drawn like a character, white with a coral scarf, walking where the server says. */
function setVillager(info: Villager | null, now: number) {
  if (!info) {
    S.villager = null;
    return;
  }
  const v: PlayerView = {
    id: 'villager', fp: '', name: info.name, skin: 1, colour: 'white', hat: 'scarf', motto: '', x: info.x, y: info.y,
    z: ground(at(S.island!, info.x, info.y)!), sit: false, idle: false, host: false, noBuild: true, room: -1, bag: {},
  };
  if (!S.villager || S.villager.info.name !== info.name) S.villager = { info, rp: newRP(v, S.island!, now, true) };
  else {
    const z = ground(at(S.island!, info.x, info.y)!);
    if (info.x !== S.villager.info.x || info.y !== S.villager.info.y) walkTo(S.villager.rp, S.island!, info.x, info.y, z, false, now);
    S.villager.info = info;
    Object.assign(S.villager.rp.v, { x: info.x, y: info.y, z });
  }
}

/** Does the tapped tile ask for walking, sitting, a door, the notice board, placing or removing? z: the level (see Aim). */
function act([x, y]: XY, tool: Tool, z?: number) {
  const is = S.island!;
  const g = grid();
  const m = me();
  if (!m) return;
  S.through = null;
  S.cursor = tool === 'walk' ? S.cursor : [x, y];
  if (tool === 'build') return send({ type: 'place', x, y, thing: S.selected, ...(z !== undefined && { z }) });
  if (tool === 'remove') return send({ type: 'remove', x, y, ...(z !== undefined && { z }) });
  const t = at(g, x, y)!;
  const lvl = z ?? ground(t);
  // the things on the ground: not when the tap was on a roof over them
  if (lvl === ground(t)) {
    if (t.i === 'board') return openBoard();
    if (t.i && item(t.i)?.seat) return send({ type: 'sit', x, y });
    if (t.i === 'door' || t.i === 'exit') return toDoor(m, [x, y]);
    if (usable(t.i)) return walkUp(m, [x, y]);
  }
  if (!findPath(g, [m.v.x, m.v.y, m.v.z], [x, y, lvl], { blocked: taken(m) })) {
    crossed(x, y, lvl);
    R.motions.push('way-blocked');
    return;
  }
  send({ type: 'walk', x, y, z: lvl });
}

/** Walks up to a door, then goes through it: into its plot's room, or out of the room by its way out. */
function toDoor(m: RP, door: XY) {
  const is = S.island!;
  const g = grid();
  const inRoom = m.v.room >= 0;
  if (inRoom && at(g, ...door)?.i !== 'exit') return toast(DENY['no-way']);
  if (!inRoom && !is.plots[plotAt(is, ...door)]?.owner) return toast(DENY['door-plot']);
  walkUp(m, door);
}

/** Walks up next to a door or a switch, and uses it once there (the frame loop sees the walk end). */
function walkUp(m: RP, door: XY) {
  const g = grid();
  if (nextTo(m.v, door)) return use(door);
  let best: XYZ[] | null = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const path = findPath(g, [m.v.x, m.v.y, m.v.z], [door[0] + dx, door[1] + dy], { blocked: taken(m) });
    if (path?.length && (!best || path.length < best.length)) best = path;
  }
  if (!best) {
    crossed(...door);
    R.motions.push('way-blocked');
    return;
  }
  const [x, y, z] = best[best.length - 1];
  S.through = door;
  send({ type: 'walk', x, y, z });
}

/** A switch to flip or a chest to open: used from the tile beside it. */
const usable = (name?: string) => ['switch', 'chest'].includes(item(name ?? '')?.shape ?? '');

/** Flips a switch, opens a chest, or goes through a door: into its plot's room, or out of the room. */
function use(door: XY) {
  S.through = null;
  if (usable(at(grid(), ...door)?.i)) return send({ type: 'use', x: door[0], y: door[1] });
  send(myRoom() >= 0 ? { type: 'exit' } : { type: 'enter', x: door[0], y: door[1] });
}

const DIRS: Record<string, XY> = {
  w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0],
};

document.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  // shortcuts are off while typing and while a dialog or another screen is open
  if (!S.island || !$('character').hidden || document.querySelector('dialog[open]')) return;
  if (S.photo) {
    if (e.key === 'Escape') return photo(false);
    if (/^(enter|b|[1-9])$/i.test(e.key)) return; // the chat and the tools are put away
  }
  if (target.matches('input, select, textarea')) return;
  const k = e.key.toLowerCase();
  const m = me();
  if (!m) return;
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    return send({ type: 'undo' });
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (target.matches('button') && (k === ' ' || k === 'enter')) return; // let buttons work
  if (k === 'enter') {
    e.preventDefault();
    return openChat();
  }
  if (k === 'escape') {
    if (!$('drawer').hidden) closeDrawer();
    if (!$('chat').hidden) closeChat();
    return;
  }
  if (k === 'b') return setTool(S.tool === 'walk' ? 'build' : 'walk');
  if (k === 'q') return turn(-1);
  if (k === 'e') return turn(1);
  if (k === '+' || k === '=') return zoom(1);
  if (k === '-' || k === '_') return zoom(-1);
  if (/^[1-9]$/.test(k)) {
    const t = S.recent[Number(k) - 1];
    if (t && Number(k) <= (innerWidth < 380 ? 4 : 5)) pick(t);
    return;
  }
  if (k === 'f') return useNearby(m);
  const dir = DIRS[k] && dirToWorld(DIRS[k]);
  if (dir) {
    e.preventDefault();
    const walking = S.tool === 'walk' || !k.startsWith('arrow');
    if (!walking) {
      const c = S.cursor ?? [m.v.x, m.v.y];
      const w = grid().w;
      S.cursor = [Math.max(0, Math.min(w - 1, c[0] + dir[0])), Math.max(0, Math.min(w - 1, c[1] + dir[1]))];
      S.kbCursor = true;
      return;
    }
    // held down, the frame loop keeps walking (see frame), so the key's own repeats are not needed
    if (e.repeat) return;
    S.held = { key: k, dir, high: e.shiftKey };
    return step(m, dir, e.shiftKey);
  }
  if (S.tool !== 'walk' && S.cursor) {
    S.kbCursor = true;
    if (k === 'pageup' || k === 'pagedown') {
      // the cursor goes up into the air, or down into a stack, one level at a time
      e.preventDefault();
      const t = at(grid(), ...S.cursor)!;
      S.kbLevel = Math.max(0, Math.min(LIMITS.stack - 1, (S.kbLevel ?? t.b.length) + (k === 'pageup' ? 1 : -1)));
      return;
    }
    const aim = (k === ' ' || k === 'delete' || k === 'backspace') && kbAim(k === ' ' ? 'build' : 'remove');
    if (aim) {
      e.preventDefault();
      return act(aim.at, k === ' ' ? 'build' : 'remove', aim.z);
    }
  }
});

/**
 * One step by the keyboard, onto the floor beside that is nearest in level: the ground, a roof a level up, or a jump down
 * when nothing nearer can be reached. With Shift, the highest instead: up a ladder onto a roof, or over an arch.
 */
addEventListener('keyup', (e) => {
  if (S.held?.key === e.key.toLowerCase()) S.held = null;
});
addEventListener('blur', () => (S.held = null));

function step(m: RP, [dx, dy]: XY, high = false) {
  const now = performance.now();
  if (now - S.lastStep < 110) return;
  S.lastStep = now;
  S.through = null;
  const from = S.pending ?? [m.v.x, m.v.y, m.v.z];
  const g = grid();
  const [x, y] = [from[0] + dx, from[1] + dy];
  const b = at(g, x, y);
  const levels = b ? [...floors(b), ...(isWater(b) && shallow(g, x, y) ? [0] : [])] : [];
  const ok = levels.filter((z) => findPath(g, from, [x, y, z])?.length === 1).sort((p, q) => Math.abs(p - from[2]) - Math.abs(q - from[2]));
  const z = high ? Math.max(...ok) : ok[0];
  if (!ok.length) {
    crossed(x, y);
    return false; // blocked: a held key stops here, so the mark shows once
  }
  S.pending = [x, y, z];
  send({ type: 'walk', x, y, z });
}

/** F: sit on a seat next to the character, go through a door next to it, or read the notice board. */
function useNearby(m: RP) {
  const g = grid();
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = m.v.x + dx, y = m.v.y + dy;
    const t = at(g, x, y);
    if (t?.i === 'board') return openBoard();
    if (t?.i && item(t.i)?.seat && (dx || dy)) return send({ type: 'sit', x, y });
    if ((t?.i === 'door' || t?.i === 'exit') && (dx || dy)) return toDoor(m, [x, y]);
    if (usable(t?.i) && (dx || dy)) return use([x, y]);
  }
  sitDown(); // nothing to use here: sit down where it stands
}

/** Sits down on the ground where I stand: any walk stands me up again. */
function sitDown() {
  const m = me();
  if (m && !m.v.sit) send({ type: 'sit', x: m.v.x, y: m.v.y });
}

// ---------- the frame loop ----------

/** The start screens show a made-up island behind the panel, drawn as the real one is, drifting slowly. */
let backdrop: Island | null = null;
let backdropShown = false; // the terrain cache holds the made-up island, so the real one must redraw
function drawBackdrop(now: number, reduced: boolean) {
  backdrop ??= generate(5, 'small', '', '0'.repeat(32));
  if (!backdropShown) R.dirty = true;
  backdropShown = true;
  R.tw = R.W >= 900 ? 48 : 36;
  const t = reduced ? 0 : now / 40000; // one slow loop round the island in about four minutes
  const c = (backdrop.w - 1) / 2;
  R.cam = { x: c + Math.cos(t) * 5, y: c + Math.sin(t) * 5 };
  R.draw({
    island: backdrop, inside: false, enterT0: -1e9, players: [], me: undefined, now, reduced, ring: null, crossed: null, anims: [],
    claim: null, burst: null, hearts: null, gift: null, freed: null, joinT0: -1e9, pets: new Map(), part: clockPart(new Date()), season: seasonOf(new Date()), weather: null, rainbow: false,
  });
}

function frame() {
  requestAnimationFrame(frame);
  const is = S.island;
  if (!is) {
    if (!$('start').hidden || !$('character').hidden) drawBackdrop(performance.now(), reducedMotion.matches);
    return;
  }
  if (backdropShown) {
    backdropShown = false;
    R.dirty = true;
  }
  if ($('hud').hidden && $('character').hidden) return;
  const now = performance.now();
  const reduced = reducedMotion.matches;
  const g = grid();
  for (const rp of S.players.values()) {
    // a fall nearby: a slide whistle down and a bump. Only in the same place, and within hearing on the island
    const m = me();
    const near = m && rp.v.room === m.v.room && (rp.v.room >= 0 || Math.max(Math.abs(rp.fx - m.fx), Math.abs(rp.fy - m.fy)) <= LIMITS.hearing);
    if (advance(rp, gridOf(is, rp.v.room), now, reduced)) {
      R.motions.push(reduced ? 'fall-still' : 'fall-tumble');
      if (near) play('fall', rp.path[0]?.air ?? 400);
    }
  }
  sitPets(now);
  setMood(myRoom() >= 0 ? 'room' : partNow() === 'night' ? 'night' : 'day');
  if (S.villager) advance(S.villager.rp, is, now, reduced);
  S.leaving = S.leaving.filter((rp) => now - rp.leaveT0! < 200);
  S.anims = S.anims.filter((a) => {
    const live = now - a.t0 < 130;
    if (!live) R.dirty = true;
    return live;
  });
  if (S.claim && now - S.claim.t0 > 600) {
    S.claim = null;
    R.dirty = true;
  }
  // zoom steps take 150 ms; the view glides back to the character in 250 ms
  const target = ZOOMS[S.zoom];
  if (S.zoomFrom) {
    const k = Math.min(1, (now - S.zoomFrom.t0) / (reduced ? 1 : 150));
    R.tw = S.zoomFrom.tw + (target - S.zoomFrom.tw) * (1 - (1 - k) ** 3);
    if (k >= 1) S.zoomFrom = null;
  } else R.tw = target;
  if (S.panFrom) {
    const k = Math.min(1, (now - S.panFrom.t0) / (reduced ? 1 : 250));
    const e = 1 - (1 - k) ** 4;
    S.pan = { x: S.panFrom.x * (1 - e), y: S.panFrom.y * (1 - e) };
    if (k >= 1) S.panFrom = null;
  }
  // with the chat open (and a phone keyboard up), keep the character in the space above the chat
  let focus = 0;
  if (!$('chat').hidden) {
    const top = $('chat').getBoundingClientRect().top - canvas.getBoundingClientRect().top;
    focus = Math.min(0, (64 + top) / 2 - R.H / 2);
  }
  S.focus = reduced ? focus : S.focus + (focus - S.focus) * 0.25;
  const m = me();
  // the walk up to a door has ended: go through it
  if (S.through && m && !m.path.length && nextTo(m.v, S.through)) use(S.through);
  // a step key held down: the next step goes out just before this one ends, so the walk does not stop between tiles
  if (S.held && m && !S.pending && m.path.reduce((t, s) => t + s.ms!, 0) - (now - m.stepT0) < 80) {
    if (!$('chat').hidden || document.querySelector('dialog[open]') || step(m, S.held.dir, S.held.high) === false) S.held = null;
  }
  const d = S.focus / (R.tw / 2);
  // the view follows the character on the island; a room, which fits the screen, stays centred
  const [cx, cy] = myRoom() >= 0 ? [(g.w - 1) / 2 - 0.5, (g.w - 1) / 2 - 0.5] : m ? [m.fx, m.fy] : [0, 0];
  const [vcx, vcy] = toView(g.w, [cx, cy]);
  // up a tall build the view climbs along: one block up is 1.2 tiles of screen depth, split over x and y. Through my own
  // fall it holds still, so I see myself tumble, and from the landing it glides there in 250 ms, as it glides back after a pan
  const vz = S.viewZ;
  if (m) {
    const air = m.path[0]?.how === 'fall' && !!m.land && now < m.land.t0;
    if (air) vz.held = true;
    else {
      if (vz.held) Object.assign(vz, { held: false, from: vz.z, t0: now });
      const k = Math.min(1, (now - vz.t0) / (reduced ? 1 : 250));
      vz.z = vz.from + (m.fz - vz.from) * (1 - (1 - k) ** 4);
    }
  }
  const up = myRoom() < 0 && m ? 0.6 * Math.max(0, vz.z - 1) : 0;
  if (m) R.cam = { x: vcx + S.pan.x - d - up, y: vcy + S.pan.y - d - up };
  let ring: { x: number; y: number; bad: boolean; z: number; air: boolean } | null = null;
  const build = S.tool === 'build';
  const aim = S.tool === 'walk' ? null : S.kbCursor ? kbAim(S.tool) : S.hover && (build ? S.hover.build : S.hover.remove);
  if (aim && m) {
    const { at: [x, y], z } = aim;
    const t = at(g, x, y)!;
    const zs = here().filter((q) => q.v.x === x && q.v.y === y).map((q) => q.v.z);
    if (myRoom() < 0 && S.villager?.info.x === x && S.villager.info.y === y) zs.push(...floors(t), height(t)); // its tile stays
    const occupied = inTheWay(t, zs, build ? (S.selected === WATER ? 'all' : item(S.selected) ? 'thing' : z ?? t.b.length) : z ?? (t.i ? 'thing' : t.b.length - 1));
    const rights = canBuildAt(is, x, y, m.v.fp, m.v.room);
    const bad = build
      ? !!(placeDeny(g, x, y, S.selected, z) || occupied || !rights)
      : !!(removeDeny(g, x, y, z) || occupied || !rights);
    // the ring lies where the block would stand, or on the block that would come off; a path's on the ground it lies in
    let rz = build ? z ?? (item(S.selected) ? height(t) : t.b.length) : z !== undefined ? z + 1 : t.i ? height(t) : t.b.length;
    if (laid(t) && rz === run(t)) rz--;
    const air = build && !isWater(t) && rz > 0 && (t.b[rz - 1] ?? AIR) === AIR;
    const [vx, vy] = toView(g.w, [x, y]);
    ring = { x: vx, y: vy, bad, z: rz, air };
  }
  const v = <T extends { x: number; y: number }>(o: T): T => {
    const [x, y] = toView(g.w, [o.x, o.y]);
    return { ...o, x, y };
  };
  R.draw({
    island: viewGrid(), inside: myRoom() >= 0, enterT0: S.enterT0, rot: turns(),
    players: [...here(), ...villagerHere(), ...S.leaving.filter((p) => p.v.room === myRoom())].map(inView), me: m && inView(m), now, reduced,
    ring: S.photo ? null : ring, crossed: S.crossed && !S.photo ? v(S.crossed) : null,
    anims: S.anims.map(v), claim: S.claim, burst: S.burst, hearts: S.hearts, joinT0: S.joinT0,
    site: S.site && myRoom() < 0 && !S.photo ? viewSquare(is.w, S.site[0], S.site[1]) : null,
    names: !S.photo || photoNames.checked,
    foot: ((a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]])(toView(g.w, [0, 1]), toView(g.w, [0, 0])), // beds run along the island's +y
    siteIn: reduced ? Math.min(1, (now - S.siteT0) / 150) : 1 - (1 - Math.min(1, (now - S.siteT0) / 150)) ** 4, // its fade in
    todo: S.todo && myRoom() < 0 && !S.photo ? { at: viewSquare(is.w, S.todo.at[0], S.todo.at[1]), work: S.todo.work.map((p) => toView(is.w, p, turns())) } : null,
    gift: S.gift,
    freed: S.freed && myRoom() < 0 ? { ...viewSquare(is.w, S.freed.x, S.freed.y), t0: S.freed.t0 } : null,
    pets: new Map(is.plots.filter((p) => p.pet && p.owner).map((p) => [p.owner!.fp, p.pet!])),
    part: partNow(),
    season: seasonOf(new Date()),
    day: dayOf(Date.now()),
    weather: S.weather,
    rainbow: S.rainbow,
  });
}

new ResizeObserver(() => {
  R.resize();
  if (S.island) renderHud();
}).observe(canvas);
reducedMotion.addEventListener('change', () => (R.dirty = true));
document.addEventListener('visibilitychange', () => (R.dirty = true));
requestAnimationFrame(frame);

// ---------- sound ----------

{
  const saved = store.get<{ effects: boolean; music: boolean }>('sofa.sound');
  if (saved) setSound(saved.effects !== false, saved.music !== false);
  const fx = $<HTMLInputElement>('sound-effects');
  const music = $<HTMLInputElement>('sound-music');
  fx.checked = sound.effects;
  music.checked = sound.music;
  fx.onchange = music.onchange = () => {
    setSound(fx.checked, music.checked);
    store.set('sofa.sound', { effects: fx.checked, music: music.checked });
  };
  // browsers allow sound only once the player has touched the page
  addEventListener('pointerdown', () => void unlock(), { once: true });
  addEventListener('keydown', () => void unlock(), { once: true });
}

// ---------- start ----------

function start() {
  const hash = location.hash.slice(1);
  const code = CODE_RE.test(hash) ? hash : '';
  const go = () => {
    if (code) {
      S.code = code;
      connect({ type: 'join', key: playerKey(), char: char()!, code }, '');
    } else show('start');
  };
  // opening an island link skips the start screen
  if (!char()) openChar(go);
  else go();
}
start();
// a pasted island link while on the start screen joins that island
addEventListener('hashchange', () => {
  if (!S.island && CODE_RE.test(location.hash.slice(1)) && !$('start').hidden) start();
});

// a small window for the browser tests: where tiles are on screen, and what the game knows
const hook = {
  S,
  R,
  sound,
  tile(x: number, y: number) {
    const [sx, sy] = R.tileScreen(viewGrid(), ...toView(grid().w, [x, y]));
    const r = canvas.getBoundingClientRect();
    return { x: r.left + sx, y: r.top + sy };
  },
  /** The tile a tap at this page point lands on, on the island or in the room. */
  /** The tile a tap at a page point lands on, or null where it would land on another character, as tap() sees it. */
  pickAt(px: number, py: number) {
    const r = canvas.getBoundingClientRect();
    if (R.pickPlayer([...here().filter((p) => p.v.id !== S.me), ...villagerHere()].map(inView), px - r.left, py - r.top)) return null;
    const h = R.pick(viewGrid(), px - r.left, py - r.top);
    return h && toWorld(grid().w, [h.x, h.y]);
  },
  /** Where a point (x, y on the grid, z in blocks) is drawn on the page. */
  point(x: number, y: number, z: number) {
    const [vx, vy] = toView(grid().w, [x, y]);
    const r = canvas.getBoundingClientRect();
    const [sx, sy] = R.P(vx, vy, z);
    return { x: r.left + sx, y: r.top + sy };
  },
  me: () => me()?.v,
  /** Where a character's body is drawn on screen. */
  playerSpot(id: string) {
    const rp = inView(S.players.get(id)!);
    R.useScreen();
    const [sx, sy] = R.P(rp.fx, rp.fy, rp.fz + 1);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + sx, y: r.top + sy };
  },
  players: () => [...S.players.values()].map((p) => p.v),
  siteWork: (x: number, y: number) => siteWork(S.island!, x, y),
  settled: () => [...S.players.values()].every((p) => !p.path.length) && !S.anims.length,
  plots: (): Plot[] => S.island?.plots ?? [],
  room: myRoom,
  grid,
  send,
  /** The island the next Create makes, as if rerolled to it. */
  setSeed(n: number) {
    seed = n;
    drawPreview();
  },
};
(window as unknown as { __sofa: typeof hook }).__sofa = hook;
