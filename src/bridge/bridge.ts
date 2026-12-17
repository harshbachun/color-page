// The tablet UI talks to the PC companion through this interface (implemented in companion.ts).
import type { ClipGrade, FrameInfo, ResolveState, ServerMessage, Session, LinkRoute } from '../shared/protocol';
import type { FrameImage } from '../render/renderer';

export type LinkState = 'connecting' | 'connected' | 'offline' | 'unpaired';

export interface BridgeStatus {
  link: LinkState;
  /** Human label for the link, e.g. "PC connected" or "Reconnecting in 4 s". */
  linkLabel: string;
  /** How the tablet reaches the PC while connected; undefined otherwise. */
  route?: LinkRoute;
  resolve: ResolveState;
  /** False until a pairing code has been accepted; the app shows the pairing screen meanwhile. */
  paired: boolean;
  /** Last pairing problem, shown under the code field. */
  pairError?: string;
  /** The frame on the tablet, what was pushed to its clip, and the node Color Page writes to. */
  session: Session;
}

export type PushResult = Extract<ServerMessage, { type: 'pushResult' }>;

export interface BridgeEvents {
  onSession(s: Session): void;
  onPushResult(r: PushResult): void;
  onError(message: string): void;
}

export interface Bridge {
  status(): BridgeStatus;
  subscribe(listener: () => void): () => void;
  /** Pairs with a 6-digit code; true when accepted. */
  pair(code: string): Promise<boolean>;
  action(action: 'openColorPage' | 'grabFrame' | 'unpair'): void;
  setTarget(node: number): void;
  /** Writes the grade to the frame's clip in Resolve; the answer comes as onPushResult. */
  push(frameId: string, grade: ClipGrade): boolean;
  /** Downloads a frame's full-resolution PNG and decodes it. */
  /** Downloads the frame and decodes it for the GPU: 8-bit by the browser, 16-bit by png16.ts. */
  loadFrame(frame: FrameInfo, onProgress?: (fraction: number) => void): Promise<FrameImage>;
  dispose(): void;
}
