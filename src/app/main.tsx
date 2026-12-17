import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createCompanionBridge } from '../bridge/companion';
import { frameLoader } from '../state/frames';
import { attachWorkStore, canMove, errorToast, onPushResult, store } from '../state/store';
import { App } from './App';
import './styles.css';

// The Android shell asks this before moving the app to another route (a reload).
(window as unknown as { colorPageCanMove: () => boolean }).colorPageCanMove = canMove;

// Unpushed grades are kept where every route can read them: the Android shell, else localStorage.
const WORK_KEY = 'colorPage.work';
const sh = (window as unknown as { ColorPageShell?: { getWork?(): string; setWork?(json: string): void } }).ColorPageShell;
attachWorkStore(sh?.getWork && sh.setWork
  ? { load: () => sh.getWork!(), save: (j) => sh.setWork!(j) }
  : { load: () => localStorage.getItem(WORK_KEY), save: (j) => localStorage.setItem(WORK_KEY, j) });

const bridge = createCompanionBridge({ onSession: frameLoader(() => bridge), onPushResult, onError: errorToast });
store.attachBridge(bridge);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App bridge={bridge} />
  </StrictMode>,
);
