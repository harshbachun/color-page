// Color Page companion: the PC side. Run with `npm run companion` (Node 24 runs this TypeScript as is).
//
//  tablet app ──HTTP pair / WebSocket / frame PNG──▶ this server ◀──HTTP poll── "Color Page Link" in Resolve
//
// Pairing and auth follow CodeDeck's companion: a 6-digit one-time code (2 min, 5 tries) is redeemed at
// POST /api/pair for a random token; only the token's sha256 is stored; the WebSocket's first message
// must carry the token, and frame downloads carry it as a Bearer token. Host and Origin headers are
// checked (DNS rebinding). Resolve's scripting API is not reachable from outside Resolve on the free
// edition, so Resolve is reached through a script the user starts from Resolve (Workspace > Scripts >
// Color Page Link), which polls /api/link on loopback with a per-install key.
//
// Workflow: a frame reaches the tablet when the user grabs a still in Resolve (right-click the viewer >
// Grab Still: the link sees the gallery grow) or taps "Get frame" on the tablet. The link exports the
// current frame at full resolution; this server turns it into a PNG (16-bit when Resolve's export
// was) and the tablet downloads it.
// The tablet grades it locally; "Push to Resolve" writes the grade to the frame's clip as a CDL.
// Resolve's API cannot read a grade back, so the companion remembers what it pushed to each clip
// (~/.color-page/grades.json): the tablet starts from it, and the next export of that clip sets that
// node to neutral so the tablet does not see Color Page's own grade twice.
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  COMPANION_PORT, FRAME_PATH, HEALTH_PATH, PAIR_PATH, PROTOCOL_VERSION, WS_PATH,
  type ClientMessage, type ClipGrade, type FrameInfo, type LinkRoute, type ResolveState, type ServerMessage, type Session,
} from '../src/shared/protocol.ts';
import { adbRoutes, watchAdb } from './adb.ts';
import { startDiscovery } from './discovery.ts';
import { prepareFrame } from './frame.ts';
import { cdlFromGrade, type Cdl } from './cdl.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
// In the user's home, readable by both this process and the script Resolve runs.
const DATA = path.join(os.homedir(), '.color-page');
const FRAMES = path.join(DATA, 'frames');
const DEVICES_FILE = path.join(DATA, 'devices.json');
const GRADES_FILE = path.join(DATA, 'grades.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const LINK_FILE = path.join(DATA, 'link.json');
const LINK_PATH = '/api/link';
/** CP_PORT: run on another port (e.g. a second companion for testing); the tablet app expects 47620. */
const PORT = Number(process.env.CP_PORT) || COMPANION_PORT;
/** Must match LINK_VERSION in resolve/Color Page Link.py; an older script is told to stop. */
const LINK_VERSION = 6;
const CODE_TTL_MS = 120_000;
const LINK_STALE_MS = 2500;
const KEEP_FRAMES = 3;
const RUN_LINK = 'In Resolve: Workspace › Scripts › Color Page Link';

fs.mkdirSync(FRAMES, { recursive: true });
const LOG_FILE = path.join(DATA, 'companion.log');
/** One line to the console and to ~/.color-page/companion.log (kept short: cut to its last half at 1 MB). */
const log = (s: string) => {
  const line = `${new Date().toLocaleTimeString()}  ${s}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1_000_000) fs.writeFileSync(LOG_FILE, fs.readFileSync(LOG_FILE, 'utf8').slice(-500_000));
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()}  ${s}\n`);
  } catch { /* the log is a help, never a reason to stop */ }
};
// A crash used to end the companion with no word (exit code 4, 16 Dec). Say why, in the log; the
// supervisor (companion/run.ts) starts it again.
process.on('uncaughtException', (e) => { log(`Crashed: ${e.stack ?? e}`); process.exit(70); });
process.on('unhandledRejection', (e) => { log(`Unhandled: ${(e as Error)?.stack ?? e}`); });
const readJsonFile = <T>(file: string, fallback: T): T => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJsonFile = (file: string, v: unknown) => fs.writeFileSync(file, JSON.stringify(v, null, 2));

// ── hosts we answer to (loopback + this PC's LAN IPv4 addresses, any port) ────────────────────────
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|vpn|tap-|tun/i;
/** This PC's IPv4 addresses: real adapters first (Wi-Fi, Ethernet), then virtual ones, no link-local. */
const lanAddresses = () => Object.entries(os.networkInterfaces())
  .flatMap(([name, list]) => (list ?? []).map((a) => ({ name, a })))
  .filter(({ a }) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
  .sort((x, y) => Number(VIRTUAL.test(x.name)) - Number(VIRTUAL.test(y.name)))
  .map(({ a }) => a.address);
const hostName = (hostHeader: string) => hostHeader.replace(/:\d+$/, '').toLowerCase();
function hostAllowed(h: string | undefined): boolean {
  if (!h) return false;
  const n = hostName(h);
  return LOOPBACK.has(n) || lanAddresses().includes(n);
}
function originAllowed(o: string | undefined): boolean {
  if (!o) return true; // same-origin GETs and the Android WebView's navigation send none
  try { return hostAllowed(new URL(o).host); } catch { return false; }
}
const isLoopbackPeer = (req: http.IncomingMessage) =>
  ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');

/** How a WebSocket reaches us. `adb reverse` arrives from loopback with the tablet's own page
 *  (127.0.0.1:47620) as Origin; the PC preview arrives from loopback through Vite, from another port. */
function routeOf(req: http.IncomingMessage): LinkRoute {
  if (!isLoopbackPeer(req)) return 'wifi';
  let port = '';
  try { port = new URL(req.headers.origin ?? '').port; } catch { /* no origin */ }
  const adb = adbRoutes();
  if (port === String(COMPANION_PORT)) {
    // One route label per connection; with several devices on adb at once, a cable is the likeliest.
    if (adb.usb) return 'usb';
    if (adb.wireless) return 'wireless-debugging';
    if (adb.emulator) return 'emulator';
  }
  return 'pc';
}
const ROUTE_NAMES: Record<LinkRoute, string> = { usb: 'USB', 'wireless-debugging': 'wireless debugging', emulator: 'the emulator', wifi: 'Wi-Fi', pc: 'this PC' };

// ── pairing ───────────────────────────────────────────────────────────────────────────────────────
let code: { value: string; expires: number; tries: number } | null = null;
function newCode() {
  code = { value: String(randomInt(0, 1_000_000)).padStart(6, '0'), expires: Date.now() + CODE_TTL_MS, tries: 0 };
  log(`Pairing code: ${code.value.slice(0, 3)} ${code.value.slice(3)}   (type it on the tablet; expires in 2 min)`);
}
function redeem(candidate: string): boolean {
  const c = code;
  if (!c || Date.now() > c.expires) { code = null; return false; }
  const a = Buffer.from(candidate), b = Buffer.from(c.value);
  if (a.length === b.length && timingSafeEqual(a, b)) { code = null; return true; }
  if (++c.tries >= 5) code = null;
  return false;
}

// ── devices (token hashes only) ──────────────────────────────────────────────────────────────────
interface Device { id: string; tokenHash: string; createdAt: number; label: string }
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const devices: Device[] = readJsonFile(DEVICES_FILE, []);
function findDevice(token: string): Device | null {
  const h = Buffer.from(hash(token));
  let found: Device | null = null;
  for (const d of devices) {
    const s = Buffer.from(d.tokenHash);
    if (s.length === h.length && timingSafeEqual(s, h)) found = d;
  }
  return found;
}

// ── grades Color Page pushed, per clip; and where it writes ──────────────────────────────────────
/** `unsynced` only appears in files from 1.0 (live sending): such a grade may not be in Resolve. */
interface Stored { grade: ClipGrade; node: number; updated: number; unsynced?: boolean }
const grades: Record<string, Stored> = readJsonFile(GRADES_FILE, {});
const settings: { node: number } = { node: 1, ...readJsonFile(SETTINGS_FILE, {}) };
const pushedTo = (clipId: string | undefined): Stored | null => {
  const s = clipId ? grades[clipId] : undefined;
  return s && !s.unsynced ? s : null;
};
const cdlStrings = (c: Cdl) => {
  const f = (v: number[]) => v.map((x) => x.toFixed(5)).join(' ');
  return { Slope: f(c.slope), Offset: f(c.offset), Power: f(c.power), Saturation: c.saturation.toFixed(5) };
};

// ── frames for the tablet ────────────────────────────────────────────────────────────────────────
interface StoredFrame { info: FrameInfo; file: string }
// The last few frames are listed in frames/index.json, so a restarted companion (after a crash, or
// Ctrl+C and start again) still serves the frame the tablet is grading, and Push still works.
const FRAMES_INDEX = path.join(FRAMES, 'index.json');
const frames: StoredFrame[] = readJsonFile<StoredFrame[]>(FRAMES_INDEX, [])
  .filter((f) => f?.info?.id && path.dirname(path.resolve(f.file)) === path.resolve(FRAMES) && fs.existsSync(f.file))
  .map((f) => ({ ...f, info: { ...f.info, bitDepth: f.info.bitDepth ?? 8 } })); // newest last
const currentFrame = () => frames.at(-1) ?? null;

function forgetOldFrames() {
  while (frames.length > KEEP_FRAMES) {
    const old = frames.shift()!;
    fs.rm(old.file, { force: true }, () => {});
  }
  writeJsonFile(FRAMES_INDEX, frames);
}
// Anything else in frames/ (a half-written export, a frame no longer listed) is removed.
{
  const kept = new Set(frames.map((f) => path.basename(f.file)));
  for (const f of fs.readdirSync(FRAMES)) if (/\.(png|tif|dpx)$/.test(f) && !kept.has(f)) fs.rmSync(path.join(FRAMES, f), { force: true });
}

// ── Resolve link (state from the in-Resolve script, commands back to it) ─────────────────────────
const link = readJsonFile<{ port: number; key: string } | null>(LINK_FILE, null)
  ?? { port: PORT, key: randomBytes(24).toString('base64url') };
link.port = PORT;
writeJsonFile(LINK_FILE, link);

let resolveState: ResolveState = { connected: false, hint: RUN_LINK };
let lastPoll = 0;
let staleLinkSeen = false;
let lastGrabs: number | null = null;
let captureWanted: FrameInfo['source'] | null = null;
let capture: { id: string; source: FrameInfo['source']; since: number } | null = null;
const queued: { op: string; [k: string]: unknown }[] = [];
const pushes = new Map<string, { clipId: string; clipName: string; grade: ClipGrade; node: number }>();
let lastError = '';

/** The link polls several times a second, except while Resolve exports a frame (the script waits for
 *  it): a UHD export can take seconds, and Resolve is not gone meanwhile. */
const linkAlive = () => Date.now() - lastPoll < (capture ? 25_000 : LINK_STALE_MS);
const publicResolveState = (): ResolveState => (linkAlive() ? resolveState : {
  connected: false, hint: staleLinkSeen ? 'Color Page was updated: run Color Page Link again in Resolve (Workspace › Scripts)' : RUN_LINK,
});

function session(): Session {
  const f = currentFrame()?.info ?? null;
  return { node: settings.node, frame: f, pushed: pushedTo(f?.clipId)?.grade ?? null, capturing: !!capture || !!captureWanted };
}

// ── WebSocket clients ─────────────────────────────────────────────────────────────────────────────
const clients = new Set<WebSocket>();
const send = (ws: WebSocket, m: ServerMessage) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
const broadcast = (m: ServerMessage) => clients.forEach((c) => send(c, m));
const broadcastSession = () => broadcast({ type: 'session', session: session() });

function reportError(message: string) {
  if (message === lastError) return;
  lastError = message;
  log(`Resolve: ${message}`);
  broadcast({ type: 'error', message });
  setTimeout(() => { if (lastError === message) lastError = ''; }, 4000); // the same problem may come back later
}
let lastStateJson = '';
setInterval(() => { // push Resolve state when it changes (and when the link drops)
  const st = publicResolveState();
  const j = JSON.stringify(st);
  if (j !== lastStateJson) { lastStateJson = j; broadcast({ type: 'resolve', state: st }); }
  if (capture && Date.now() - capture.since > 20_000) { capture = null; reportError('Resolve did not answer the frame export'); broadcastSession(); }
}, 250);

function wantCapture(source: FrameInfo['source']) {
  if (!linkAlive()) return reportError('Resolve is not linked. ' + RUN_LINK);
  captureWanted = source;
  broadcastSession();
}

function onClientMessage(m: ClientMessage) {
  if (m.type === 'action') {
    if (m.action === 'openColorPage') queued.push({ op: 'openPage', page: 'color' });
    if (m.action === 'grabFrame') wantCapture('tablet');
  } else if (m.type === 'target') {
    settings.node = Math.max(1, Math.min(99, Math.round(m.node) || 1));
    writeJsonFile(SETTINGS_FILE, settings);
    log(`Writing to node ${settings.node}`);
    broadcastSession();
  } else if (m.type === 'push') {
    const f = frames.find((x) => x.info.id === m.frameId)?.info;
    if (!f) return broadcast({ type: 'error', message: 'That frame is no longer on the PC: send the frame again' });
    if (!linkAlive()) return broadcast({ type: 'pushResult', ok: false, clipId: f.clipId, clipName: f.clipName, node: settings.node, error: 'Resolve is not linked' });
    const id = randomUUID();
    pushes.set(id, { clipId: f.clipId, clipName: f.clipName, grade: m.grade, node: settings.node });
    queued.push({ op: 'cdl', id, clip: f.clipId, node: settings.node, ...cdlFromGrade(m.grade) });
  }
}

/** Commands for the link script on this poll. */
function commandsForLink(): unknown[] {
  const out: unknown[] = queued.splice(0);
  if (captureWanted && !capture) {
    const id = randomUUID();
    const clip = resolveState.clip?.id;
    const p = pushedTo(clip);
    // Color Page's node is set to neutral for the export only when Color Page wrote it.
    const neutral = clip && p ? { clip, node: p.node, restore: cdlStrings(cdlFromGrade(p.grade)) } : null;
    out.push({ op: 'capture', id, neutral });
    capture = { id, source: captureWanted, since: Date.now() };
    captureWanted = null;
  }
  return out;
}

async function onCaptured(r: any) {
  const c = capture;
  if (!c || r.id !== c.id) return;
  capture = null;
  if (!r.ok) { reportError(r.error ?? 'The frame export failed'); broadcastSession(); return; }
  try {
    const exported = path.resolve(String(r.path));
    if (path.dirname(exported) !== path.resolve(FRAMES)) throw new Error('unexpected frame path');
    const file = path.join(FRAMES, `${c.id}.png`);
    const t0 = Date.now();
    const { width, height, bitDepth, bytes } = await prepareFrame(exported, file);
    const clip = r.clip ?? {};
    const info: FrameInfo = {
      id: c.id, clipId: String(clip.id), clipName: String(clip.name ?? ''), index: Number(clip.index) || 0, count: Number(clip.count) || 0,
      timecode: clip.timecode, width, height, bitDepth, bytes, at: Date.now(), source: c.source, neutralised: !!r.neutralised,
    };
    frames.push({ info, file });
    forgetOldFrames();
    log(`Frame for the tablet: ${info.clipName} ${info.timecode ?? ''} ${width}×${height} ${bitDepth}-bit${r.format ? ` from ${String(r.format).toUpperCase()}` : ''}, ${(bytes / 1e6).toFixed(1)} MB (packed in ${Date.now() - t0} ms)${info.neutralised ? ', Color Page node neutral' : ''}`);
    broadcastSession();
  } catch (e) {
    reportError(`Could not read the exported frame: ${(e as Error).message}`);
    broadcastSession();
  }
}

function onLinkPoll(body: { version?: number; state?: ResolveState & { grabs?: number }; results?: any[] }): unknown {
  if (body.version !== LINK_VERSION) {
    if (!staleLinkSeen) log('An older Color Page Link is running in Resolve: told it to load the new one (from 1.1.3 it does that by itself; an older one stops, then run it again from Workspace › Scripts)');
    staleLinkSeen = true;
    // `want`: a link from 1.1.3 on loads the newer installed copy (installLink) and carries on.
    return { stop: true, want: LINK_VERSION, reason: 'Color Page was updated. Run Workspace > Scripts > Color Page Link again.' };
  }
  if (!linkAlive()) { log(`Resolve linked: ${body.state?.product ?? 'Resolve'}`); lastGrabs = null; }
  staleLinkSeen = false;
  lastPoll = Date.now();
  const { grabs, ...state } = body.state ?? {};
  resolveState = { ...state, connected: true };
  // A Grab Still in Resolve (the gallery's album grew): send that frame to the tablet.
  if (typeof grabs === 'number') {
    if (lastGrabs !== null && grabs > lastGrabs) { log('Grab Still in Resolve: sending the frame to the tablet'); wantCapture('still'); }
    lastGrabs = grabs;
  }
  for (const r of body.results ?? []) {
    if (r.op === 'capture') { void onCaptured(r); continue; }
    if (r.op === 'cdl') {
      const p = pushes.get(r.id);
      pushes.delete(r.id);
      if (!p) continue;
      if (r.ok) {
        grades[p.clipId] = { grade: p.grade, node: p.node, updated: Date.now() };
        writeJsonFile(GRADES_FILE, grades);
        log(`Pushed to ${p.clipName}, node ${p.node}`);
        broadcast({ type: 'pushResult', ok: true, clipId: p.clipId, clipName: p.clipName, node: p.node });
        broadcastSession();
      } else {
        log(`Push to ${p.clipName} failed: ${r.error}`);
        broadcast({ type: 'pushResult', ok: false, clipId: p.clipId, clipName: p.clipName, node: p.node, error: r.error ?? 'Resolve refused it' });
      }
      continue;
    }
    if (r.ok === false && r.error) reportError(r.error);
  }
  return { commands: commandsForLink() };
}

const health = () => ({ app: 'color-page', protocol: PROTOCOL_VERSION, resolve: linkAlive(), port: PORT, lan: lanAddresses() });

// ── HTTP ──────────────────────────────────────────────────────────────────────────────────────────
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2',
};
function reply(res: http.ServerResponse, status: number, body: unknown, type = 'application/json') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}
async function readJson(req: http.IncomingMessage, limit: number): Promise<any> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('too large'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const server = http.createServer(async (req, res) => {
  try {
    if (!hostAllowed(req.headers.host) || !originAllowed(req.headers.origin)) return reply(res, 403, { error: 'host' });
    const url = new URL(req.url ?? '/', 'http://x');

    // `lan`: the Android shell remembers these, so it can reach this PC over Wi-Fi when adb (USB or
    // wireless debugging) is not linking it.
    if (url.pathname === HEALTH_PATH) return reply(res, 200, health());

    if (url.pathname === PAIR_PATH && req.method === 'POST') {
      const body = await readJson(req, 1000);
      if (!redeem(String(body.code ?? ''))) { log('Pairing: wrong or expired code'); return reply(res, 401, { error: 'code' }); }
      const token = randomBytes(32).toString('base64url');
      const d: Device = { id: randomUUID(), tokenHash: hash(token), createdAt: Date.now(), label: 'Tablet' };
      devices.push(d);
      writeJsonFile(DEVICES_FILE, devices);
      log(`Paired a tablet (${d.id.slice(0, 8)})`);
      setTimeout(newCode, 500);
      return reply(res, 200, { token, deviceId: d.id });
    }

    // A frame's PNG, for a paired tablet.
    if (url.pathname.startsWith(FRAME_PATH) && req.method === 'GET') {
      const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      if (!token || !findDevice(token)) return reply(res, 401, { error: 'token' });
      const f = frames.find((x) => x.info.id === url.pathname.slice(FRAME_PATH.length));
      if (!f || !fs.existsSync(f.file)) return reply(res, 404, { error: 'frame' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': fs.statSync(f.file).size, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(f.file).pipe(res);
      return;
    }

    // The in-Resolve link script: loopback + key. Body = Resolve state + results; reply = commands.
    if (url.pathname === LINK_PATH && req.method === 'POST') {
      const key = Buffer.from(String(req.headers['x-link-key'] ?? '')), want = Buffer.from(link.key);
      if (!isLoopbackPeer(req) || key.length !== want.length || !timingSafeEqual(key, want)) return reply(res, 403, { error: 'key' });
      return reply(res, 200, onLinkPoll(await readJson(req, 1_000_000)));
    }

    // The built app (npm run build), for the tablet.
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, { error: 'method' });
    let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
    if (!file.startsWith(DIST)) return reply(res, 400, { error: 'path' });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    if (!fs.existsSync(file)) return reply(res, 503, 'Run "npm run build" first: dist/ is missing.', 'text/plain');
    return reply(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch (e) {
    return reply(res, 400, { error: (e as Error).message });
  }
});

let socketCount = 0;
const wss = new WebSocketServer({ noServer: true, maxPayload: 64_000 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname !== WS_PATH || !hostAllowed(req.headers.host) || !originAllowed(req.headers.origin)) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    let device: Device | null = null;
    const peer = req.socket.remoteAddress ?? '';
    const linkRoute = routeOf(req);
    const route = linkRoute === 'wifi' ? `Wi-Fi ${peer.replace(/^::ffff:/, '')}` : ROUTE_NAMES[linkRoute];
    const sid = ++socketCount;
    const authTimer = setTimeout(() => ws.close(4001, 'auth timeout'), 5000);
    let budget = 100; // messages per second, refilled below
    const refill = setInterval(() => { budget = 100; }, 1000);
    // Heartbeat: a tablet whose route died (USB pulled, Wi-Fi or wireless debugging dropped) can leave
    // a socket that never closes; cut it so the tablet's own watchdog reconnects on a route that works.
    // Every 5 s, so a dead socket is gone within 10 s.
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const heartbeat = setInterval(() => {
      if (!alive) { ws.terminate(); return; }
      alive = false;
      ws.ping();
    }, 5_000);
    ws.on('message', (data) => {
      if (--budget < 0) return;
      let m: ClientMessage;
      try { m = JSON.parse(String(data)); } catch { return; }
      if (!device) {
        if (m.type !== 'auth' || typeof m.token !== 'string') { ws.close(4001, 'auth first'); return; }
        device = findDevice(m.token);
        clearTimeout(authTimer);
        if (!device) { send(ws, { type: 'auth.failed' }); ws.close(4003, 'unknown device'); return; }
        clients.add(ws);
        send(ws, { type: 'auth.ok', deviceId: device.id, protocol: PROTOCOL_VERSION, route: linkRoute });
        send(ws, { type: 'resolve', state: publicResolveState() });
        send(ws, { type: 'session', session: session() });
        log(`Tablet connected over ${route} #${sid} (${clients.size} open)`);
        return;
      }
      if (m.type === 'ping') send(ws, { type: 'pong' });
      else onClientMessage(m);
    });
    ws.on('close', (closeCode, why) => {
      clearTimeout(authTimer); clearInterval(refill); clearInterval(heartbeat);
      if (clients.delete(ws)) log(`Tablet disconnected from ${route} #${sid}, code ${closeCode}${why.length ? ' ' + why : ''} (${clients.size} open)`);
    });
  });
});

/** Keeps the copy of the link script in Resolve's Scripts menu current, once it has been installed
 *  (npm run resolve:install), so a running link can load the newer one after an update. */
function installLink() {
  if (!process.env.APPDATA) return;
  const dest = path.join(process.env.APPDATA, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'Fusion', 'Scripts', 'Utility', 'Color Page Link.py');
  const src = path.join(ROOT, 'resolve', 'Color Page Link.py');
  try {
    if (!fs.existsSync(dest)) return;
    const want = fs.readFileSync(src);
    if (!fs.readFileSync(dest).equals(want)) { fs.writeFileSync(dest, want); log('Updated Color Page Link in Resolve\'s Scripts menu'); }
  } catch (e) { log(`Could not update Color Page Link in Resolve's Scripts menu: ${(e as Error).message}`); }
}

// Look at adb once before accepting connections (at most 3 s), so a tablet reconnecting right away
// over USB is labelled as such.
installLink();
const adbChecked = watchAdb(PORT, log);
void Promise.race([adbChecked, new Promise((r) => setTimeout(r, 3000))]).then(() => server.listen(PORT, '0.0.0.0', () => {
  log(`Color Page companion on port ${PORT}`);
  if (!fs.existsSync(path.join(DIST, 'index.html'))) log('dist/ is missing: run "npm run build" so the tablet has an app to load');
  log('Tablet over USB / wireless debugging: plug it in; the route is set up by itself (needs adb)');
  for (const a of lanAddresses()) log(`Tablet over Wi-Fi: http://${a}:${PORT}/ (found by itself on the same network)`);
  startDiscovery(PORT, health, log);
  log(`Resolve: ${RUN_LINK}  (install it once with "npm run resolve:install")`);
  log('Send a frame: in Resolve\'s Color page, right-click the viewer › Grab Still (or "Get frame" on the tablet)');
  log(`${devices.length} paired tablet(s) on file; writing to node ${settings.node}`);
  newCode();
  setInterval(() => { if (!code || Date.now() > code.expires) newCode(); }, 5000);
}));
// 78: could not start (port taken...); the supervisor does not retry that.
server.on('error', (e) => { log(`Cannot start: ${(e as Error).message}`); process.exit(78); });
