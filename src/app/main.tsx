import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createCompanionBridge } from '../bridge/companion';
import { loadSession, setFrame, store, toast } from '../state/store';
import { App } from './App';
import './styles.css';

const bridge = createCompanionBridge({ onSession: loadSession, onFrame: setFrame, onError: toast });
store.attachBridge(bridge);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App bridge={bridge} />
  </StrictMode>,
);
