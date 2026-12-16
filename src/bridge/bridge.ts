// The tablet UI talks to the PC companion through this interface (implemented in companion.ts).
import type { ControlChange, GesturePhase, ResolveState, Session } from '../shared/protocol';

export type LinkState = 'connecting' | 'connected' | 'offline' | 'unpaired';

export interface BridgeStatus {
  link: LinkState;
  /** Human label for the link, e.g. "PC connected" or "Reconnecting in 4 s". */
  linkLabel: string;
  resolve: ResolveState;
  /** False until a pairing code has been accepted; the app shows the pairing screen meanwhile. */
  paired: boolean;
  /** Last pairing problem, shown under the code field. */
  pairError?: string;
  /** The current clip, the node Color Page writes to, and whether that node is switched off. */
  session: Session;
}

/** Resolve's thumbnail of the current clip, as RGBA pixels. */
export interface Frame { clipId: string; w: number; h: number; pixels: Uint8ClampedArray<ArrayBuffer> }

export interface BridgeEvents {
  /** A clip came up (or the link started): load what Color Page wrote there before. */
  onSession(s: Session): void;
  onFrame(f: Frame): void;
  onError(message: string): void;
}

export interface Bridge {
  status(): BridgeStatus;
  subscribe(listener: () => void): () => void;
  send(change: ControlChange, phase: GesturePhase): void;
  /** Pairs with a 6-digit code; true when accepted. */
  pair(code: string): Promise<boolean>;
  action(action: 'openColorPage' | 'refreshFrame' | 'unpair'): void;
  setTarget(node: number): void;
  setBypass(enabled: boolean): void;
  dispose(): void;
}
