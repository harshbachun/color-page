// Tablet preview frame (PC only, served at /preview/). Shows the real app in an iframe at the size it
// gets on the Samsung Galaxy Tab A9+, following CodeDeck's tablet preview:
// - screen 1920 x 1200 px at density 1.5 = 1280 x 800 CSS px, landscape;
// - One UI swipe gestures, so no navigation bar; the status bar takes 24 px (One UI default, as in
//   CodeDeck - not measured on the device), leaving an app area of 1280 x 776 CSS px.
// The frame is purely visual: remove it by opening / on the tablet itself.
import './frame.css';

export const SCREEN = { w: 1280, h: 800 };
export const STATUS_BAR = 24;
export const APP_AREA = { w: SCREEN.w, h: SCREEN.h - STATUS_BAR };
const BEZEL = 52; // ~10 mm on the 11" panel at 1280 CSS px across

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('tp-stage'), device = $('tp-device'), screen = $('tp-screen');
const app = $<HTMLIFrameElement>('tp-app'), fit = $<HTMLInputElement>('tp-fit'), touch = $<HTMLInputElement>('tp-touch');

function layout() {
  const dw = SCREEN.w + BEZEL * 2, dh = SCREEN.h + BEZEL * 2;
  device.style.width = `${dw}px`; device.style.height = `${dh}px`;
  screen.style.left = screen.style.top = `${BEZEL}px`;
  screen.style.width = `${SCREEN.w}px`; screen.style.height = `${SCREEN.h}px`;
  screen.style.setProperty('--status-h', `${STATUS_BAR}px`);
  app.style.width = `${APP_AREA.w}px`; app.style.height = `${APP_AREA.h}px`;
  const s = fit.checked ? Math.max(0.1, Math.min((stage.clientWidth - 48) / dw, (stage.clientHeight - 48) / dh)) : 1;
  device.classList.toggle('is-actual', !fit.checked);
  device.style.transform = fit.checked ? `translate(-50%, -50%) scale(${s})` : 'none';
  $('tp-size').textContent = `Landscape · screen ${SCREEN.w}×${SCREEN.h} · app area ${APP_AREA.w}×${APP_AREA.h} CSS px · shown at ${Math.round(s * 100)}%`;
}
new ResizeObserver(layout).observe(stage);
fit.addEventListener('change', layout);
$('tp-reload').addEventListener('click', () => app.contentWindow?.location.reload());

// Optional "finger" cursor: a translucent dot that follows the mouse over the screen, so screenshots
// and screen recordings of the preview read as touch. Purely cosmetic.
const dot = document.createElement('div');
dot.className = 'tp-touch-dot';
document.body.append(dot);
touch.addEventListener('change', () => { document.body.classList.toggle('touch-cursor', touch.checked); dot.style.opacity = '0'; });
app.addEventListener('load', () => {
  const doc = app.contentDocument;
  if (!doc) return;
  const move = (e: PointerEvent) => {
    if (!touch.checked) return;
    const r = app.getBoundingClientRect(), k = r.width / APP_AREA.w;
    dot.style.left = `${r.left + e.clientX * k}px`; dot.style.top = `${r.top + e.clientY * k}px`; dot.style.opacity = '1';
  };
  doc.addEventListener('pointermove', move, true);
  doc.addEventListener('pointerdown', (e) => { move(e); dot.classList.add('down'); }, true);
  doc.addEventListener('pointerup', () => dot.classList.remove('down'), true);
  doc.documentElement.addEventListener('pointerleave', () => { dot.style.opacity = '0'; });
  if (touch.checked) doc.documentElement.style.cursor = 'none';
  touch.addEventListener('change', () => { doc.documentElement.style.cursor = touch.checked ? 'none' : ''; });
});

const tick = () => { const d = new Date(); $('tp-clock').textContent = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
tick(); setInterval(tick, 30_000);
layout();
