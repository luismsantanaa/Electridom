import type { Connection, EquipmentInput, EquipmentKind, Room } from './types';

/** One unit of the equipment the user listed. */
export interface Unit {
  name: string;
  room: Room;
  kind: EquipmentKind;
  watts: number;
  va: number;
  connection: Connection;
  continuous: boolean;
  circuit?: string;
}

const RESISTIVE: readonly EquipmentKind[] = [
  'cooking',
  'dryer',
  'water_heater',
  'heating',
];

export const defaultPowerFactor = (kind: EquipmentKind) =>
  RESISTIVE.includes(kind) ? 1 : 0.9;

/** Heaters and vehicle chargers count as continuous whatever the user says. */
const ALWAYS_CONTINUOUS: readonly EquipmentKind[] = [
  'water_heater',
  'heating',
  'ev_charger',
];

export function expandUnits(
  equipment: EquipmentInput[],
  rooms: Room[],
): Unit[] {
  const byName = new Map(rooms.map((room) => [room.name, room]));
  return equipment.flatMap((item) => {
    const room = byName.get(item.room);
    if (!room) return [];
    const quantity = item.quantity ?? 1;
    return Array.from({ length: quantity }, (_, index) => ({
      name: quantity > 1 ? `${item.name} ${index + 1}` : item.name,
      room,
      kind: item.kind,
      watts: item.watts,
      va: item.watts / (item.powerFactor ?? defaultPowerFactor(item.kind)),
      connection: item.connection ?? '120',
      continuous: item.continuous || ALWAYS_CONTINUOUS.includes(item.kind),
      circuit: item.circuit?.trim() || undefined,
    }));
  });
}

/** Plugged in anywhere: the code already counts them in the general load. */
export const isPortable = (kind: EquipmentKind) =>
  kind === 'receptacle' || kind === 'kitchen' || kind === 'laundry';
