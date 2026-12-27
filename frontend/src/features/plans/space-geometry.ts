import type { Point } from '@shared/types/plan.types';

export type Axis = 'x' | 'y';

export function boundsOf(points: Point[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    bottom: Math.min(...ys),
    top: Math.max(...ys),
  };
}

function areaOf(points: Point[]): number {
  let twice = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    twice += p.x * q.y - q.x * p.y;
  });
  return Math.abs(twice) / 2;
}

/** Part of the area of an outline that lies before a position, from 0 to 1. */
export function shareBefore(points: Point[], axis: Axis, position: number): number {
  const inside: Point[] = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    if (p[axis] <= position) inside.push(p);
    if (p[axis] <= position !== q[axis] <= position) {
      const t = (position - p[axis]) / (q[axis] - p[axis]);
      inside.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
    }
  });
  return inside.length < 3 ? 0 : areaOf(inside) / areaOf(points);
}
