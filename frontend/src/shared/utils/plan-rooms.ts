import type { Room, RoomKind } from '@shared/types/dwelling.types';
import type { DetectedSpace } from '@shared/types/plan.types';
import { estimateLength, type RoomPlace } from './circuit-length';
import { inferRoomKind } from './dwelling-labels';

const KIND_BY_TYPE: Record<string, RoomKind> = {
  bedroom: 'dormitorio',
  dormitorio: 'dormitorio',
  bathroom: 'bano',
  bano: 'bano',
  baño: 'bano',
  kitchen: 'cocina',
  cocina: 'cocina',
  living_room: 'sala',
  sala: 'sala',
  dining_room: 'comedor',
  comedor: 'comedor',
  hallway: 'pasillo',
  pasillo: 'pasillo',
  garage: 'garaje',
  garaje: 'garaje',
  office: 'oficina',
  oficina: 'oficina',
  laundry: 'lavanderia',
  lavanderia: 'lavanderia',
  storage: 'deposito',
  almacen: 'deposito',
  deposito: 'deposito',
  balcony: 'terraza',
  balcon: 'terraza',
  balcón: 'terraza',
  stairs: 'escalera',
  escalera: 'escalera',
  escaleras: 'escalera',
};
/** Smallest area the calculation accepts. */
const MIN_AREA_M2 = 0.1;

export type RoomPlaces = Record<string, RoomPlace>;

export interface PlanRooms {
  rooms: Room[];
  /** Spaces nobody has identified. Left out until the user adds them. */
  excluded: Room[];
  /** Where each room is, by name, when the plan tells it. */
  places: RoomPlaces;
}

/** Turn the spaces of a plan into the rooms of the calculator. */
export function planRooms(spaces: DetectedSpace[]): PlanRooms {
  const plan: PlanRooms = { rooms: [], excluded: [], places: {} };
  const used = new Map<string, number>();

  for (const space of spaces) {
    if (space.area_m2 < MIN_AREA_M2) continue;
    // The calculation tells rooms apart by name, and PDF plans repeat them
    const base = space.name?.trim() || 'Espacio';
    const times = (used.get(base) ?? 0) + 1;
    used.set(base, times);
    const name = times > 1 ? `${base} (${times})` : base;
    const { location } = space;
    // The name says more than the type: a "Lavado" may come as an unknown space
    const byName = inferRoomKind(base);
    const byType = KIND_BY_TYPE[space.space_type ?? ''];
    const room: Room = {
      name,
      areaM2: Math.round(space.area_m2 * 100) / 100,
      kind: byName === 'otro' ? (byType ?? 'otro') : byName,
      ...(location && { level: location.level }),
    };
    if (location) {
      plan.places[name] = {
        level: location.level,
        points: space.vertices.map(({ x, y }) => [
          x - location.origin_x,
          y - location.origin_y,
        ]),
      };
    }
    const known = room.kind !== 'otro' || space.is_verified;
    (known ? plan.rooms : plan.excluded).push(room);
  }
  return plan;
}

/** Wiring distance of each room from the one that has the panel. */
export function withDistances(rooms: Room[], places: RoomPlaces, panelRoom: string): Room[] {
  const panel = places[panelRoom];
  if (!panel) return rooms;
  return rooms.map((room) => {
    const place = places[room.name];
    const distanceM = place && estimateLength(panel, [place]);
    return distanceM ? { ...room, distanceM } : room;
  });
}
