/** Where a room is in the building, in meters. Every floor shares the same origin. */
export interface RoomPlace {
  level: number;
  points: [number, number][];
}

// Usual heights in Dominican housing, the same ones the 3D model uses
const CEILING_M = 2.7;
const FLOOR_TO_FLOOR_M = 2.85;
const PANEL_M = 1.5;
const OUTLET_M = 0.3;

function center({ points }: RoomPlace): [number, number] {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
}

/**
 * Length of wire from the panel to the farthest point of the rooms a circuit feeds.
 *
 * The wire goes up to the ceiling, along the walls (so in right angles) and down to an
 * outlet. It is an estimate: the panel is taken at the middle of its room.
 */
export function estimateLength(panel: RoomPlace, rooms: RoomPlace[]): number | null {
  if (!panel.points.length || !rooms.some((room) => room.points.length)) return null;
  const [px, py] = center(panel);
  const farthest = Math.max(
    ...rooms.flatMap((room) =>
      room.points.map(
        ([x, y]) =>
          Math.abs(x - px) +
          Math.abs(y - py) +
          Math.abs(room.level - panel.level) * FLOOR_TO_FLOOR_M,
      ),
    ),
  );
  const length = CEILING_M - PANEL_M + farthest + (CEILING_M - OUTLET_M);
  return Math.ceil(length * 2) / 2;
}
