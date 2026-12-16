// Color Page companion: the PC side. Run with `npm run companion` (Node 24 runs this TypeScript as is).
//
//  tablet app ──HTTP pair / WebSocket──▶ this server ◀──HTTP poll── "Color Page Link" script inside Resolve
//
// Pairing and auth follow CodeDeck's companion: a 6-digit one-time code (2 min, 5 tries) is redeemed at
// POST /api/pair for a random token; only the token's sha256 is stored; the WebSocket's first message
// must carry the token. Host and Origin headers are checked (DNS rebinding). Resolve's scripting API
// is not reachable from outside Resolve on the free edition, so Resolve is reached through a script
// the user starts from Resolve (Workspace > Scripts > Color Page Link), which polls /api/link on
// loopback with a per-install key.
//
// Grading: Resolve's API cannot read a grade back, so the companion remembers, per clip, what Color
// Page wrote there (~/.color-page/grades.json) and hands it to the tablet when that clip comes up.
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  COMPANION_PORT, HEALTH_PATH, PAIR_PATH, PROTOCOL_VERSION, ROUTED_PARAMS, ROUTED_WHEELS, WS_PATH,
  type ClientMessage, type ClipGrade, type ResolveState, type ServerMessage, type Session,
} from '../src/shared/protocol.ts';
import { cdlFromGrade, neutralClipGrade } from './cdl.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
// In the user's home, readable by both this process and the script Resolve runs.
const DATA = path.join(os.homedir(), '.color-page');
const DEVICES_FILE = path.join(DATA, 'devices.json');
const GRADES_FILE = path.join(DATA, 'grades.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const LINK_FILE = path.join(DATA, 'link.json');
const LINK_PATH = '/api/link';
/** Must match LINK_VERSION in resolve/Color Page Link.py; an older script is told to stop. */
const LINK_VERSION = 2;
const CODE_TTL_MS = 120_000;
const LINK_STALE_MS = 2500;
const RUN_LINK = 'In Resolve: Workspace › Scripts › Color Page Link';

const log = (s: string) => console.log(`${new Date().toLocaleTimeString()}  ${s}`);
fs.mkdirSync(DATA, { recursive: true });
const readJsonFile = <T>(file: string, fallback: T): T => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJsonFile = (file: string, v: unknown) => fs.writeFileSync(file, JSON.stringify(v, null, 2));

// ── hosts we answer to (loopback + this PC's LAN IPv4 addresses, any port) ────────────────────────
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const lanAddresses = () => Object.values(os.networkInterfaces()).flat()
  .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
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

// ── grades Color Page wrote, per clip; and where it writes ───────────────────────────────────────
/** unsynced: changed here but not yet confirmed written to Resolve (resent when the clip comes back). */
interface Stored { grade: ClipGrade; bypass: boolean; node: number; updated: number; unsynced?: boolean }
const grades: Record<string, Stored> = readJsonFile(GRADES_FILE, {});
const settings: { node: number } = { node: 1, ...readJsonFile(SETTINGS_FILE, {}) };
let saveTimer: NodeJS.Timeout | undefined;
const saveGrades = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => writeJsonFile(GRADES_FILE, grades), 500); };

// ── Resolve link (state from the in-Resolve script, commands back to it) ─────────────────────────
const link = readJsonFile<{ port: number; key: string } | null>(LINK_FILE, null)
  ?? { port: COMPANION_PORT, key: randomBytes(24).toString('base64url') };
link.port = COMPANION_PORT;
writeJsonFile(LINK_FILE, link);

let resolveState: ResolveState = { connected: false, hint: RUN_LINK };
let lastPoll = 0;
let staleLinkSeen = false;
let currentClip: string | null = null;
let cdlDirty = false;
let bypassWanted: boolean | null = null;
let thumbWanted = false, thumbInFlight = false, lastThumb = 0;
const queued: { op: string; [k: string]: unknown }[] = [];
const cdlInFlight = new Map<string, string>(); // command id -> clip id
let lastError = '';

const linkAlive = () => Date.now() - lastPoll < LINK_STALE_MS;
const publicResolveState = (): ResolveState => (linkAlive() ? resolveState : {
  connected: false, hint: staleLinkSeen ? 'Color Page was updated: run Color Page Link again in Resolve (Workspace › Scripts)' : RUN_LINK,
});
const nodeCount = () => resolveState.nodes?.length ?? 0;
const targetNode = () => Math.max(1, Math.min(settings.node, Math.max(1, nodeCount())));

function session(): Session {
  const s = currentClip ? grades[currentClip] : undefined;
  return { clipId: currentClip, grade: s?.grade ?? null, node: targetNode(), bypass: s?.bypass ?? false };
}

// ── WebSocket clients ─────────────────────────────────────────────────────────────────────────────
const clients = new Set<WebSocket>();
const send = (ws: WebSocket, m: ServerMessage) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
const broadcast = (m: ServerMessage) => clients.forEach((c) => send(c, m));
function reportError(message: string) {
  if (message === lastError) return;
  lastError = message;
  log(`Resolve: ${message}`);
  broadcast({ type: 'error', message });
}
let lastStateJson = '';
setInterval(() => { // push Resolve state when it changes (and when the link drops)
  const st = publicResolveState();
  const j = JSON.stringify(st);
  if (j !== lastStateJson) { lastStateJson = j; broadcast({ type: 'resolve', state: st }); }
  if (clients.size && linkAlive() && Date.now() - lastThumb > 3000) thumbWanted = true; // catch edits made in Resolve
}, 250);

function onClientMessage(m: ClientMessage) {
  if (m.type === 'control') {
    if (!currentClip) return reportError('No clip is selected in Resolve.');
    const c = m.change;
    const s = grades[currentClip] ??= { grade: neutralClipGrade(), bypass: false, node: targetNode(), updated: 0 };
    if (c.kind === 'wheel' && (ROUTED_WHEELS as string[]).includes(c.id)) s.grade.wheels[c.id as keyof ClipGrade['wheels']] = c.value;
    else if (c.kind === 'param' && (ROUTED_PARAMS as string[]).includes(c.id)) s.grade.saturation = c.value;
    else return;
    s.node = targetNode();
    s.updated = Date.now();
    s.unsynced = true;
    cdlDirty = true;
    saveGrades();
  } else if (m.type === 'action') {
    if (m.action === 'openColorPage') queued.push({ op: 'openPage', page: 'color' });
    if (m.action === 'refreshFrame') thumbWanted = true;
  } else if (m.type === 'target') {
    settings.node = Math.max(1, Math.min(99, Math.round(m.node) || 1));
    writeJsonFile(SETTINGS_FILE, settings);
    log(`Writing to node ${settings.node}`);
    broadcast({ type: 'session', session: session() });
  } else if (m.type === 'bypass') {
    if (!currentClip) return;
    const s = grades[currentClip] ??= { grade: neutralClipGrade(), bypass: false, node: targetNode(), updated: Date.now() };
    s.bypass = !!m.enabled;
    bypassWanted = s.bypass;
    saveGrades();
    broadcast({ type: 'session', session: session() });
  }
}

/** Commands for the link script on this poll. */
function commandsForLink(): unknown[] {
  const out: unknown[] = queued.splice(0);
  if (currentClip && cdlDirty) {
    const s = grades[currentClip];
    if (s) {
      const id = randomUUID();
      cdlInFlight.set(id, currentClip);
      out.push({ op: 'cdl', id, clip: currentClip, node: s.node, ...cdlFromGrade(s.grade) });
    }
    cdlDirty = false;
    thumbWanted = true;
  }
  if (currentClip && bypassWanted !== null) {
    out.push({ op: 'nodeEnabled', clip: currentClip, node: targetNode(), enabled: !bypassWanted });
    bypassWanted = null;
    thumbWanted = true;
  }
  // One thumbnail at a time, at most ~4 a second, only on the Color page (the only page Resolve gives one).
  if (thumbWanted && !thumbInFlight && clients.size && resolveState.page === 'color' && Date.now() - lastThumb > 250) {
    out.push({ op: 'thumb' });
    thumbInFlight = true;
    thumbWanted = false;
    lastThumb = Date.now();
  }
  return out;
}

function onLinkPoll(body: { version?: number; state?: ResolveState; results?: any[] }): unknown {
  if (body.version !== LINK_VERSION) {
    if (!staleLinkSeen) log('An older Color Page Link is running in Resolve: told it to stop. Run it again from Workspace › Scripts.');
    staleLinkSeen = true;
    return { stop: true, reason: 'Color Page was updated. Run Workspace > Scripts > Color Page Link again.' };
  }
  if (!linkAlive()) { log(`Resolve linked: ${body.state?.product ?? 'Resolve'}`); thumbWanted = true; }
  staleLinkSeen = false;
  lastPoll = Date.now();
  const prevPage = resolveState.page;
  resolveState = { ...body.state, connected: true };
  if (resolveState.page === 'color' && prevPage !== 'color') thumbWanted = true;
  const clip = resolveState.clip?.id ?? null;
  if (clip !== currentClip) {
    currentClip = clip;
    cdlDirty = !!(clip && grades[clip]?.unsynced); // finish a write the last clip switch cut off
    bypassWanted = null;
    thumbWanted = true;
    broadcast({ type: 'session', session: session() });
  }
  for (const r of body.results ?? []) {
    if (r.op === 'cdl') {
      const clipId = cdlInFlight.get(r.id);
      cdlInFlight.delete(r.id);
      if (r.ok && clipId && grades[clipId] && !cdlDirty) { grades[clipId].unsynced = false; saveGrades(); }
    }
    if (r.op === 'thumb') {
      thumbInFlight = false;
      if (r.ok && r.thumb && currentClip) broadcast({ type: 'frame', clipId: currentClip, width: r.thumb.width, height: r.thumb.height, data: r.thumb.data });
    } else if (r.ok === false && r.error) reportError(r.error);
    else if (r.ok) lastError = '';
  }
  if (thumbInFlight && Date.now() - lastThumb > 3000) thumbInFlight = false; // a lost answer
  return { commands: commandsForLink() };
}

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

    if (url.pathname === HEALTH_PATH) return reply(res, 200, { app: 'color-page', protocol: PROTOCOL_VERSION, resolve: linkAlive() });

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

    // The in-Resolve link script: loopback + key. Body = Resolve state + results; reply = commands.
    if (url.pathname === LINK_PATH && req.method === 'POST') {
      const key = Buffer.from(String(req.headers['x-link-key'] ?? '')), want = Buffer.from(link.key);
      if (!isLoopbackPeer(req) || key.length !== want.length || !timingSafeEqual(key, want)) return reply(res, 403, { error: 'key' });
      return reply(res, 200, onLinkPoll(await readJson(req, 16_000_000)));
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

const wss = new WebSocketServer({ noServer: true, maxPayload: 64_000 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname !== WS_PATH || !hostAllowed(req.headers.host) || !originAllowed(req.headers.origin)) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    let device: Device | null = null;
    const authTimer = setTimeout(() => ws.close(4001, 'auth timeout'), 5000);
    let budget = 400; // messages per second, refilled below
    const refill = setInterval(() => { budget = 400; }, 1000);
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
        send(ws, { type: 'auth.ok', deviceId: device.id });
        send(ws, { type: 'resolve', state: publicResolveState() });
        send(ws, { type: 'session', session: session() });
        thumbWanted = true;
        log(`Tablet connected (${clients.size} open)`);
        return;
      }
      if (m.type === 'ping') send(ws, { type: 'pong' });
      else onClientMessage(m);
    });
    ws.on('close', () => {
      clearTimeout(authTimer); clearInterval(refill);
      if (clients.delete(ws)) log(`Tablet disconnected (${clients.size} open)`);
    });
  });
});

server.listen(COMPANION_PORT, '0.0.0.0', () => {
  log(`Color Page companion on port ${COMPANION_PORT}`);
  if (!fs.existsSync(path.join(DIST, 'index.html'))) log('dist/ is missing: run "npm run build" so the tablet has an app to load');
  log(`Tablet over USB / wireless debugging: npm run tablet  (adb reverse tcp:${COMPANION_PORT})`);
  for (const a of lanAddresses()) log(`Tablet over Wi-Fi: http://${a}:${COMPANION_PORT}/`);
  log(`Resolve: ${RUN_LINK}  (install it once with "npm run resolve:install")`);
  log(`${devices.length} paired tablet(s) on file; writing to node ${settings.node}`);
  newCode();
  setInterval(() => { if (!code || Date.now() > code.expires) newCode(); }, 5000);
});
server.on('error', (e) => { console.error(`Cannot start: ${(e as Error).message}`); process.exit(1); });
