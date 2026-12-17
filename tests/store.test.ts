import { describe, expect, it } from 'vitest';
import { beginGesture, commitGrade, endGesture, isDirty, redo, showFrame, store, undo, updateGrade } from '../src/state/store';

const setContrast = (v: number) => updateGrade({ kind: 'param', id: 'contrast', value: v }, (g) => ({ ...g, params: { ...g.params, contrast: v } }));

describe('history', () => {
  it('records a whole drag as one undo step, even with two fingers', () => {
    const before = store.get().past.length;
    beginGesture(); beginGesture();
    for (const v of [1.1, 1.2, 1.3]) setContrast(v);
    endGesture();
    expect(store.get().past.length).toBe(before); // second finger still down
    endGesture();
    expect(store.get().past.length).toBe(before + 1);
    undo();
    expect(store.get().grade.params.contrast).toBe(1);
    redo();
    expect(store.get().grade.params.contrast).toBe(1.3);
  });
  it('commits resets as one step and clears redo', () => {
    commitGrade((g) => ({ ...g, params: { ...g.params, contrast: 1 } }));
    expect(store.get().future.length).toBe(0);
    expect(store.get().grade.params.contrast).toBe(1);
  });
});

describe('frames', () => {
  const frame = (id: string, clipId: string) => ({ id, clipId, clipName: clipId, index: 1, count: 2, width: 4, height: 2, bitDepth: 8 as const, bytes: 1, at: 0, source: 'still' as const, neutralised: false });
  it('starts a clip from what was pushed, and keeps each clip\'s unpushed grade', () => {
    const pushed = { wheels: { lift: { y: 0, r: 0, g: 0, b: 0 }, gamma: { y: 0, r: 0, g: 0, b: 0 }, gain: { y: 1, r: 1.2, g: 1, b: 1 }, offset: { y: 25, r: 25, g: 25, b: 25 } }, saturation: 60 };
    showFrame(frame('f1', 'A'), pushed);
    expect(store.get().grade.params.saturation).toBe(60);
    expect(isDirty(store.get())).toBe(false);
    setContrast(1.1); commitGrade((g) => ({ ...g, params: { ...g.params, saturation: 70 } }));
    expect(isDirty(store.get())).toBe(true);
    showFrame(frame('f2', 'B'), null);
    expect(store.get().grade.params.saturation).toBe(50);
    showFrame(frame('f3', 'A'), pushed);
    expect(store.get().grade.params.saturation).toBe(70); // back to clip A: its unpushed grade
    showFrame(frame('f4', 'A'), pushed);
    expect(store.get().grade.params.saturation).toBe(70); // another frame of the same clip keeps it
  });
});
