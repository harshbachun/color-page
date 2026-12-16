// Wire protocol between the tablet app and the PC companion (companion/). Shaped after CodeDeck's:
// pair over HTTP (6-digit one-time code -> token), then JSON over one WebSocket with an `auth`
// message first.
//
// Workflow: a frame is sent to the tablet (right-click Resolve's viewer > Grab Still, or "Get frame" on
// the tablet), at full resolution, as a PNG the tablet fetches over HTTP. The tablet grades it locally,
// live, and nothing reaches Resolve until the user pushes: then Lift, Gamma, Gain, Offset and
// Saturation are written as an ASC CDL to one node of the frame's clip (src/shared/cdl.ts). That is all
// Resolve's scripting API allows; see docs/RESOLVE_INTEGRATION.md.
import type { ParamId, WheelId, WheelValue } from './grade';

export const PROTOCOL_VERSION = 5;
export const COMPANION_PORT = 47620;
export const HEALTH_PATH = '/api/health';
export const PAIR_PATH = '/api/pair';
/** GET /api/frame/<id> with `Authorization: Bearer <token>`: the frame's PNG. */
export const FRAME_PATH = '/api/frame/';
export const WS_PATH = '/ws';
export const TOKEN_KEY = 'colorPage.token';

/** The controls that have a route to Resolve. */
export const ROUTED_WHEELS: readonly WheelId[] = ['lift', 'gamma', 'gain', 'offset'];
export const ROUTED_PARAMS: readonly ParamId[] = ['saturation'];

/** A single control change (local to the tablet: used for undo grouping). */
export type ControlChange =
  | { kind: 'wheel'; id: WheelId; value: WheelValue }
  | { kind: 'param'; id: ParamId; value: number };

/** The part of a grade that reaches Resolve. */
export interface ClipGrade {
  wheels: Record<'lift' | 'gamma' | 'gain' | 'offset', WheelValue>;
  saturation: number;
}

/** A frame exported from Resolve for the tablet. */
export interface FrameInfo {
  id: string;
  /** Resolve timeline id / timeline item id. */
  clipId: string;
  clipName: string;
  /** 1-based position of the clip on the timeline, and how many clips it has. */
  index: number;
  count: number;
  timecode?: string;
  width: number;
  height: number;
  bytes: number;
  /** ms since epoch */
  at: number;
  /** What sent it: Resolve's Grab Still, or the tablet's "Get frame". */
  source: 'still' | 'tablet';
  /** Color Page's node was set to neutral for the export, so the frame shows the clip without it. */
  neutralised: boolean;
}

export type ClientMessage =
  | { type: 'auth'; token: string; protocol: number }
  | { type: 'action'; action: 'openColorPage' | 'grabFrame' }
  /** Which node of each clip Color Page writes to (1-based). */
  | { type: 'target'; node: number }
  /** Write this grade to the frame's clip in Resolve. */
  | { type: 'push'; frameId: string; grade: ClipGrade }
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

export interface Session {
  /** The node Color Page writes to (same number on every clip). */
  node: number;
  /** The frame on the tablet, or null before the first one. */
  frame: FrameInfo | null;
  /** What Color Page last pushed to the frame's clip (null: nothing yet). */
  pushed: ClipGrade | null;
  /** A frame is being exported in Resolve. */
  capturing: boolean;
}

/** How this connection reaches the companion: a USB cable or wireless debugging (both through
 *  `adb reverse`), the PC's Wi-Fi address, or a browser on the PC itself (the preview). */
export type LinkRoute = 'usb' | 'wireless-debugging' | 'wifi' | 'pc';

export type ServerMessage =
  /** `protocol`: a page built for another protocol reloads itself to get the companion's current app. */
  | { type: 'auth.ok'; deviceId: string; protocol: number; route?: LinkRoute }
  | { type: 'auth.failed' }
  | { type: 'resolve'; state: ResolveState }
  | { type: 'session'; session: Session }
  | { type: 'pushResult'; ok: boolean; clipId: string; clipName: string; node: number; error?: string }
  | { type: 'error'; message: string }
  | { type: 'pong' };
