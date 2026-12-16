// Bridge to the PC companion (companion/server.ts): pairing over HTTP, then one WebSocket.
// Frames are downloaded over HTTP (FRAME_PATH, Bearer token), not sent over the socket.
// Follows CodeDeck's client: reconnect back-off 1-2-4-8-15 s, plus a watchdog: a ping every 4 s and,
// when nothing comes back for 15 s, the socket counts as dead (a route that dies, such as adb reverse
// when USB or wireless debugging drops, can leave a socket that never closes).
// In the Android app the token is kept by the shell (window.ColorPageShell), not in localStorage: the
// app may be served from 127.0.0.1 (adb, USB or wireless debugging) or from the PC's Wi-Fi address,
// and localStorage is per address. After a dead or refused connection the shell is told, so it can
// switch to whichever route answers.
import {
  FRAME_PATH, PAIR_PATH, PROTOCOL_VERSION, TOKEN_KEY, WS_PATH,
  type ClientMessage, type FrameInfo, type ServerMessage, type LinkRoute,
} from '../shared/protocol';
import type { Bridge, BridgeEvents, BridgeStatus } from './bridge';

const ROUTE_LABEL: Record<LinkRoute, string> = {
  usb: 'PC · USB', 'wireless-debugging': 'PC · Wireless debugging', wifi: 'PC · Wi-Fi', pc: 'PC · This computer',
};

const BACKOFF = [1000, 2000, 4000, 8000, 15000];
const PING_MS = 4000;
const DEAD_MS = 15_000;
const HAND_TO_SHELL_AFTER = 2; // failed reconnects before the Android shell looks for another route

interface Shell { getToken(): string; setToken(token: string): void; lost(): void }
const shell = (): Shell | undefined => (window as unknown as { ColorPageShell?: Shell }).ColorPageShell;

function loadToken(): string | null {
  const sh = shell();
  const kept = sh?.getToken?.() || '';
  if (kept) return kept;
  const local = localStorage.getItem(TOKEN_KEY);
  if (local && sh?.setToken) sh.setToken(local); // a token paired before the shell kept it
  return local;
}
function saveToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY);
  shell()?.setToken?.(token ?? '');
}
const NO_SESSION = { node: 1, frame: null, pushed: null, capturing: false };

export function createCompanionBridge(events: BridgeEvents): Bridge {
  const listeners = new Set<() => void>();
  let token = loadToken();
  let status: BridgeStatus = {
    link: token ? 'connecting' : 'unpaired', linkLabel: token ? 'Connecting…' : 'Not paired', paired: !!token,
    resolve: { connected: false }, session: NO_SESSION,
  };
  let ws: WebSocket | null = null;
  let attempt = 0;
  let retryTimer = 0, pingTimer = 0;
  let lastHeard = 0;
  let disposed = false;

  const set = (patch: Partial<BridgeStatus>) => { status = { ...status, ...patch }; listeners.forEach((l) => l()); };
  const raw = (m: ClientMessage) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

  function connect() {
    if (disposed || !token) return;
    window.clearTimeout(retryTimer);
    set({ link: 'connecting', linkLabel: 'Connecting…', route: undefined });
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`);
    ws = sock;
    const authToken = token;
    window.clearInterval(pingTimer);
    pingTimer = window.setTimeout(() => dropped(sock), 6000); // no auth.ok in 6 s: this route is dead
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', token: authToken, protocol: PROTOCOL_VERSION } satisfies ClientMessage));
    sock.onmessage = (e) => {
      lastHeard = Date.now();
      let m: ServerMessage;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      switch (m.type) {
        case 'auth.ok':
          if (m.protocol !== PROTOCOL_VERSION) { location.reload(); return; } // the companion was updated
          attempt = 0;
          set({ link: 'connected', linkLabel: m.route ? ROUTE_LABEL[m.route] : 'PC connected', route: m.route, paired: true, pairError: undefined });
          window.clearTimeout(pingTimer);
          pingTimer = window.setInterval(() => {
            if (ws !== sock) return;
            if (Date.now() - lastHeard > DEAD_MS) { dropped(sock); return; }
            raw({ type: 'ping' });
          }, PING_MS);
          break;
        case 'auth.failed':
          token = null; saveToken(null);
          set({ paired: false, link: 'unpaired', linkLabel: 'Not paired', pairError: 'This tablet is no longer paired. Enter a new code.' });
          break;
        case 'resolve': set({ resolve: m.state }); break;
        case 'session':
          set({ session: m.session });
          events.onSession(m.session);
          break;
        case 'pushResult': events.onPushResult(m); break;
        case 'error': events.onError(m.message); break;
      }
    };
    sock.onclose = () => dropped(sock);
  }

  /** The socket closed, or went silent: reconnect, and after a few failures let the shell find another route. */
  function dropped(sock: WebSocket) {
    if (ws !== sock) return;
    ws = null;
    sock.onclose = null;
    try { sock.close(); } catch { /* already closed */ }
    window.clearInterval(pingTimer); window.clearTimeout(pingTimer);
    if (disposed || !token) return;
    if (attempt >= HAND_TO_SHELL_AFTER && shell()?.lost) {
      set({ link: 'offline', linkLabel: 'Looking for the PC…', route: undefined, resolve: { ...status.resolve, connected: false } });
      shell()!.lost();
      return;
    }
    const wait = BACKOFF[Math.min(attempt++, BACKOFF.length - 1)];
    set({ link: 'offline', linkLabel: `Reconnecting in ${Math.round(wait / 1000)} s`, route: undefined, resolve: { ...status.resolve, connected: false } });
    retryTimer = window.setTimeout(connect, wait);
  }

  async function pair(code: string): Promise<boolean> {
    try {
      const res = await fetch(PAIR_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        set({ pairError: res.status === 401 ? 'That code is wrong or has expired. Try again.' : `Pairing failed (${res.status}).` });
        return false;
      }
      token = ((await res.json()) as { token: string }).token;
      saveToken(token);
      set({ paired: true, pairError: undefined });
      connect();
      return true;
    } catch {
      set({ pairError: 'Cannot reach the PC companion. Is "npm run companion" running?' });
      return false;
    }
  }

  if (token) connect();

  return {
    status: () => status,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    pair,
    action(a) {
      if (a === 'unpair') {
        token = null; saveToken(null); ws?.close();
        set({ paired: false, link: 'unpaired', linkLabel: 'Not paired' });
      } else raw({ type: 'action', action: a });
    },
    setTarget(node) { raw({ type: 'target', node }); },
    push(frameId, grade) {
      if (ws?.readyState !== WebSocket.OPEN) return false;
      raw({ type: 'push', frameId, grade });
      return true;
    },
    async loadFrame(frame: FrameInfo, onProgress) {
      const res = await fetch(FRAME_PATH + encodeURIComponent(frame.id), { headers: { Authorization: `Bearer ${token ?? ''}` } });
      if (!res.ok || !res.body) throw new Error(res.status === 404 ? 'That frame is no longer on the PC' : `Frame download failed (${res.status})`);
      // Read it in chunks to report progress: a UHD frame is several MB over Wi-Fi.
      const total = Number(res.headers.get('Content-Length')) || frame.bytes;
      const reader = res.body.getReader();
      const parts: Uint8Array<ArrayBuffer>[] = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        onProgress?.(Math.min(1, got / total));
      }
      // No colour management: the shader must see Resolve's code values as they are.
      return createImageBitmap(new Blob(parts, { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    },
    dispose() { disposed = true; ws?.close(); listeners.clear(); },
  };
}
