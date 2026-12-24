import { describe, expect, it } from 'vitest';
import { estimateLength, type RoomPlace } from './circuit-length';

function room(x: number, y: number, level = 1): RoomPlace {
  return {
    level,
    points: [
      [x, y],
      [x + 4, y],
      [x + 4, y + 3],
      [x, y + 3],
    ],
  };
}

describe('estimateLength', () => {
  const panel = room(0, 0);

  it('reaches the farthest corner in right angles, up to the ceiling and down', () => {
    // 1.2 m up + (12 + 4.5) m along the walls + 2.4 m down, rounded up to half a meter
    expect(estimateLength(panel, [room(10, 3)])).toBe(20.5);
  });

  it('measures to the farthest room of the circuit', () => {
    expect(estimateLength(panel, [panel, room(10, 3)])).toBe(20.5);
  });

  it('adds the height of each floor', () => {
    // 20.1 m plus one floor of 2.85 m
    expect(estimateLength(panel, [room(10, 3, 2)])).toBe(23);
  });

  it('gives nothing when the rooms are not on the plan', () => {
    expect(estimateLength(panel, [])).toBeNull();
  });
});
