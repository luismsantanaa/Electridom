import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CadDrawing } from '@shared/types/plan.types';
import { boxOnScreen, buildRuns, drawCad, fitView, toSvg, zoomAt } from './cadCanvas';
import type { CadRun } from './cadCanvas';

const SIZE = { width: 1000, height: 600 };

const drawing: CadDrawing = {
  items: [
    [0, 0, 0, 'M0 0L100 0', 0, 0, 100, 0],
    [1, 1, 1, 'M200 200L300 200L300 300Z', 200, 200, 300, 300],
    [0, 0, 0, 'M900 900L1000 1000', 900, 900, 1000, 1000],
  ],
  colors: ['#ff0000', '#00ff00'],
  layers: [
    { name: 'WALLS', color: '#ff0000', visible: true },
    { name: 'FURNITURE', color: '#00ff00', visible: true },
  ],
  sheets: [{ name: 'Hoja 1', box: [0, 0, 1000, 1000] }],
  box: [0, 0, 1000, 1000],
  origin: [0, 10],
  unit: 0.01,
  units: 'meters',
  dxf_version: 'AC1024',
  entity_count: 3,
};

function fakeContext() {
  return {
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    lineWidth: 0,
  } as unknown as CanvasRenderingContext2D & {
    stroke: ReturnType<typeof vi.fn>;
    fill: ReturnType<typeof vi.fn>;
  };
}

/** Records the path data, which jsdom does not support. */
class FakePath {
  data: string[];
  constructor(data?: string) {
    this.data = data ? [data] : [];
  }
  addPath(other: FakePath) {
    this.data.push(...other.data);
  }
}

let runs: CadRun[];
beforeAll(() => {
  vi.stubGlobal('Path2D', FakePath);
  runs = buildRuns(drawing.items);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('buildRuns', () => {
  it('joins consecutive lines of the same layer and color, keeping the order', () => {
    const [line, triangle, other] = drawing.items;

    const result = buildRuns([line, other, triangle, line]);

    expect(result.map((run) => [run.layer, run.filled, run.items.length])).toEqual([
      [0, false, 2],
      [1, true, 1],
      [0, false, 1],
    ]);
    expect((result[0].merged as unknown as FakePath).data).toEqual([line[3], other[3]]);
    expect(result[0].box).toEqual([0, 0, 1000, 1000]);
    expect(result[1].merged).toBeNull(); // overlapping fills would cancel out
  });
});

describe('fitView', () => {
  it('centers the box and fills the viewer along its tightest side', () => {
    const view = fitView([100, 100, 300, 200], SIZE);

    const left = 100 * view.scale + view.x;
    const right = 300 * view.scale + view.x;
    const top = 100 * view.scale + view.y;
    const bottom = 200 * view.scale + view.y;
    expect(left).toBeCloseTo(SIZE.width - right);
    expect(top).toBeCloseTo(SIZE.height - bottom);
    expect(right - left).toBeCloseTo(SIZE.width - 32);
    expect(bottom - top).toBeLessThanOrEqual(SIZE.height - 32);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the cursor in place', () => {
    const view = fitView(drawing.box, SIZE);
    const before = [(400 - view.x) / view.scale, (250 - view.y) / view.scale];

    const zoomed = zoomAt(view, 1.5, 400, 250, drawing.box, SIZE);

    expect(zoomed.scale).toBeGreaterThan(view.scale);
    expect((400 - zoomed.x) / zoomed.scale).toBeCloseTo(before[0]);
    expect((250 - zoomed.y) / zoomed.scale).toBeCloseTo(before[1]);
  });

  it('stops zooming out when the whole drawing is already small', () => {
    const view = fitView(drawing.box, SIZE);

    expect(zoomAt(view, 0.0001, 0, 0, drawing.box, SIZE).scale).toBeCloseTo(view.scale * 0.5);
  });
});

describe('drawCad', () => {
  it('keeps the same line width on screen at every zoom', () => {
    for (const scale of [0.01, 0.3, 1]) {
      const ctx = fakeContext();
      drawCad(ctx, drawing, runs, new Set(), { scale, x: 0, y: 0 }, SIZE, 2, '#000');
      expect(ctx.lineWidth * scale).toBeCloseTo(1);
    }
  });

  it('skips hidden layers without changing the drawing', () => {
    const view = fitView(drawing.box, SIZE);
    const all = fakeContext();
    const some = fakeContext();

    expect(drawCad(all, drawing, runs, new Set(), view, SIZE, 1, '#000')).toBe(3);
    expect(drawCad(some, drawing, runs, new Set(['FURNITURE']), view, SIZE, 1, '#000')).toBe(2);
    expect(all.fill).toHaveBeenCalledWith(runs[1].items[0].path, 'evenodd');
    expect(some.fill).not.toHaveBeenCalled();
  });

  it('draws a run that is completely on screen with one call', () => {
    const ctx = fakeContext();
    const lines = buildRuns([drawing.items[0], drawing.items[2]]);

    expect(drawCad(ctx, drawing, lines, new Set(), fitView(drawing.box, SIZE), SIZE, 1, '#000')).toBe(2);

    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.stroke).toHaveBeenCalledWith(lines[0].merged);
  });

  it('draws only the lines on screen when a run is partly outside', () => {
    const ctx = fakeContext();
    const lines = buildRuns([drawing.items[0], drawing.items[2]]);

    drawCad(ctx, drawing, lines, new Set(), { scale: 1, x: 0, y: 0 }, SIZE, 1, '#000');

    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.stroke).toHaveBeenCalledWith(lines[0].items[0].path);
  });

  it('draws fills smaller than a pixel as a dot instead of dropping them', () => {
    const ctx = fakeContext();

    // At this scale the 100-unit triangle measures half a pixel.
    drawCad(ctx, drawing, runs, new Set(), { scale: 0.005, x: 0, y: 0 }, SIZE, 1, '#000');

    expect(ctx.fill).not.toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalledWith(200, 200, 200, 200);
  });

  it('tells what is on screen', () => {
    const view = { scale: 1, x: 0, y: 0 };

    expect(boxOnScreen([0, 0, 100, 0], view, SIZE)).toBe('all');
    expect(boxOnScreen([900, 100, 1100, 200], view, SIZE)).toBe('part');
    expect(boxOnScreen([900, 900, 1000, 1000], view, SIZE)).toBe('none');
  });
});

describe('toSvg', () => {
  it('exports the visible layers of the current box', () => {
    const svg = toSvg(drawing, new Set(['FURNITURE']), [0, 0, 500, 500], '#000000');

    expect(svg).toContain('viewBox="0 0 500 500"');
    expect(svg).toContain('M0 0L100 0');
    expect(svg).not.toContain('M200 200'); // hidden layer
    expect(svg).not.toContain('M900 900'); // outside the box
  });
});
