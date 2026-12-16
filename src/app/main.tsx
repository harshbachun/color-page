import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createCompanionBridge } from '../bridge/companion';
import { frameLoader } from '../state/frames';
import { errorToast, onPushResult, store } from '../state/store';
import { App } from './App';
import './styles.css';

const bridge = createCompanionBridge({ onSession: frameLoader(() => bridge), onPushResult, onError: errorToast });
store.attachBridge(bridge);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App bridge={bridge} />
  </StrictMode>,
);
