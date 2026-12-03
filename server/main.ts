// One port: the game page, /healthz and the game socket at /ws.
// The log holds events only: never names, mottos, chat or addresses.

import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_LOAD } from '../shared/protocol.ts';
import { Lobby } from './game.ts';

const env = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

const PORT = env('PORT', 8080);
const DIST = resolve(process.env.STATIC_DIR ?? join(import.meta.dirname, '..', 'dist'));
// the address people open, such as https://sofa.example.com; link previews need it. Empty leaves those links relative
const PUBLIC_URL = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, '');
if (PUBLIC_URL && !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(PUBLIC_URL)) throw new Error('PUBLIC_URL must look like https://sofa.example.com');
const lobby = new Lobby({
  maxPlayers: env('MAX_PLAYERS', 6),
  maxIslands: env('MAX_ISLANDS', 20),
  expiryMs: env('ISLAND_EXPIRY_SECONDS', 600) * 1000,
  autosaveMs: env('AUTOSAVE_SECONDS', 60) * 1000,
  idleMs: env('IDLE_SECONDS', 120) * 1000,
  ratePerSec: env('RATE_PER_SECOND', 15),
  rateBurst: env('RATE_BURST', 40),
  wishMs: env('PET_WISH_SECONDS', 120) * 1000,
  villagerMs: env('VILLAGER_SECONDS', 300) * 1000,
});

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const HEADERS = {
  // no page code writes HTML from strings, so Trusted Types can refuse every such sink
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain', ...HEADERS }).end('ok');
    return;
  }
  try {
    let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
    if (file !== DIST && !file.startsWith(DIST + sep)) throw new Error('outside');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    let body: Buffer | string = await readFile(file);
    if (extname(file) === '.html') body = body.toString().replaceAll('https://sofa-lobby.invalid', PUBLIC_URL);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': file.includes(`${DIST}/assets/`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...HEADERS,
    }).end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, HEADERS).end('Not found');
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_LOAD });
const alive = new WeakSet<WebSocket>();

server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return void socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const session = lobby.connect({ send: (t) => ws.readyState === ws.OPEN && ws.send(t), close: () => ws.close() });
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, binary) => (binary ? session.reject('binary') : session.receive(data.toString())));
    ws.on('close', () => session.closed());
    ws.on('error', () => session.closed());
  });
});

// drop sockets that stopped answering, so their players leave and their slots free up
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) ws.terminate();
    else {
      alive.delete(ws);
      ws.ping();
    }
  }
}, 20_000).unref();
setInterval(() => lobby.tick(), 1000).unref();

server.listen(PORT, () => lobby.log(`server started on port ${PORT}`));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
