import { describe, expect, it } from 'vitest';
import { areaBetween, parseMeters, straighten, turnMarks } from './photo-marks';

describe('photo marks', () => {
  it('straightens a line that is almost horizontal or vertical', () => {
    expect(straighten({ x: 0, y: 0 }, { x: 100, y: 3 })).toEqual({ x: 100, y: 0 });
    expect(straighten({ x: 0, y: 0 }, { x: -3, y: 100 })).toEqual({ x: 0, y: 100 });
    expect(straighten({ x: 0, y: 0 }, { x: 100, y: 40 })).toEqual({ x: 100, y: 40 });
  });

  it('accepts the corners of an area in any order', () => {
    expect(areaBetween({ x: 9, y: 2 }, { x: 1, y: 7 })).toEqual({
      left: 1,
      top: 2,
      right: 9,
      bottom: 7,
    });
  });

  it('turns every mark with the picture', () => {
    const marks = {
      quarter_turns: 3,
      reference: { start: { x: 0, y: 0 }, end: { x: 50, y: 0 }, meters: 5 },
      areas: [{ left: 10, top: 20, right: 30, bottom: 60 }],
      dividers: [{ start: { x: 5, y: 80 }, end: { x: 5, y: 100 } }],
    };
    expect(turnMarks(marks, 100)).toEqual({
      quarter_turns: 0,
      reference: { start: { x: 100, y: 0 }, end: { x: 100, y: 50 }, meters: 5 },
      areas: [{ left: 40, top: 10, right: 80, bottom: 30 }],
      dividers: [{ start: { x: 20, y: 5 }, end: { x: 0, y: 5 } }],
    });
  });

  it.each([
    ['5.74', 5.74],
    [' 5,74 ', 5.74],
    ['0', null],
    ['', null],
    ['abc', null],
    ['900', null],
  ])('reads the length %j', (text, expected) => {
    expect(parseMeters(text)).toBe(expected);
  });
});
