import { describe, expect, it } from 'vitest';
import type { Model3D } from '@shared/types/plan.types';
import { editsFor, openingsOf, placeOn, resize, widthOf } from './openings';

const walls = [
  { x1: 0, y1: 0, x2: 6, y2: 0 },
  { x1: 6, y1: 0, x2: 6, y2: 4 },
];

const model = {
  levels: [
    {
      level: 1,
      doors: [{ id: 'door-1', hinge: [1, 0], closed_end: [1.9, 0], leaf_end: [1, 1], height: 2.1 }],
      windows: [
        { id: 'user-9', start: [3, 0], end: [4, 0], sill: 1, height: 1, thickness: 0.15, by_user: true },
      ],
    },
  ],
} as unknown as Model3D;

describe('openings', () => {
  it('goes on the nearest wall, along it and inside it', () => {
    expect(placeOn(walls, [3, 0.3], 1)).toEqual({ start: [2.5, 0], end: [3.5, 0] });
    expect(placeOn(walls, [5.8, 2], 1)).toEqual({ start: [6, 1.5], end: [6, 2.5] });
    // Near a corner it moves in instead of sticking out
    expect(placeOn(walls, [0.1, 0], 1)).toEqual({ start: [0, 0], end: [1, 0] });
    expect(placeOn(walls, [3, 2], 1)).toBeNull();
  });

  it('changes its width around its middle, in any direction', () => {
    const diagonal = resize({ start: [0, 0], end: [3, 4] }, 10);
    expect(widthOf(diagonal)).toBeCloseTo(10, 2);
    expect(diagonal.start[0] + diagonal.end[0]).toBeCloseTo(3);
  });

  it('saves only what the user did', () => {
    const before = openingsOf(model);
    expect(before.map((o) => [o.id, o.read])).toEqual([['door-1', true], ['user-9', false]]);
    const nothing = editsFor(before, before, { added: [], removed: ['window-old'] });
    expect(nothing.removed).toEqual(['window-old']);
    expect(nothing.added.map((o) => o.id)).toEqual(['user-9']);
    expect(nothing.added[0]).not.toHaveProperty('read');

    const edits = editsFor(before, [], { added: [], removed: [] });
    expect(edits).toEqual({ added: [], removed: ['door-1'] });
  });
});
