import type { DwellingInput, Room, RoomKind } from './types';

/** Wiring distance when nobody has measured it. */
export const DEFAULT_DISTANCE_M = 20;

/** First match wins: "Baño dormitorio principal" is a bathroom, not a bedroom. */
const KIND_BY_NAME: ReadonlyArray<readonly [RegExp, RoomKind]> = [
  [/walk.?in|closet|vestidor|armario/, 'closet'],
  [/ban[oi]|sanitario|toilet|ducha/, 'bano'],
  [/lavado|lavander|laundry/, 'lavanderia'],
  [/balcon|terraza|galeria|patio techado|porche/, 'terraza'],
  [/marquesina|garaje|garage|cochera|parqueo|carport/, 'garaje'],
  [/exterior|patio|jardin|piscina|azotea|techo/, 'exterior'],
  [/cocina|kitchen|pantry|despensa/, 'cocina'],
  [
    /dormitorio|habitacion principal|recamara|alcoba|cuarto de servicio/,
    'dormitorio',
  ],
  [/pasillo|hall|vestibulo|corredor|recibidor/, 'pasillo'],
  [/escalera/, 'escalera'],
  [/comedor/, 'comedor'],
  [/sala|estar|living|family|musica|juegos/, 'sala'],
  [/oficina|estudio|despacho|biblioteca/, 'oficina'],
  [/deposito|almacen|cuarto de maquinas|bodega/, 'deposito'],
  [/habitacion|cuarto/, 'dormitorio'],
];

export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function inferRoomKind(name: string): RoomKind {
  const text = plain(name);
  return KIND_BY_NAME.find(([pattern]) => pattern.test(text))?.[1] ?? 'otro';
}

/** Open porches and garages do not count for the general load (NEC 220.5(C)). */
export const isHabitable = (kind: RoomKind) =>
  !['garaje', 'terraza', 'exterior'].includes(kind);

export function resolveRooms(input: DwellingInput): Room[] {
  return input.rooms.map((room) => ({
    ...room,
    kind: room.kind ?? inferRoomKind(room.name),
    level: room.level ?? 1,
    distanceM: room.distanceM ?? DEFAULT_DISTANCE_M,
  }));
}
