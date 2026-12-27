import type {
  AddedOpening,
  Model3D,
  Model3DLevel,
  Model3DWall,
  OpeningEdits,
} from '@shared/types/plan.types';

export type Place = [number, number];

/** A door or a window on the plan of a floor. */
export interface Opening extends AddedOpening {
  /** Read from the plan and not touched by the user. */
  read: boolean;
}

export const DEFAULTS = {
  door: { width: 0.9, sill: 0, height: 2.1 },
  window: { width: 1.5, sill: 0.9, height: 1.2 },
} as const;

/** Farthest from a wall that a click still means that wall, in meters. */
const REACH_M = 0.6;

export function openingsOf(model: Model3D): Opening[] {
  return model.levels.flatMap((level) => [
    ...level.doors.map((d) => ({
      id: d.id,
      kind: 'door' as const,
      level: level.level,
      start: d.hinge,
      end: d.closed_end,
      sill: 0,
      height: d.height,
      read: !d.by_user,
    })),
    ...level.windows.map((w) => ({
      id: w.id,
      kind: 'window' as const,
      level: level.level,
      start: w.start,
      end: w.end,
      sill: w.sill,
      height: w.height,
      read: !w.by_user,
    })),
  ]);
}

const lengthOf = ([ax, ay]: Place, [bx, by]: Place) => Math.hypot(bx - ax, by - ay);

export const widthOf = (opening: { start: Place; end: Place }) =>
  lengthOf(opening.start, opening.end);

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Same middle and direction, another width. */
export function resize<T extends { start: Place; end: Place }>(opening: T, width: number): T {
  const { start, end } = opening;
  const length = lengthOf(start, end) || 1;
  const middle = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const half = [
    ((end[0] - start[0]) / length) * (width / 2),
    ((end[1] - start[1]) / length) * (width / 2),
  ];
  return {
    ...opening,
    start: [round(middle[0] - half[0]), round(middle[1] - half[1])],
    end: [round(middle[0] + half[0]), round(middle[1] + half[1])],
  };
}

/** Opening on the wall nearest to a point, or null when there is none close. */
export function placeOn(
  walls: Model3DWall[],
  point: Place,
  width: number,
): { start: Place; end: Place } | null {
  let best: { distance: number; at: Place; direction: Place } | null = null;
  for (const wall of walls) {
    const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    if (length < 0.05) continue;
    const direction: Place = [(wall.x2 - wall.x1) / length, (wall.y2 - wall.y1) / length];
    const along = (point[0] - wall.x1) * direction[0] + (point[1] - wall.y1) * direction[1];
    // Inside the wall when it fits; a short wall gets it in the middle
    const margin = Math.min(width / 2, length / 2);
    const t = Math.min(length - margin, Math.max(margin, along));
    const at: Place = [wall.x1 + direction[0] * t, wall.y1 + direction[1] * t];
    const nearest = Math.min(length, Math.max(0, along));
    const distance = Math.hypot(
      point[0] - wall.x1 - direction[0] * nearest,
      point[1] - wall.y1 - direction[1] * nearest,
    );
    if (distance <= REACH_M && (!best || distance < best.distance)) {
      best = { distance, at, direction };
    }
  }
  if (!best) return null;
  const { at, direction } = best;
  return resize(
    { start: [at[0] - direction[0], at[1] - direction[1]], end: [at[0] + direction[0], at[1] + direction[1]] },
    width,
  );
}

/** What must be saved so that the model ends up with these openings. */
export function editsFor(before: Opening[], now: Opening[], saved: OpeningEdits): OpeningEdits {
  const kept = new Set(now.filter((o) => o.read).map((o) => o.id));
  return {
    added: now.filter((o) => !o.read).map(({ read: _read, ...opening }) => opening),
    removed: [
      ...new Set([
        ...saved.removed,
        ...before.filter((o) => o.read && !kept.has(o.id)).map((o) => o.id),
      ]),
    ],
  };
}

/** Part of the sheet with the building, with some air around it. */
export function boxOf(level: Model3DLevel) {
  const xs = level.walls.flatMap((w) => [w.x1, w.x2]);
  const ys = level.walls.flatMap((w) => [w.y1, w.y2]);
  if (!xs.length) return { x: 0, y: 0, width: level.width || 1, height: level.depth || 1 };
  const [left, bottom] = [Math.min(...xs) - 1, Math.min(...ys) - 1];
  return {
    x: left,
    y: bottom,
    width: Math.max(...xs) + 1 - left,
    height: Math.max(...ys) + 1 - bottom,
  };
}
