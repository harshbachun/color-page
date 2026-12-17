// Unpushed grades survive a reload (the Android shell moving the app to another route).
import { describe, expect, it, vi } from 'vitest';
import type { FrameInfo } from '../src/shared/protocol';

const frame = (id: string, clipId: string): FrameInfo => ({ id, clipId, clipName: clipId, index: 1, count: 2, width: 4, height: 2, bitDepth: 16, bytes: 1, at: 0, source: 'still', neutralised: false });
const fresh = async () => { vi.resetModules(); return import('../src/state/store'); };

describe('unpushed work', () => {
  it('is saved before a move and comes back with its clip after the reload', async () => {
    const saved: { json: string | null } = { json: null };
    const disk = { load: () => saved.json, save: (j: string) => { saved.json = j; } };

    const a = await fresh();
    a.attachWorkStore(disk);
    a.showFrame(frame('f1', 'A'), null);
    a.commitGrade((g) => ({ ...g, params: { ...g.params, saturation: 72 } }));
    a.showFrame(frame('f2', 'B'), null); // A is left with an unpushed grade
    a.commitGrade((g) => ({ ...g, params: { ...g.params, saturation: 40 } }));
    expect(a.canMove()).toBe(true); // saves
    expect(Object.keys(JSON.parse(saved.json!).clips).sort()).toEqual(['A', 'B']);

    const b = await fresh(); // the reload
    b.attachWorkStore(disk);
    b.showFrame(frame('f3', 'B'), null);
    expect(b.store.get().grade.params.saturation).toBe(40);
    expect(b.store.get().past.length).toBe(1); // undo history came too
    expect(b.store.get().toast?.text).toMatch(/unpushed grade/);
    b.showFrame(frame('f4', 'A'), null);
    expect(b.store.get().grade.params.saturation).toBe(72);
  });

  it('does not keep a clip once its grade is what Resolve has', async () => {
    const saved: { json: string | null } = { json: null };
    const s = await fresh();
    s.attachWorkStore({ load: () => saved.json, save: (j) => { saved.json = j; } });
    s.showFrame(frame('f1', 'A'), null);
    s.commitGrade((g) => ({ ...g, params: { ...g.params, saturation: 60 } }));
    s.saveWork();
    expect(Object.keys(JSON.parse(saved.json!).clips)).toEqual(['A']);
    s.applySession({ node: 1, frame: frame('f1', 'A'), capturing: false, pushed: s.clipGradeOf(s.store.get().grade) });
    s.saveWork();
    expect(Object.keys(JSON.parse(saved.json!).clips)).toEqual([]);
  });

  it('is not moved mid-drag', async () => {
    const s = await fresh();
    s.beginGesture();
    expect(s.canMove()).toBe(false);
    s.endGesture();
    expect(s.canMove()).toBe(true);
  });
});
