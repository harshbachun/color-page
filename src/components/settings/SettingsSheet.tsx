// Settings, built from Material 3 components (@material/web) in an M3 dialog surface. Loaded lazily by
// App (React.lazy), so Material Web and Lit are only downloaded when Settings is first opened.
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Hand, Link2Off, MonitorPlay, MousePointerClick, Move, Plus, Minus, RotateCcw, Smartphone, Timer, X,
} from 'lucide-react';
import type { Bridge } from '../../bridge/bridge';
import { revertToPushed, updateSettings, useStore } from '../../state/store';
import { ROUTE_HINT, RouteIcon, targetNode } from '../Chrome';
import { sliderValue, switchSelected } from './m3';
import './settings.css';

const ICON = 22;

export default function SettingsSheet({ bridge, onClose }: { bridge: Bridge; onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const t = targetNode(st);
  const [closing, setClosing] = useState(false);
  const close = () => { if (!closing) { setClosing(true); window.setTimeout(onClose, 200); } };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const connected = st.link === 'connected';
  return (
    <div className={`m3-scrim ${closing ? 'closing' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="m3-dialog m3" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="m3-dialog-head">
          <h2 id="settings-title">Settings</h2>
          <md-icon-button aria-label="Close" onClick={close}><X size={ICON} /></md-icon-button>
        </header>

        <div className="m3-dialog-body">
          <div className="m3-col">
            <section>
              <h3 className="m3-section">Connection</h3>
              <md-list>
                <md-list-item>
                  <span slot="start" className="m3-lead"><RouteIcon route={st.route} connected={connected} size={ICON} /></span>
                  PC
                  <span slot="supporting-text">{st.route ? ROUTE_HINT[st.route] : 'Not connected to the companion yet.'}</span>
                  <span slot="trailing-supporting-text">{st.linkLabel.replace(/^PC · /, '')}</span>
                </md-list-item>
                <md-list-item>
                  <span slot="start" className={`m3-lead ${st.resolve.connected ? 'ok' : ''}`}><MonitorPlay size={ICON} /></span>
                  DaVinci Resolve
                  <span slot="supporting-text">
                    {st.resolve.connected ? st.resolve.product ?? 'Linked' : st.resolve.hint ?? 'Waiting for the PC.'}
                  </span>
                  <span slot="trailing-supporting-text">{st.resolve.connected ? (st.resolve.page === 'color' ? 'Color page' : st.resolve.page ?? '') : 'Not linked'}</span>
                </md-list-item>
              </md-list>
              <div className="m3-actions">
                <md-filled-tonal-button disabled={!st.resolve.connected || st.resolve.page === 'color'} onClick={() => bridge.action('openColorPage')}>
                  Open Color page
                </md-filled-tonal-button>
                <md-outlined-button className="m3-danger" onClick={() => { bridge.action('unpair'); close(); }}>
                  <Link2Off slot="icon" size={18} />Unpair tablet
                </md-outlined-button>
              </div>
            </section>

            <md-divider />

            <section>
              <h3 className="m3-section">Grading in Resolve</h3>
              <md-list>
                <md-list-item>
                  <span slot="start" className="m3-lead m3-node">{t ? t.index : '–'}</span>
                  {t ? `Writes to node ${t.index}${t.label ? ` · ${t.label}` : ''}` : 'Writes to node –'}
                  <span slot="supporting-text">
                    {t ? (t.tools.length ? `In Resolve it uses: ${t.tools.join(', ')}` : 'Empty node in Resolve') : 'Link Resolve to pick a node.'}
                  </span>
                  <span slot="end" className="m3-stepper">
                    <md-outlined-icon-button aria-label="Previous node" disabled={!t || t.index <= 1} onClick={() => t && bridge.setTarget(t.index - 1)}>
                      <Minus size={20} />
                    </md-outlined-icon-button>
                    <md-outlined-icon-button aria-label="Next node" disabled={!t || t.index >= t.count} onClick={() => t && bridge.setTarget(t.index + 1)}>
                      <Plus size={20} />
                    </md-outlined-icon-button>
                  </span>
                </md-list-item>
              </md-list>
              <p className="m3-note">
                Push writes Lift, Gamma, Gain, Offset and Saturation to this node of the frame's clip as an ASC CDL, replacing
                those values. Keep one node for Color Page, ideally the last: the tablet previews its grade on top of the frame.
              </p>
              <div className="m3-actions">
                <md-text-button disabled={!st.session.frame} onClick={() => { revertToPushed(); close(); }}>
                  <RotateCcw slot="icon" size={18} />Back to the grade in Resolve
                </md-text-button>
              </div>
            </section>
          </div>

          <div className="m3-col">
            <section>
              <h3 className="m3-section">Controls</h3>
              <div className="m3-slider-row">
                <div className="m3-slider-text"><span>Drag sensitivity</span><b className="tnum">{settings.sensitivity.toFixed(1)}×</b></div>
                <md-slider min={0.4} max={2} step={0.1} value={settings.sensitivity} labeled valueLabel={`${settings.sensitivity.toFixed(1)}×`}
                  aria-label="Drag sensitivity" onInput={(e) => updateSettings({ sensitivity: Number(sliderValue(e)) })} />
              </div>
              <div className="m3-slider-row">
                <div className="m3-slider-text"><span>Precision speed</span><b className="tnum">{Math.round(settings.precisionFactor * 100)}%</b></div>
                <md-slider min={0.05} max={0.5} step={0.05} value={settings.precisionFactor} labeled
                  valueLabel={`${Math.round(settings.precisionFactor * 100)}%`}
                  aria-label="Precision speed" onInput={(e) => updateSettings({ precisionFactor: Number(sliderValue(e)) })} />
              </div>
              <md-list>
                <md-list-item>
                  <span slot="start" className="m3-lead"><Smartphone size={ICON} /></span>
                  Haptic ticks
                  <span slot="supporting-text">A light tick on resets and number-pad keys</span>
                  <md-switch slot="end" icons showOnlySelectedIcon selected={settings.haptics} aria-label="Haptic ticks"
                    onChange={(e) => updateSettings({ haptics: switchSelected(e) })} />
                </md-list-item>
              </md-list>
            </section>

            <md-divider />

            <section>
              <h3 className="m3-section">Gestures</h3>
              <md-list className="m3-dense">
                <Gesture icon={<Move size={ICON} />} name="Drag" what="a wheel or a value to adjust it" />
                <Gesture icon={<MousePointerClick size={ICON} />} name="Double-tap" what="a wheel, jog strip or value to reset it" />
                <Gesture icon={<Timer size={ICON} />} name="Long-press" what="a value to type an exact number" />
                <Gesture icon={<Hand size={ICON} />} name="Pinch or double-tap" what="the frame to zoom; drag to pan" />
              </md-list>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function Gesture({ icon, name, what }: { icon: React.ReactNode; name: string; what: string }) {
  return (
    <md-list-item>
      <span slot="start" className="m3-lead">{icon}</span>
      {name}
      <span slot="supporting-text">{what}</span>
    </md-list-item>
  );
}
