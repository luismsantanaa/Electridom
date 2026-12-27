import type { DwellingInput, EquipmentKind, RoomKind } from '@shared/types/dwelling.types';
import type { VersionDetail } from '@shared/types/project.types';
import { inferRoomKind, plain } from './dwelling-labels';

/** Types used before the current engine, for files and versions people already have. */
export function oldKind(label: string, name: string, room: RoomKind): EquipmentKind | undefined {
  const inKitchen = room === 'cocina' || room === 'comedor';
  if (label === 'electrodomestico') {
    if (/lavadora|secadora/.test(plain(name))) return 'laundry';
    // The hood may not share the circuits of the kitchen outlets (210.52(B)(2))
    if (/extractor de (grasa|cocina|olor)|campana/.test(plain(name))) return 'fixed';
    return inKitchen ? 'kitchen' : 'receptacle';
  }
  if (label === 'tomacorriente' || label === 'toma_general') {
    return inKitchen ? 'kitchen' : 'receptacle';
  }
  if (label === 'climatizacion') return 'cooling';
  if (label === 'iluminacion') return 'lighting';
  if (label === 'especial') return /bomba|motor/.test(plain(name)) ? 'motor' : 'fixed';
  return undefined;
}

/**
 * What a version of the previous engine saved, as data for the current one. That
 * engine did not ask for the service, the floors or the voltage of the equipment:
 * those are assumptions the user has to check.
 */
export function fromPrevious({
  surfaces,
  consumptions,
}: NonNullable<VersionDetail['previous']>): DwellingInput {
  return {
    dwelling: 'house',
    service: '120/240',
    feeder: { lengthM: 20, material: 'Cu' },
    rooms: surfaces.map((s) => ({
      name: s.environment,
      areaM2: Number(s.areaM2),
      kind: inferRoomKind(s.environment),
    })),
    equipment: consumptions.map((c) => {
      const kind =
        oldKind(plain(c.type ?? ''), c.name, inferRoomKind(c.environment)) ?? 'receptacle';
      return {
        name: c.name,
        room: c.environment,
        kind,
        watts: Number(c.watts),
        connection: kind === 'cooling' ? '240' : '120',
      };
    }),
  };
}
