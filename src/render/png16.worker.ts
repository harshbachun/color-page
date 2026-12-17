// Decodes 16-bit frames off the main thread, so the controls stay smooth while a UHD frame arrives.
import { decodePng16 } from './png16';

self.onmessage = async (e: MessageEvent<{ file: Uint8Array<ArrayBuffer>; smallW: number }>) => {
  try {
    const img = await decodePng16(e.data.file, e.data.smallW);
    (self as unknown as Worker).postMessage({ ok: true, img }, [img.data.buffer, img.small.data.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: (err as Error).message });
  }
};
