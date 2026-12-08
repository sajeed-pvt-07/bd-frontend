import { Group, Mesh, Object3D } from 'three';
import { buildCake, SLICE_ANGLE } from './cake-model';

/** The first four children of each part are its frosting, glaze and two cut faces. */
const SHELL_PARTS = 4;

const angleOf = (object: Object3D) => {
  const angle = Math.atan2(object.position.x, object.position.z);
  return angle < 0 ? angle + Math.PI * 2 : angle;
};

describe('buildCake', () => {
  const model = buildCake();
  const rest = model.cake.children.find((child) => child !== model.slice && child !== model.candles) as Group;

  it('makes the slice and the rest from one surface, so no line shows before the cut', () => {
    const sliceFrosting = model.slice.children[0] as Mesh;
    const restFrosting = rest.children[0] as Mesh;

    expect(sliceFrosting.geometry.getAttribute('position')).toBe(restFrosting.geometry.getAttribute('position'));
    expect(sliceFrosting.geometry.getAttribute('normal')).toBe(restFrosting.geometry.getAttribute('normal'));
    const sliceTriangles = sliceFrosting.geometry.getIndex()!.count;
    const allTriangles = sliceTriangles + restFrosting.geometry.getIndex()!.count;
    expect(sliceTriangles / allTriangles).toBeCloseTo(SLICE_ANGLE / (Math.PI * 2), 5);
  });

  it('keeps every drip, swirl and berry whole: nothing sits on a cut line', () => {
    const near = (a: number, b: number) => Math.abs(a - b) < 0.03;
    for (const part of [model.slice, rest]) {
      for (const decoration of part.children.slice(SHELL_PARTS)) {
        const angle = angleOf(decoration);
        expect(near(angle, 0) || near(angle, SLICE_ANGLE) || near(angle, Math.PI * 2)).withContext(`decoration at ${angle}`).toBeFalse();
        expect(angle > 0 && angle < SLICE_ANGLE).toBe(part === model.slice);
      }
    }
  });

  it('puts a wick on top of each of the "2" and "5" candles', () => {
    expect(model.wickTips.length).toBe(2);
    expect(model.wickTips[0].x).toBeLessThan(0);
    expect(model.wickTips[1].x).toBeGreaterThan(0);
    for (const tip of model.wickTips) expect(tip.y).toBeGreaterThan(1.4);
  });
});
