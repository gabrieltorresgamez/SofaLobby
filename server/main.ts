// One port: the game page, /healthz and the game socket at /ws.
// The log holds events only: never names, mottos, chat or addresses.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_LOAD } from '../shared/protocol.ts';
import { Lobby } from './game.ts';

/** A positive number from the environment, times scale; unset or wrong leaves it undefined, so the default holds. */
const env = (name: string, scale = 1) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v * scale : undefined;
};

const PORT = env('PORT') ?? 8080;
const DIST = resolve(process.env.STATIC_DIR ?? join(import.meta.dirname, '..', 'dist'));
// the address people open, such as https://sofa.example.com; link previews need it. Empty leaves those links relative
const PUBLIC_URL = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, '');
if (PUBLIC_URL && !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(PUBLIC_URL)) throw new Error('PUBLIC_URL must look like https://sofa.example.com');
const lobby = new Lobby({
  maxPlayers: env('MAX_PLAYERS'),
  maxIslands: env('MAX_ISLANDS'),
  expiryMs: env('ISLAND_EXPIRY_SECONDS', 1000),
  autosaveMs: env('AUTOSAVE_SECONDS', 1000),
  idleMs: env('IDLE_SECONDS', 1000),
  ratePerSec: env('RATE_PER_SECOND'),
  rateBurst: env('RATE_BURST'),
  wishMs: env('PET_WISH_SECONDS', 1000),
  villagerMs: env('VILLAGER_SECONDS', 1000),
});

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// text is sent compressed: the game's script is a third of its size in brotli
const PACKED = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest', '.txt']);
const br = promisify(brotliCompress);
const gz = promisify(gzip);
type Served = { body: Buffer; br?: Buffer; gz?: Buffer; tag: string };
// ponytail: the files do not change while the server runs, so each is read, compressed and tagged once and kept,
// keyed by its path and time: about twice the size of dist in memory. Unknown paths fail at stat and are never kept
const served = new Map<string, Served>();
async function serve(file: string, mtime: number): Promise<Served> {
  const key = `${file}:${mtime}`;
  const known = served.get(key);
  if (known) return known;
  let body = await readFile(file);
  if (extname(file) === '.html') body = Buffer.from(body.toString().replaceAll('https://sofa-lobby.invalid', PUBLIC_URL));
  // weak: the compressed copies are the same content, so a browser that kept any of them may keep using it
  const f: Served = { body, tag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"` };
  if (PACKED.has(extname(file)) && body.length > 1024) {
    [f.br, f.gz] = await Promise.all([br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }), gz(body, { level: 9 })]);
  }
  served.set(key, f);
  return f;
}
/** Whether the browser takes this encoding: named in Accept-Encoding and not turned down with q=0. */
const accepts = (req: IncomingMessage, name: string) => String(req.headers['accept-encoding'] ?? '').split(',').some((part) => {
  const [n, ...params] = part.split(';').map((v) => v.trim());
  return n === name && !params.some((q) => /^q=0(\.0*)?$/.test(q));
});

const HEADERS = {
  // no page code writes HTML from strings, so Trusted Types can refuse every such sink
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
  // served over HTTPS: browsers come back by HTTPS only, for a year. This address only, not the domain's others
  ...(PUBLIC_URL.startsWith('https://') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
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
    let info = await stat(file);
    if (info.isDirectory()) info = await stat((file = join(file, 'index.html')));
    const f = await serve(file, info.mtimeMs);
    // no-cache files are checked again on each visit: a matching tag answers 304 with no body
    const head = {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': file.includes(`${DIST}/assets/`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: f.tag,
      ...(f.br ? { Vary: 'Accept-Encoding' } : {}),
      ...HEADERS,
    };
    const asked = String(req.headers['if-none-match'] ?? '').split(',').map((t) => t.trim());
    if (asked.includes(f.tag) || asked.includes('*')) return void res.writeHead(304, head).end();
    const [encoding, body] = f.br && accepts(req, 'br') ? ['br', f.br] : f.gz && accepts(req, 'gzip') ? ['gzip', f.gz] : [undefined, f.body];
    res.writeHead(200, { ...head, ...(encoding ? { 'Content-Encoding': encoding } : {}) }).end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, HEADERS).end('Not found');
  }
});

// large messages (a whole island on joining, a save) go compressed: a huge island's 130 KB of tiles is 3 KB.
// maxPayload still caps the size after unpacking. No context is kept between messages, so each connection holds
// no compression memory between them, and no message's content can shape how another one compresses
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_LOAD,
  perMessageDeflate: { threshold: 1024, serverNoContextTakeover: true, clientNoContextTakeover: true },
});
const alive = new WeakSet<WebSocket>();

server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return void socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const session = lobby.connect({ send: (t) => ws.readyState === ws.OPEN && ws.send(t), close: () => ws.close() });
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, binary) => {
      // a message that throws ends its own connection, never the server and every island on it
      try {
        if (binary) session.reject('binary');
        else session.receive(data.toString());
      } catch (e) {
        lobby.log(`message failed: ${String(e).slice(0, 200)}`);
        ws.close();
      }
    });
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
// a restart (docker stop, a redeploy) first hands each host a fresh autosave, so nothing built is lost; it waits for
// the sockets to close, at most 3 seconds, and a second signal stops it at once
let stopping = false;
const stop = () => {
  if (stopping) process.exit(0);
  stopping = true;
  lobby.shutdown();
  server.close();
  const done = () => !wss.clients.size && process.exit(0);
  setInterval(done, 50);
  setTimeout(() => process.exit(0), 3000);
  done();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
