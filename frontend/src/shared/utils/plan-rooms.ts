import type { Surface } from '@shared/types/calc.types';
import type { RoomPlace } from './circuit-length';
import type { DetectedSpace } from '@shared/types/plan.types';

// NEC 220 leaves open porches and garages out of the floor area for general lighting
const OUTSIDE_FLOOR_AREA = new Set([
  'garaje',
  'garage',
  'balcon',
  'balcón',
  'balcony',
]);
const UNKNOWN_TYPES = new Set(['otro', 'unknown']);
/** Smallest area the calculation accepts. */
const MIN_AREA_M2 = 0.1;

export interface PlanRooms {
  /** Rooms that count for the general lighting load. */
  surfaces: Surface[];
  /** Left out by default; the user can add them one by one. */
  excluded: { surface: Surface; reason: string }[];
  /** Where each room is, by name. Only DXF plans tell it. */
  places: Record<string, RoomPlace>;
}

/** Turn the spaces of a plan into the rooms of the calculator. */
export function planRooms(spaces: DetectedSpace[]): PlanRooms {
  const result: PlanRooms = { surfaces: [], excluded: [], places: {} };
  const used = new Map<string, number>();

  for (const space of spaces) {
    if (space.area_m2 < MIN_AREA_M2) continue;
    // The calculation tells rooms apart by name, and PDF plans repeat them
    const base = space.name?.trim() || 'Espacio';
    const times = (used.get(base) ?? 0) + 1;
    used.set(base, times);
    const { location } = space;
    const surface: Surface = {
      name: times > 1 ? `${base} (${times})` : base,
      area_m2: Math.round(space.area_m2 * 100) / 100,
      ...(location && { level: location.level }),
    };
    if (location) {
      result.places[surface.name] = {
        level: location.level,
        points: space.vertices.map(({ x, y }) => [
          x - location.origin_x,
          y - location.origin_y,
        ]),
      };
    }

    const type = space.space_type ?? 'unknown';
    if (OUTSIDE_FLOOR_AREA.has(type)) {
      result.excluded.push({ surface, reason: 'exterior o garaje' });
    } else if (UNKNOWN_TYPES.has(type) && !space.is_verified) {
      result.excluded.push({ surface, reason: 'sin identificar' });
    } else {
      result.surfaces.push(surface);
    }
  }
  return result;
}
