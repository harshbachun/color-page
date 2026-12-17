// Bridge to the PC companion (companion/server.ts): pairing over HTTP, then one WebSocket.
// Frames are downloaded over HTTP (FRAME_PATH, Bearer token), not sent over the socket.
// Reconnects with a short back-off (1-2-4 s, never longer: a tablet should not sit out a long wait when
// the PC is back), plus a watchdog: a ping every 2 s and, when nothing comes back for 7 s, the socket
// counts as dead (a route that dies, such as adb reverse when USB or wireless debugging drops, can
// leave a socket that never closes). Waking the tablet, coming back online, or the shell asking
// (colorPageReconnect) retries at once.
// In the Android app the token is kept by the shell (window.ColorPageShell), not in localStorage: the
// app may be served from 127.0.0.1 (adb, USB or wireless debugging) or from the PC's Wi-Fi address,
// and localStorage is per address. After two failed reconnects the shell is told (lost()) and looks for
// another route in the background while this keeps retrying; the app stays on screen, and moves only
// when another route answers (unpushed grades are kept across that reload, see store.ts).
import {
  FRAME_PATH, PAIR_PATH, PROTOCOL_VERSION, TOKEN_KEY, WS_PATH,
  type ClientMessage, type FrameInfo, type ServerMessage, type LinkRoute,
} from '../shared/protocol';
import type { Bridge, BridgeEvents, BridgeStatus } from './bridge';
import { SAMPLE_W, type FrameImage } from '../render/renderer';
import type { HalfImage } from '../render/png16';

const ROUTE_LABEL: Record<LinkRoute, string> = {
  usb: 'PC · USB', 'wireless-debugging': 'PC · Wireless debugging', emulator: 'PC · Emulator', wifi: 'PC · Wi-Fi', pc: 'PC · This computer',
};

const BACKOFF = [1000, 2000, 4000];
const PING_MS = 2000;
const DEAD_MS = 7000;
const HAND_TO_SHELL_AFTER = 2; // failed reconnects before the Android shell looks for another route

interface Shell { getToken(): string; setToken(token: string): void; lost(): void; found?(): void }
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

/** A 16-bit frame, decoded in a worker (a UHD frame takes a moment; the controls stay smooth). */
function decode16(file: Uint8Array<ArrayBuffer>): Promise<FrameImage> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../render/png16.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ ok: true; img: HalfImage } | { ok: false; error: string }>) => {
      w.terminate();
      if (e.data.ok) resolve({ kind: 'half', ...e.data.img });
      else reject(new Error(`16-bit frame not decoded: ${e.data.error}`));
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(`16-bit frame not decoded: ${e.message}`)); };
    w.postMessage({ file, smallW: SAMPLE_W }, [file.buffer]);
  });
}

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
  let shellTold = false; // lost() was called for this outage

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
          if (shellTold) { shellTold = false; shell()?.found?.(); }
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
    const sh = shell();
    if (attempt >= HAND_TO_SHELL_AFTER && sh?.lost && !shellTold) { shellTold = true; sh.lost(); }
    const wait = BACKOFF[Math.min(attempt++, BACKOFF.length - 1)];
    set({
      link: 'offline', linkLabel: shellTold ? 'Looking for the PC…' : `Reconnecting in ${Math.round(wait / 1000)} s`,
      route: undefined, resolve: { ...status.resolve, connected: false },
    });
    retryTimer = window.setTimeout(connect, wait);
  }

  /** Try now instead of waiting out the back-off (the tablet woke up, the network came back, or the
   *  Android shell found this route answering again). A live socket is checked with a ping instead. */
  function retryNow() {
    if (disposed || !token) return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      if (Date.now() - lastHeard > DEAD_MS) dropped(ws); else raw({ type: 'ping' });
      return;
    }
    if (ws && ws.readyState === WebSocket.CONNECTING) return;
    attempt = Math.min(attempt, 1);
    connect();
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') retryNow(); });
  window.addEventListener('online', retryNow);
  (window as unknown as { colorPageReconnect: () => void }).colorPageReconnect = retryNow;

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
      if (frame.bitDepth > 8) { // a 16-bit PNG
        const file = new Uint8Array(got);
        let at = 0;
        for (const p of parts) { file.set(p, at); at += p.length; }
        parts.length = 0;
        return decode16(file);
      }
      // No colour management: the shader must see Resolve's code values as they are.
      const bitmap = await createImageBitmap(new Blob(parts, { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      return { kind: 'bitmap', bitmap } satisfies FrameImage;
    },
    dispose() { disposed = true; window.clearTimeout(retryTimer); ws?.close(); listeners.clear(); },
  };
}
