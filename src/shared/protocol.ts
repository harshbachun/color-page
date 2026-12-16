// Wire protocol between the tablet app and the PC companion (companion/). Shaped after CodeDeck's:
// pair over HTTP (6-digit one-time code -> token), then JSON over one WebSocket with an `auth`
// message first. Control changes are fire-and-forget and coalesced (latest value wins) because a
// wheel drag sends ~60 updates a second.
//
// What reaches Resolve: Lift, Gamma, Gain, Offset and Saturation, written as an ASC CDL to one node of
// the current clip (companion/cdl.ts), and that node's on/off switch. That is all Resolve's scripting
// API allows; see docs/RESOLVE_INTEGRATION.md.
import type { ParamId, WheelId, WheelValue } from './grade';

export const PROTOCOL_VERSION = 2;
export const COMPANION_PORT = 47620;
export const HEALTH_PATH = '/api/health';
export const PAIR_PATH = '/api/pair';
export const WS_PATH = '/ws';
export const TOKEN_KEY = 'colorPage.token';

/** The controls that have a route to Resolve. */
export const ROUTED_WHEELS: readonly WheelId[] = ['lift', 'gamma', 'gain', 'offset'];
export const ROUTED_PARAMS: readonly ParamId[] = ['saturation'];

/** A single control change. `phase` says whether a drag is still going. */
export type ControlChange =
  | { kind: 'wheel'; id: WheelId; value: WheelValue }
  | { kind: 'param'; id: ParamId; value: number };

export type GesturePhase = 'begin' | 'update' | 'end';

/** What Color Page has written to one clip; kept by the companion, per clip. */
export interface ClipGrade {
  wheels: Record<'lift' | 'gamma' | 'gain' | 'offset', WheelValue>;
  saturation: number;
}

export type ClientMessage =
  | { type: 'auth'; token: string; protocol: number }
  | { type: 'control'; change: ControlChange; phase: GesturePhase }
  | { type: 'action'; action: 'openColorPage' | 'refreshFrame' }
  /** Which node of each clip Color Page writes to (1-based). */
  | { type: 'target'; node: number }
  /** Switches the target node off (bypass) or on, on the current clip. */
  | { type: 'bypass'; enabled: boolean }
  | { type: 'ping' };

export interface NodeInfo { label: string; tools: string[] }

/** What Resolve reports, through the link script. Every field is optional because the API may not say. */
export interface ResolveState {
  connected: boolean;
  /** e.g. 'DaVinci Resolve 21.0.0.48' */
  product?: string;
  page?: string;
  project?: string;
  timeline?: string;
  clip?: { id: string; name: string; index: number; count: number; timecode?: string };
  nodes?: NodeInfo[];
  /** Why Resolve is not connected, in words for the user. */
  hint?: string;
}

/** The current clip as Color Page sees it: what it wrote there before, and where it writes. */
export interface Session {
  clipId: string | null;
  /** null: Color Page has not written to this clip yet. */
  grade: ClipGrade | null;
  node: number;
  bypass: boolean;
}

export type ServerMessage =
  | { type: 'auth.ok'; deviceId: string }
  | { type: 'auth.failed' }
  | { type: 'resolve'; state: ResolveState }
  | { type: 'session'; session: Session }
  /** Resolve's thumbnail of the current clip (Color page only): 8-bit RGB, base64. */
  | { type: 'frame'; clipId: string; width: number; height: number; data: string }
  | { type: 'error'; message: string }
  | { type: 'pong' };
