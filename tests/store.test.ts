import { describe, expect, it } from 'vitest';
import { beginGesture, commitGrade, endGesture, redo, store, undo, updateGrade } from '../src/state/store';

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
