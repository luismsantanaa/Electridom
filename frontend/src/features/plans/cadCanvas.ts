import type { CadBox, CadDrawing, CadItem } from '@shared/types/plan.types';

/** Maps view coordinates to screen pixels: `screen = coordinate * scale + offset`. */
export interface CadView {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Pen width in screen pixels at every zoom, like LibreCAD's zero-width pens. */
const PEN_WIDTH = 1;
/** Items smaller than this on screen (pixels) are drawn as a dot, which is much faster. */
const DOT_SIZE = 1;
/** Free space around a fitted drawing, in pixels. */
const FIT_MARGIN = 16;
/** At this scale one coordinate step, a fraction of a millimeter, fills one pixel. */
const MAX_SCALE = 1;
/** How far out the user can zoom, relative to the whole drawing fitted to the viewer. */
const MAX_ZOOM_OUT = 0.5;

const SPACE_COLOR = '#22d3ee';

/** View that centers a box and makes it as large as the viewer allows. */
export function fitView([x0, y0, x1, y1]: CadBox, { width, height }: Size): CadView {
  const boxWidth = Math.max(x1 - x0, 1);
  const boxHeight = Math.max(y1 - y0, 1);
  const scale = Math.min(
    Math.max(width - 2 * FIT_MARGIN, 1) / boxWidth,
    Math.max(height - 2 * FIT_MARGIN, 1) / boxHeight,
  );
  return {
    scale,
    x: (width - (x0 + x1) * scale) / 2,
    y: (height - (y0 + y1) * scale) / 2,
  };
}

/** Zoom by a factor keeping the point under the cursor in place. */
export function zoomAt(
  view: CadView,
  factor: number,
  cx: number,
  cy: number,
  whole: CadBox,
  size: Size,
): CadView {
  const minScale = fitView(whole, size).scale * MAX_ZOOM_OUT;
  const scale = Math.min(MAX_SCALE, Math.max(minScale, view.scale * factor));
  const ratio = scale / view.scale;
  return { scale, x: cx - (cx - view.x) * ratio, y: cy - (cy - view.y) * ratio };
}

/**
 * Consecutive items with the same layer, color and kind. Drawing a run of lines as one
 * path is several times faster than one call per line, and keeps the drawing order.
 */
export interface CadRun {
  layer: number;
  color: number;
  filled: boolean;
  items: { path: Path2D; box: CadBox }[];
  box: CadBox;
  /** All the lines of the run; null for fills, where overlaps would cancel out. */
  merged: Path2D | null;
}

export function buildRuns(items: CadItem[]): CadRun[] {
  const runs: CadRun[] = [];
  for (const [layer, color, fill, data, ...box] of items) {
    const filled = fill === 1;
    let run = runs.at(-1);
    if (!run || run.layer !== layer || run.color !== color || run.filled !== filled) {
      run = { layer, color, filled, items: [], box, merged: filled ? null : new Path2D() };
      runs.push(run);
    }
    const path = new Path2D(data);
    run.items.push({ path, box });
    run.merged?.addPath(path);
    run.box = [
      Math.min(run.box[0], box[0]),
      Math.min(run.box[1], box[1]),
      Math.max(run.box[2], box[2]),
      Math.max(run.box[3], box[3]),
    ];
  }
  return runs;
}

/** Whether a box is outside the screen, partly on it, or completely on it. */
export function boxOnScreen(box: CadBox, view: CadView, size: Size): 'none' | 'part' | 'all' {
  const x0 = box[0] * view.scale + view.x;
  const y0 = box[1] * view.scale + view.y;
  const x1 = box[2] * view.scale + view.x;
  const y1 = box[3] * view.scale + view.y;
  if (x1 < 0 || y1 < 0 || x0 > size.width || y0 > size.height) return 'none';
  return x0 >= 0 && y0 >= 0 && x1 <= size.width && y1 <= size.height ? 'all' : 'part';
}

/** Draw what is on screen, in drawing order; returns how many items were drawn. */
export function drawCad(
  ctx: CanvasRenderingContext2D,
  drawing: CadDrawing,
  runs: CadRun[],
  hiddenLayers: ReadonlySet<string>,
  view: CadView,
  size: Size,
  pixelRatio: number,
  background: string,
): number {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size.width, size.height);

  const hidden = drawing.layers.map((layer) => hiddenLayers.has(layer.name));
  const k = view.scale * pixelRatio;
  ctx.setTransform(k, 0, 0, k, view.x * pixelRatio, view.y * pixelRatio);
  // The pen is set in drawing units, so it keeps its width on screen at every zoom.
  ctx.lineWidth = PEN_WIDTH / view.scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const dot = DOT_SIZE / view.scale;
  let drawn = 0;
  for (const run of runs) {
    if (hidden[run.layer]) continue;
    const place = boxOnScreen(run.box, view, size);
    if (place === 'none') continue;
    const color = drawing.colors[run.color];
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (place === 'all' && run.merged) {
      ctx.stroke(run.merged);
      drawn += run.items.length;
      continue;
    }
    for (const { path, box } of run.items) {
      if (place === 'part' && boxOnScreen(box, view, size) === 'none') continue;
      if (Math.max(box[2] - box[0], box[3] - box[1]) < dot) {
        // Skipping these would erase curves drawn as many short lines.
        ctx.fillRect(box[0], box[1], dot, dot);
      } else if (run.filled) {
        ctx.fill(path, 'evenodd');
      } else {
        ctx.stroke(path);
      }
      drawn += 1;
    }
  }
  return drawn;
}

interface OutlinedSpace {
  name: string;
  vertices: { x: number; y: number }[];
}

/** Outline of the detected spaces, with their names at a constant size. */
export function drawSpaces(
  ctx: CanvasRenderingContext2D,
  drawing: CadDrawing,
  spaces: OutlinedSpace[],
  view: CadView,
  pixelRatio: number,
): void {
  const toScreen = (point: { x: number; y: number }): [number, number] => [
    ((point.x - drawing.origin[0]) / drawing.unit) * view.scale + view.x,
    ((drawing.origin[1] - point.y) / drawing.unit) * view.scale + view.y,
  ];
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.lineWidth = 1.5;
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const space of spaces) {
    if (space.vertices.length < 3) continue;
    const points = space.vertices.map(toScreen);
    ctx.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = SPACE_COLOR;
    ctx.stroke();

    const width = ctx.measureText(space.name).width + 8;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    // A name wider than its room would cover the drawing around it.
    if (!space.name || width > Math.max(...xs) - Math.min(...xs)) continue;
    const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
    ctx.fillStyle = 'rgba(8, 47, 73, 0.85)';
    ctx.fillRect(cx - width / 2, cy - 9, width, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(space.name, cx, cy);
  }
}

/** SVG of one view box with the visible layers, for the export button. */
export function toSvg(
  drawing: CadDrawing,
  hiddenLayers: ReadonlySet<string>,
  box: CadBox,
  background: string,
): string {
  const [x0, y0, x1, y1] = box;
  const body = drawing.items
    .filter(
      (item) =>
        !hiddenLayers.has(drawing.layers[item[0]].name) &&
        item[6] >= x0 && item[4] <= x1 && item[7] >= y0 && item[5] <= y1,
    )
    .map((item) => {
      const color = drawing.colors[item[1]];
      return item[2]
        ? `<path fill="${color}" fill-rule="evenodd" d="${item[3]}"/>`
        : `<path stroke="${color}" fill="none" d="${item[3]}"/>`;
    })
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}">` +
    '<style>path{vector-effect:non-scaling-stroke;stroke-width:1px}</style>' +
    `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="${background}"/>` +
    `${body}</svg>`
  );
}
