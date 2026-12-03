import { block, COLOURS, HATS, item, LIMITS, placeables, REQUESTS, SIZES, SKIN_TONES, type Size } from '../shared/content.ts';
import { at, canBuildAt, findPath, height, placeDeny, plotAt, removeDeny, type Island, type Plot, type Tile } from '../shared/island.ts';
import { CODE_RE, type Char, type ClientMsg, type ServerMsg } from '../shared/protocol.ts';
import { advance, besideTile, drawIcon, newRP, Renderer, walkTo, type Anim, type RP, type XY } from './render.ts';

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
  hover: null as XY | null,
  crossed: null as { x: number; y: number; until: number } | null,
  anims: [] as Anim[],
  claim: null as { plot: number; t0: number } | null,
  burst: null as { t0: number } | null,
  hearts: null as { id: string; t0: number } | null,
  joinT0: -1e9,
  muted: new Set<string>(),
  whisperTo: '',
  pending: null as XY | null,
  pan: { x: 0, y: 0 },
  panFrom: null as { x: number; y: number; t0: number } | null,
  zoom: phone ? 5 : 3,
  zoomFrom: null as { tw: number; t0: number } | null,
  lastJoin: null as ClientMsg | null,
  retries: 0,
  closing: false,
  hint: -1,
  typingSent: false,
  lastStep: 0,
  kbCursor: false, // the tile cursor shows once the keyboard moves it
  focus: 0, // how far above the middle the character is drawn, to stay clear of the open chat
};

const canvas = $<HTMLCanvasElement>('game');
const R = new Renderer(canvas);
R.tw = ZOOMS[S.zoom];

const me = () => S.players.get(S.me);
const myPlot = (): number => S.island ? S.island.plots.findIndex((p) => p.owner && p.owner.fp === me()?.v.fp) : -1;
const char = (): Char | null => store.get<Char>('sofa.char');

// ---------- screens and states ----------

function show(screen: 'start' | 'character' | 'hud' | null) {
  for (const id of ['start', 'character']) $(id).hidden = screen !== id;
  $('hud').hidden = screen !== 'hud' && !(screen === 'character' && S.island);
  if (screen === 'start') renderStart();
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

function buildCharForm() {
  const c = char() ?? { name: '', skin: 1, colour: 'purple', hat: 'none', motto: '' };
  $<HTMLInputElement>('char-name').value = c.name;
  $<HTMLInputElement>('char-motto').value = c.motto;
  const radios = (box: string, name: string, list: { value: string; label: string; colour?: string; hint?: string }[], current: string) => {
    $(box).replaceChildren(...list.map((o) => {
      const input = el('input', { type: 'radio', name, value: o.value, checked: o.value === current });
      input.setAttribute('aria-label', o.label);
      const span = el('span', {}, ...(o.colour ? [] : [o.label]), ...(o.hint ? [el('small', {}, o.hint)] : []));
      if (o.colour) span.style.background = o.colour;
      return el('label', { title: o.label }, input, span);
    }));
  };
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
  drawIcon($<HTMLCanvasElement>('char-preview'), { char: { ...c, name: c.name || ' ', id: 'preview', fp: '', x: 0, y: 0, sit: false, idle: false, host: false, noBuild: false } });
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
  drawIcon($<HTMLCanvasElement>('start-me'), { char: { ...c, id: 'me', fp: '', x: 0, y: 0, sit: false, idle: false, host: false, noBuild: false } });
  const auto = store.get<{ save: { island: { name: string } }; at: number }>('sofa.autosave');
  $('continue').hidden = !auto;
  if (auto) $('continue').textContent = `Continue "${auto.save.island.name}" from the autosave`;
  if (!$('sizes').childElementCount) {
    $('sizes').replaceChildren(...(Object.keys(SIZES) as Size[]).map((k) => el('label', {},
      el('input', { type: 'radio', name: 'size', value: k, checked: k === 'medium' }),
      el('span', {}, `${SIZES[k].label}${k === 'medium' ? ' (default)' : ''}`, el('small', {}, `${SIZES[k].grid}×${SIZES[k].grid} · suggested for ${SIZES[k].players} players`)))));
  }
}

$('edit-char').onclick = () => openChar(() => show('start'));
$('create-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>('island-name').value.trim().slice(0, LIMITS.islandName);
  $('island-error').hidden = !!name;
  if (!name) return $('island-name').focus();
  const size = ($('create-form').querySelector('input[name="size"]:checked') as HTMLInputElement).value as Size;
  connect({ type: 'create', key: playerKey(), char: char()!, name, size }, name);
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
  S.closing = false;
  S.lastJoin = first;
  S.name = name;
  state(name ? `Joining island… ${name}` : 'Joining island…');
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  S.ws = ws;
  let welcomed = false;
  let failed = false;
  ws.onopen = () => ws.send(JSON.stringify(first));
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
      for (const v of m.players) S.players.set(v.id, newRP(v, m.island, now, false));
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
      return state(STATES[m.reason], { label: 'Back to start', run: backToStart });
    case 'joined': {
      const rp = newRP(m.player, is!, now, true);
      S.players.set(m.player.id, rp);
      syncPets(now, rp);
      R.motions.push(reducedMotion.matches ? 'arrive-fade' : 'arrive-drop');
      logLine(`${m.player.name} joined the island.`);
      renderPlayers();
      break;
    }
    case 'left': {
      const rp = S.players.get(m.id);
      if (!rp) break;
      S.players.delete(m.id);
      rp.leaveT0 = now;
      S.leaving.push(rp);
      logLine(`${rp.v.name} left the island.`);
      renderPlayers();
      break;
    }
    case 'player': {
      const rp = S.players.get(m.player.id);
      if (rp) rp.v = { ...m.player, x: rp.v.x, y: rp.v.y, sit: rp.v.sit };
      renderPlayers();
      break;
    }
    case 'moved': {
      const rp = S.players.get(m.id);
      if (!rp || !is) break;
      walkTo(rp, is, m.x, m.y, m.sit, now);
      Object.assign(rp.v, { x: m.x, y: m.y, sit: m.sit });
      if (m.id === S.me) {
        S.pending = null;
        if (S.pan.x || S.pan.y) S.panFrom = { ...S.pan, t0: now };
        if (S.hint === 0) setHint(1);
        updatePrompt();
      }
      break;
    }
    case 'tile': {
      if (!is) break;
      const old = at(is, m.x, m.y)!;
      is.tiles[m.y * is.w + m.x] = m.tile;
      const anim = tileAnim(old, m.tile, m.x, m.y, now);
      if (anim) {
        S.anims.push(anim);
        R.motions.push(`${anim.kind}-${reducedMotion.matches ? 'fade' : anim.kind === 'place' ? 'drop' : 'shrink'}`);
      }
      R.dirty = true;
      if (m.by === S.me && S.hint === 2 && anim?.kind === 'place') setHint(3);
      break;
    }
    case 'chat': {
      if (S.muted.has(m.from)) break;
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
      m.plots.forEach((p, i) => {
        if (p.owner && !before[i]?.owner) {
          S.claim = { plot: i, t0: now };
          R.motions.push(reducedMotion.matches ? 'claim-still' : 'claim-draw');
        }
        if (p.pet && !before[i]?.pet && p.owner) {
          const owner = [...S.players.values()].find((q) => q.v.fp === p.owner!.fp);
          if (owner) {
            S.hearts = { id: owner.v.id, t0: now };
            R.motions.push(reducedMotion.matches ? 'hearts-fade' : 'hearts-rise');
          }
        }
      });
      syncPets(now);
      R.dirty = true;
      updatePrompt();
      renderPlayers();
      renderBoard();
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
      download(m.save);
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
  if (now_.b.length > old.b.length) return { kind: 'place', thing: now_.b[now_.b.length - 1], x, y, z: now_.b.length - 1, t0 };
  if (now_.b.length < old.b.length) return { kind: 'remove', thing: old.b[old.b.length - 1], x, y, z: now_.b.length, t0 };
  return null;
}

/** Pets follow their owner; an owner who returns gets a hop. */
function syncPets(now: number, arrived?: RP) {
  const is = S.island!;
  for (const rp of S.players.values()) {
    const has = is.plots.some((p) => p.pet && p.owner?.fp === rp.v.fp);
    if (has && !rp.pet) {
      const [tx, ty] = besideTile(is, rp.v.x, rp.v.y);
      rp.pet = { x: tx, y: ty, tx, ty, hopT0: rp === arrived ? now : -1e9 };
      if (rp === arrived) R.motions.push(reducedMotion.matches ? 'pet-still' : 'pet-hop');
    }
    if (!has) rp.pet = null;
  }
}

const DENY: Record<string, string> = {
  'plots-full': 'All six plots are taken. The host can free one.',
  taken: 'Someone already lives here. Look for a free plot.',
  hasplot: 'You already have a home.',
  nobuild: 'The host switched building off for you.',
  name: "That name's already taken here. Try another.",
  undo: 'Nothing to undo.',
  'pet-locked': 'Plant 3 trees on shared land first.',
  'pet-home': 'Claim a plot first. Your pet will live there.',
  'pet-has': 'You already have a pet.',
  seat: 'Someone is sitting there.',
  whisper: 'That player has left.',
  locked: 'Finish a request on the notice board to unlock that.',
  full: 'That stack is as high as it goes.',
};

function onDeny(reason: string, x?: number, y?: number, name?: string) {
  if (reason === 'plot') return toast(`This is ${name}'s plot. Ask them for building rights.`);
  if (reason === 'host' || reason === 'rights' || reason === 'hand') return;
  if (DENY[reason]) toast(DENY[reason]);
  if (x !== undefined && y !== undefined) crossed(x, y);
  if (reason === 'blocked') S.pending = null;
}

function crossed(x: number, y: number) {
  S.crossed = { x, y, until: performance.now() + 700 };
}

function download(save: unknown) {
  const blob = new Blob([JSON.stringify(save, null, 1)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `${(S.island?.name ?? 'island').replace(/[^\w-]+/g, '-')}.sofalobby.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- HUD ----------

function renderHud() {
  const is = S.island;
  if (!is) return;
  $('island-name-label').textContent = is.name;
  $('star').hidden = !is.unlocked.includes('star');
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === S.tool));
  const all = placeables(is.unlocked);
  S.recent = S.recent.filter((t) => all.includes(t));
  for (const t of all) if (S.recent.length < 5 && !S.recent.includes(t)) S.recent.push(t);
  const n = innerWidth < 380 ? 4 : 5;
  const building = S.tool === 'build';
  $('slots').hidden = !building;
  $('more-btn').hidden = !building;
  if (!building) closeDrawer();
  const slot = (t: string, i?: number) => {
    const label = block(t)?.label ?? item(t)?.label ?? t;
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
  if (t !== 'walk' && !S.cursor && me()) S.cursor = [me()!.v.x + 1, me()!.v.y];
  renderHud();
}

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.onclick = () => setTool(b.dataset.tool as Tool);
$('zoom-in').onclick = () => zoom(1);
$('zoom-out').onclick = () => zoom(-1);
$('undo').onclick = () => send({ type: 'undo' });

function zoom(d: number) {
  const z = Math.max(0, Math.min(ZOOMS.length - 1, S.zoom + d));
  if (z === S.zoom) return;
  S.zoomFrom = { tw: R.tw, t0: performance.now() };
  S.zoom = z;
}

function openDrawer() {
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
  setTimeout(() => { d.hidden = true; d.classList.remove('leaving'); }, 250);
}
$('more-btn').onclick = () => ($('drawer').hidden ? openDrawer() : closeDrawer());

/** The claim button shows while standing on a free plot site without a home. */
function updatePrompt() {
  const is = S.island;
  const m = me();
  const b = $<HTMLButtonElement>('prompt-btn');
  if (!is || !m) return;
  const p = plotAt(is, m.v.x, m.v.y);
  const show = p >= 0 && !is.plots[p].owner && myPlot() < 0;
  $('prompt').hidden = !show;
  if (show) {
    b.textContent = 'Claim this plot as your home';
    b.onclick = () => send({ type: 'claim', plot: p });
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
  renderPlayers();
  openDialog('menu');
};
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
$('delete-autosave').onclick = () => {
  if (!store.get('sofa.autosave')) return toast('There is no autosave on this device.');
  if (confirm('Delete the autosave on this device?')) {
    store.del('sofa.autosave');
    toast('Autosave deleted');
  }
};
$('menu-char').onclick = () => {
  $<HTMLDialogElement>('menu').close();
  openChar(() => show('hud'));
};
$('leave').onclick = () => backToStart();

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
      if (S.host) {
        li.append(el('button', { type: 'button', textContent: v.noBuild ? 'Allow building' : 'Building off', onclick: () => send({ type: 'nobuild', id: v.id, on: !v.noBuild }) }));
        li.append(el('button', { type: 'button', className: 'ink', textContent: 'Kick', onclick: () => confirm(`Remove ${v.name} from the island?`) && send({ type: 'kick', id: v.id }) }));
        li.append(el('button', { type: 'button', className: 'ink', textContent: 'Ban', onclick: () => confirm(`Ban ${v.name} while the island runs?`) && send({ type: 'ban', id: v.id }) }));
      }
    }
    return li;
  });
  $('player-list').replaceChildren(...rows);
  if (S.host) {
    const homeless = [...S.players.values()].filter((rp) => !is.plots.some((p) => p.owner?.fp === rp.v.fp));
    $('host-plots').hidden = !is.plots.some((p) => p.owner);
    $('plot-list').replaceChildren(...is.plots.flatMap((p, i) => {
      if (!p.owner) return [];
      const sel = el('select', {}, el('option', { value: '', textContent: 'Hand to…' }), ...homeless.map((rp) => el('option', { value: rp.v.id, textContent: rp.v.name })));
      sel.setAttribute('aria-label', `Hand ${p.owner.name}'s plot to`);
      sel.onchange = () => sel.value && confirm(`Hand ${p.owner!.name}'s plot to ${S.players.get(sel.value)?.v.name}?`) && send({ type: 'hand', plot: i, id: sel.value });
      return el('li', {}, el('span', { className: 'name' }, `${p.owner.name}'s plot`),
        el('button', { type: 'button', className: 'ink', textContent: 'Free', onclick: () => confirm(`Free ${p.owner!.name}'s plot?`) && send({ type: 'free', plot: i }) }),
        sel);
    }));
  }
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
    }
  } else {
    actions.push(el('button', { type: 'button', textContent: 'Edit character', onclick: () => { $<HTMLDialogElement>('card').close(); openChar(() => show('hud')); } }));
  }
  $('card-actions').replaceChildren(...actions);
  openDialog('card');
}

function renderBoard() {
  const is = S.island;
  if (!is) return;
  const visible = REQUESTS.filter((r) => !r.minPlayers || S.players.size >= r.minPlayers);
  const open = visible.filter((r) => (is.progress[r.id] ?? 0) < r.goal);
  $('requests').replaceChildren(...visible.map((r) => {
    const n = Math.min(r.goal, is.progress[r.id] ?? 0);
    const done = n >= r.goal;
    const bar = el('progress', { max: r.goal, value: n });
    bar.setAttribute('aria-label', `${r.text}: ${n} of ${r.goal}`);
    return el('li', {}, el('span', { className: done ? 'name done' : 'name' }, r.text), el('span', {}, `${n} of ${r.goal}`), bar, el('span', { className: 'reward' }, `Reward: ${r.reward}`));
  }));
  $('requests-done').hidden = open.length > 0;
  const adopt = $('adopt');
  const mine = myPlot();
  if (!is.unlocked.includes('pet')) adopt.replaceChildren();
  else if (mine < 0) adopt.replaceChildren(el('p', {}, 'A pet is ready for adoption. Claim a plot first: your pet will live there.'));
  else if (is.plots[mine].pet) adopt.replaceChildren(el('p', {}, 'Your pet lives on your plot and follows you around.'));
  else adopt.replaceChildren(el('button', { type: 'button', className: 'main', textContent: 'Adopt the pet', onclick: () => send({ type: 'adopt' }) }));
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
    if (e.pointerType === 'mouse' && S.tool !== 'walk' && S.island) S.hover = R.pick(S.island, ...local(e));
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
  const who = R.pickPlayer([...S.players.values()].filter((p) => p.v.id !== S.me), sx, sy);
  if (who && S.tool === 'walk' && !secondary) return openCard(who.v.id);
  const t = R.pick(is, sx, sy);
  if (!t) return;
  act(t, secondary ? 'remove' : S.tool);
}

/** Does the tapped tile ask for walking, sitting, the notice board, placing or removing? */
function act([x, y]: XY, tool: Tool) {
  const is = S.island!;
  const m = me();
  if (!m) return;
  S.cursor = tool === 'walk' ? S.cursor : [x, y];
  if (tool === 'build') return send({ type: 'place', x, y, thing: S.selected });
  if (tool === 'remove') return send({ type: 'remove', x, y });
  const t = at(is, x, y)!;
  if (t.i === 'board') return openBoard();
  if (t.i && item(t.i)?.seat) return send({ type: 'sit', x, y });
  const p = plotAt(is, x, y);
  if (p >= 0 && myPlot() < 0 && is.plots.every((q) => q.owner)) toast(DENY['plots-full']);
  const taken = (tx: number, ty: number) => [...S.players.values()].some((q) => q !== m && q.v.x === tx && q.v.y === ty);
  if (!findPath(is, [m.v.x, m.v.y], [x, y], { blocked: taken })) {
    crossed(x, y);
    R.motions.push('way-blocked');
    return;
  }
  send({ type: 'walk', x, y });
}

const DIRS: Record<string, XY> = {
  w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0],
};

document.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  // shortcuts are off while typing and while a dialog or another screen is open
  if (!S.island || !$('character').hidden || document.querySelector('dialog[open]')) return;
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
  if (k === '+' || k === '=') return zoom(1);
  if (k === '-' || k === '_') return zoom(-1);
  if (/^[1-9]$/.test(k)) {
    const t = S.recent[Number(k) - 1];
    if (t && Number(k) <= (innerWidth < 380 ? 4 : 5)) pick(t);
    return;
  }
  if (k === 'f') return useNearby(m);
  const dir = DIRS[k];
  if (dir) {
    e.preventDefault();
    const walking = S.tool === 'walk' || !k.startsWith('arrow');
    if (!walking) {
      const c = S.cursor ?? [m.v.x, m.v.y];
      const is = S.island;
      S.cursor = [Math.max(0, Math.min(is.w - 1, c[0] + dir[0])), Math.max(0, Math.min(is.w - 1, c[1] + dir[1]))];
      S.kbCursor = true;
      return;
    }
    return step(m, dir);
  }
  if (S.tool !== 'walk' && S.cursor) {
    S.kbCursor = true;
    if (k === ' ') {
      e.preventDefault();
      return act(S.cursor, 'build');
    }
    if (k === 'delete' || k === 'backspace') {
      e.preventDefault();
      return act(S.cursor, 'remove');
    }
  }
});

function step(m: RP, [dx, dy]: XY) {
  const now = performance.now();
  if (now - S.lastStep < 110) return;
  S.lastStep = now;
  const from = S.pending ?? [m.v.x, m.v.y];
  const to: XY = [from[0] + dx, from[1] + dy];
  const is = S.island!;
  const a = at(is, ...from), b = at(is, ...to);
  if (!a || !b || !findPath(is, from, to)) {
    crossed(...to);
    return;
  }
  S.pending = to;
  send({ type: 'walk', x: to[0], y: to[1] });
}

/** F: sit on a seat next to the character, or read the notice board. */
function useNearby(m: RP) {
  const is = S.island!;
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = m.v.x + dx, y = m.v.y + dy;
    const t = at(is, x, y);
    if (t?.i === 'board') return openBoard();
    if (t?.i && item(t.i)?.seat && (dx || dy)) return send({ type: 'sit', x, y });
  }
  toast('Stand next to a sofa, bench or the notice board, then press F.');
}

// ---------- the frame loop ----------

function frame() {
  requestAnimationFrame(frame);
  const is = S.island;
  if (!is || $('hud').hidden && $('character').hidden) return;
  const now = performance.now();
  const reduced = reducedMotion.matches;
  for (const rp of S.players.values()) advance(rp, is, now, reduced);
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
  const d = S.focus / (R.tw / 2);
  if (m) R.cam = { x: m.fx + S.pan.x - d, y: m.fy + S.pan.y - d };
  let ring: { x: number; y: number; bad: boolean } | null = null;
  const spot = S.tool !== 'walk' ? (S.kbCursor ? S.cursor : S.hover) : null;
  if (spot && m) {
    const [x, y] = spot;
    const occupied = [...S.players.values()].some((q) => q.v.x === x && q.v.y === y);
    const bad = S.tool === 'build'
      ? !!(placeDeny(is, x, y, S.selected) || occupied || !canBuildAt(is, x, y, m.v.fp))
      : !!(removeDeny(is, x, y) || occupied || !canBuildAt(is, x, y, m.v.fp));
    ring = { x, y, bad };
  }
  R.draw({
    island: is, players: [...S.players.values(), ...S.leaving], me: m, now, reduced, ring, crossed: S.crossed,
    anims: S.anims, claim: S.claim, burst: S.burst, hearts: S.hearts, joinT0: S.joinT0,
    pets: new Set(is.plots.filter((p) => p.pet && p.owner).map((p) => p.owner!.fp)),
  });
}

new ResizeObserver(() => {
  R.resize();
  if (S.island) renderHud();
}).observe(canvas);
reducedMotion.addEventListener('change', () => (R.dirty = true));
document.addEventListener('visibilitychange', () => (R.dirty = true));
requestAnimationFrame(frame);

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
  tile(x: number, y: number) {
    const [sx, sy] = R.tileScreen(S.island!, x, y);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + sx, y: r.top + sy };
  },
  me: () => me()?.v,
  /** Where a character's body is drawn on screen. */
  playerSpot(id: string) {
    const rp = S.players.get(id)!;
    R.useScreen();
    const [sx, sy] = R.P(rp.fx, rp.fy, rp.fz + 1);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + sx, y: r.top + sy };
  },
  players: () => [...S.players.values()].map((p) => p.v),
  settled: () => [...S.players.values()].every((p) => !p.path.length) && !S.anims.length,
  plots: (): Plot[] => S.island?.plots ?? [],
  send,
};
(window as unknown as { __sofa: typeof hook }).__sofa = hook;
