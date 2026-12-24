import type { PhotoArea, PhotoSettings, Point } from '@shared/types/plan.types';

export const IMAGE_TYPES = new Set(['png', 'jpg', 'jpeg', 'webp', 'tiff']);

/** Lines closer than this to an axis were meant to be straight. */
const SNAP_DEGREES = 4;

export const isMarked = ({ reference, areas }: PhotoSettings) =>
  reference !== null && areas.length > 0;

/** Second point of a line, moved to the horizontal or vertical when it almost is. */
export function straighten(start: Point, end: Point): Point {
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  const limit = Math.tan((SNAP_DEGREES * Math.PI) / 180);
  if (dy <= dx * limit) return { x: end.x, y: start.y };
  if (dx <= dy * limit) return { x: start.x, y: end.y };
  return end;
}

export const areaBetween = (a: Point, b: Point): PhotoArea => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  right: Math.max(a.x, b.x),
  bottom: Math.max(a.y, b.y),
});

/** Marks after turning the picture a quarter clockwise; `height` is the one before it. */
export function turnMarks(marks: PhotoSettings, height: number): PhotoSettings {
  const turn = ({ x, y }: Point): Point => ({ x: height - y, y: x });
  return {
    quarter_turns: (marks.quarter_turns + 1) % 4,
    reference: marks.reference && {
      ...marks.reference,
      start: turn(marks.reference.start),
      end: turn(marks.reference.end),
    },
    areas: marks.areas.map((a) =>
      areaBetween(turn({ x: a.left, y: a.top }), turn({ x: a.right, y: a.bottom })),
    ),
    dividers: marks.dividers.map((d) => ({ start: turn(d.start), end: turn(d.end) })),
  };
}

/** A length as the user writes it, with comma or point. Null when it is not valid. */
export function parseMeters(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0.1 && value <= 200 ? value : null;
}
