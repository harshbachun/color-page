// The Material 3 components Settings uses (Google's @material/web), registered once when the Settings
// chunk loads, plus their JSX types. Only these are imported, not @material/web/all.js.
import '@material/web/button/filled-tonal-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/text-button.js';
import '@material/web/divider/divider.js';
import '@material/web/iconbutton/icon-button.js';
import '@material/web/iconbutton/outlined-icon-button.js';
import '@material/web/list/list.js';
import '@material/web/list/list-item.js';
import '@material/web/slider/slider.js';
import '@material/web/switch/switch.js';
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type El<P = object> = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & P;
interface Button { disabled?: boolean; type?: 'button' | 'submit' | 'reset' }

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'md-filled-tonal-button': El<Button>;
      'md-outlined-button': El<Button>;
      'md-text-button': El<Button>;
      'md-divider': El<{ inset?: boolean }>;
      'md-icon-button': El<Button & { 'aria-label'?: string }>;
      'md-outlined-icon-button': El<Button & { 'aria-label'?: string }>;
      'md-list': El;
      'md-list-item': El<{ type?: 'text' | 'button' | 'link'; disabled?: boolean }>;
      'md-slider': El<{ min?: number; max?: number; step?: number; value?: number; labeled?: boolean; ticks?: boolean; valueLabel?: string; disabled?: boolean }>;
      'md-switch': El<{ selected?: boolean; icons?: boolean; showOnlySelectedIcon?: boolean; disabled?: boolean }>;
    }
  }
}

/** The value of an md-slider or md-switch from its input/change event. */
export const sliderValue = (e: { currentTarget: EventTarget }) => (e.currentTarget as unknown as { value: number }).value;
export const switchSelected = (e: { currentTarget: EventTarget }) => (e.currentTarget as unknown as { selected: boolean }).selected;
