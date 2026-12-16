// Bridge to the PC companion (companion/server.ts): pairing over HTTP, then one WebSocket.
// Follows CodeDeck's client: token in localStorage, reconnect back-off 1-2-4-8-15 s, ping every 10 s.
import {
  PAIR_PATH, PROTOCOL_VERSION, TOKEN_KEY, WS_PATH,
  type ClientMessage, type ControlChange, type GesturePhase, type ServerMessage,
} from '../shared/protocol';
import type { Bridge, BridgeEvents, BridgeStatus } from './bridge';

const BACKOFF = [1000, 2000, 4000, 8000, 15000];
const NO_SESSION = { clipId: null, grade: null, node: 1, bypass: false };

/** Resolve's base64 RGB thumbnail -> RGBA pixels. */
function decodeFrame(width: number, height: number, data: string): Uint8ClampedArray<ArrayBuffer> | null {
  const bin = atob(data);
  if (bin.length < width * height * 3) return null;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; j < out.length; i += 3, j += 4) {
    out[j] = bin.charCodeAt(i); out[j + 1] = bin.charCodeAt(i + 1); out[j + 2] = bin.charCodeAt(i + 2); out[j + 3] = 255;
  }
  return out;
}

export function createCompanionBridge(events: BridgeEvents): Bridge {
  const listeners = new Set<() => void>();
  let token = localStorage.getItem(TOKEN_KEY);
  let status: BridgeStatus = {
    link: token ? 'connecting' : 'unpaired', linkLabel: token ? 'Connecting…' : 'Not paired', paired: !!token,
    resolve: { connected: false }, session: NO_SESSION,
  };
  let ws: WebSocket | null = null;
  let attempt = 0;
  let retryTimer = 0, pingTimer = 0, flushTimer = 0;
  let disposed = false;
  const pending = new Map<string, ClientMessage>(); // coalesced controls, latest wins

  const set = (patch: Partial<BridgeStatus>) => { status = { ...status, ...patch }; listeners.forEach((l) => l()); };
  const raw = (m: ClientMessage) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

  function connect() {
    if (disposed || !token) return;
    window.clearTimeout(retryTimer);
    set({ link: 'connecting', linkLabel: 'Connecting…' });
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`);
    ws = sock;
    const authToken = token;
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', token: authToken, protocol: PROTOCOL_VERSION } satisfies ClientMessage));
    sock.onmessage = (e) => {
      let m: ServerMessage;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      switch (m.type) {
        case 'auth.ok':
          attempt = 0;
          set({ link: 'connected', linkLabel: 'PC connected', paired: true, pairError: undefined });
          window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => raw({ type: 'ping' }), 10_000);
          break;
        case 'auth.failed':
          localStorage.removeItem(TOKEN_KEY); token = null;
          set({ paired: false, link: 'unpaired', linkLabel: 'Not paired', pairError: 'This tablet is no longer paired. Enter a new code.' });
          break;
        case 'resolve': set({ resolve: m.state }); break;
        case 'session':
          set({ session: m.session });
          events.onSession(m.session);
          break;
        case 'frame': {
          const pixels = decodeFrame(m.width, m.height, m.data);
          if (pixels) events.onFrame({ clipId: m.clipId, w: m.width, h: m.height, pixels });
          break;
        }
        case 'error': events.onError(m.message); break;
      }
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      window.clearInterval(pingTimer);
      if (disposed || !token) return;
      const wait = BACKOFF[Math.min(attempt++, BACKOFF.length - 1)];
      set({ link: 'offline', linkLabel: `Reconnecting in ${Math.round(wait / 1000)} s`, resolve: { ...status.resolve, connected: false } });
      retryTimer = window.setTimeout(connect, wait);
    };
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
      localStorage.setItem(TOKEN_KEY, token);
      set({ paired: true, pairError: undefined });
      connect();
      return true;
    } catch {
      set({ pairError: 'Cannot reach the PC companion. Is "npm run companion" running?' });
      return false;
    }
  }

  function flush() {
    flushTimer = 0;
    for (const m of pending.values()) raw(m);
    pending.clear();
  }

  if (token) connect();

  return {
    status: () => status,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    send(change: ControlChange, phase: GesturePhase) {
      pending.set(`${change.kind}:${change.id}`, { type: 'control', change, phase });
      if (phase === 'end') flush();
      else if (!flushTimer) flushTimer = window.setTimeout(flush, 33); // ~30 updates a second at most
    },
    pair,
    action(a) {
      if (a === 'unpair') {
        localStorage.removeItem(TOKEN_KEY); token = null; ws?.close();
        set({ paired: false, link: 'unpaired', linkLabel: 'Not paired' });
      } else raw({ type: 'action', action: a });
    },
    setTarget(node) { raw({ type: 'target', node }); },
    setBypass(enabled) {
      set({ session: { ...status.session, bypass: enabled } });
      raw({ type: 'bypass', enabled });
    },
    dispose() { disposed = true; ws?.close(); listeners.clear(); },
  };
}
