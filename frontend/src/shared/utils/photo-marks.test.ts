import { describe, expect, it } from 'vitest';
import { areaBetween, isMarked, numberState, parseMeters, straighten, turnMarks, typeDimension } from './photo-marks';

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
      dimensions: [{ axis: 'horizontal' as const, x: 30, y: 10, value_m: 2 }],
      read_dimensions: true,
    };
    expect(turnMarks(marks, 100)).toEqual({
      quarter_turns: 0,
      reference: { start: { x: 100, y: 0 }, end: { x: 100, y: 50 }, meters: 5 },
      areas: [{ left: 40, top: 10, right: 80, bottom: 30 }],
      dividers: [{ start: { x: 20, y: 5 }, end: { x: 0, y: 5 } }],
      dimensions: [{ axis: 'vertical', x: 90, y: 30, value_m: 2 }],
      read_dimensions: true,
    });
  });

  it('replaces the value of the same number and keeps the others', () => {
    const first = typeDimension([], { axis: 'horizontal', x: 100, y: 50 }, 3.4, 1000);
    const both = typeDimension(first, { axis: 'vertical', x: 100, y: 50 }, 2, 1000);
    expect(typeDimension(both, { axis: 'horizontal', x: 103, y: 51 }, 3.41, 1000)).toEqual([
      { axis: 'vertical', x: 100, y: 50, value_m: 2 },
      { axis: 'horizontal', x: 103, y: 51, value_m: 3.41 },
    ]);
  });

  it('keeps in doubt a typed value that does not fit the plan', () => {
    const number = {
      axis: 'vertical' as const,
      x: 10,
      y: 10,
      value_m: 4,
      source: 'user' as const,
      status: 'doubtful' as const,
    };
    const own = { axis: 'vertical' as const, x: 10, y: 10 };
    expect(numberState(number, [{ ...own, value_m: 4 }], 1000)).toBe('doubtful');
    // Corrected, but not read again yet
    expect(numberState(number, [{ ...own, value_m: 4.2 }], 1000)).toBe('typed');
    expect(numberState({ ...number, status: 'checked' }, [{ ...own, value_m: 4 }], 1000)).toBe('typed');
    expect(numberState(number, [], 1000)).toBe('doubtful');
  });

  it('can be read with a length, the permission or enough typed values', () => {
    const area = { left: 0, top: 0, right: 9, bottom: 9 };
    const none = {
      quarter_turns: 0,
      reference: null,
      areas: [area],
      dividers: [],
      dimensions: [],
      read_dimensions: false,
    };
    const own = { axis: 'vertical' as const, x: 1, y: 1, value_m: 2 };
    expect(isMarked(none)).toBe(false);
    expect(isMarked({ ...none, read_dimensions: true })).toBe(true);
    expect(isMarked({ ...none, read_dimensions: true, areas: [] })).toBe(false);
    expect(isMarked({ ...none, dimensions: Array(4).fill(own) })).toBe(false);
    expect(isMarked({ ...none, dimensions: Array(5).fill(own) })).toBe(true);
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
