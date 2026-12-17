// Brings frames from the companion into the viewer: when the session names a new frame, download its
// PNG (8 or 16 bits per channel), hand it to the GPU renderer, then show it (src/state/store.ts showFrame). Browser-only (WebGL),
// so it lives apart from the store, which the tests import.
import type { Bridge } from '../bridge/bridge';
import { renderer } from '../render/renderer';
import type { Session } from '../shared/protocol';
import { applySession, errorToast, setLoading, showFrame, store } from './store';

export function frameLoader(getBridge: () => Bridge) {
  let wanted: string | null = null; // the newest frame id the companion has named
  let last: Session | null = null;
  return function onSession(s: Session) {
    last = s;
    applySession(s);
    const f = s.frame;
    if (!f || f.id === wanted || f.id === store.get().frame?.id) return;
    wanted = f.id;
    setLoading(f, 0);
    getBridge().loadFrame(f, (p) => { if (wanted === f.id) setLoading(f, p); })
      .then((img) => {
        if (wanted !== f.id) { if (img.kind === 'bitmap') img.bitmap.close(); return; } // a newer frame came meanwhile
        renderer.setImage(img);
        showFrame(f, last?.frame?.clipId === f.clipId ? last.pushed : null);
      })
      .catch((e: Error) => {
        if (wanted !== f.id) return;
        wanted = null;
        setLoading(null);
        errorToast(`Frame not loaded: ${e.message}`);
      });
  };
}
