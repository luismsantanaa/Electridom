import type {
  CircuitKind,
  Connection,
  EquipmentKind,
  Issue,
  RoomKind,
  Service,
} from '@shared/types/dwelling.types';

export const ROOM_LABELS: Record<RoomKind, string> = {
  sala: 'Sala',
  comedor: 'Comedor',
  cocina: 'Cocina',
  dormitorio: 'Dormitorio',
  bano: 'Baño',
  lavanderia: 'Lavandería',
  pasillo: 'Pasillo',
  escalera: 'Escalera',
  oficina: 'Oficina',
  closet: 'Closet',
  deposito: 'Depósito',
  garaje: 'Garaje',
  terraza: 'Terraza o balcón',
  exterior: 'Exterior',
  otro: 'Otro',
};

export const EQUIPMENT_LABELS: Record<EquipmentKind, string> = {
  lighting: 'Iluminación',
  receptacle: 'De enchufar',
  kitchen: 'De cocina',
  laundry: 'De lavandería',
  fixed: 'Fijo',
  water_heater: 'Calentador de agua',
  cooking: 'Estufa eléctrica',
  dryer: 'Secadora eléctrica',
  cooling: 'Aire acondicionado',
  heating: 'Calefacción',
  motor: 'Bomba o motor',
  ev_charger: 'Cargador de vehículo',
};

export const CIRCUIT_LABELS: Record<CircuitKind, string> = {
  lighting: 'Iluminación',
  receptacles: 'Tomas',
  kitchen: 'Cocina',
  laundry: 'Lavandería',
  bathroom: 'Baños',
  garage: 'Garaje',
  small_fixed: 'Fijos pequeños',
  dedicated: 'Exclusivo',
};

export const SERVICE_LABELS: Record<Service, string> = {
  '120': '120 V, 2 hilos',
  '120/240': '120/240 V, 3 hilos',
  '120/208': '120/208 V, trifásico',
};

export const CONNECTION_LABELS: Record<Connection, string> = {
  '120': '120 V',
  '240': '240 V',
  three_phase: 'Trifásica',
};

export const SEVERITY_LABELS: Record<Issue['severity'], string> = {
  error: 'Corregir',
  warning: 'Revisar',
  info: 'Nota',
};

export const options = <K extends string>(labels: Record<K, string>) =>
  (Object.entries(labels) as [K, string][]).map(([value, label]) => ({ value, label }));

/** Text without accents, case or extra spaces, to compare what people write. */
export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** First match wins. The backend applies the same list when the kind is missing. */
const KIND_BY_NAME: [RegExp, RoomKind][] = [
  [/walk.?in|closet|vestidor|armario/, 'closet'],
  [/ban[oi]|sanitario|toilet|ducha/, 'bano'],
  [/lavado|lavander|laundry/, 'lavanderia'],
  [/balcon|terraza|galeria|patio techado|porche/, 'terraza'],
  [/marquesina|garaje|garage|cochera|parqueo|carport/, 'garaje'],
  [/exterior|patio|jardin|piscina|azotea|techo/, 'exterior'],
  [/cocina|kitchen|pantry|despensa/, 'cocina'],
  [/dormitorio|habitacion principal|recamara|alcoba|cuarto de servicio/, 'dormitorio'],
  [/pasillo|hall|vestibulo|corredor|recibidor/, 'pasillo'],
  [/escalera/, 'escalera'],
  [/comedor/, 'comedor'],
  [/sala|estar|living|family|musica|juegos/, 'sala'],
  [/oficina|estudio|despacho|biblioteca/, 'oficina'],
  [/deposito|almacen|cuarto de maquinas|bodega/, 'deposito'],
  [/habitacion|cuarto/, 'dormitorio'],
];

export function inferRoomKind(name: string): RoomKind {
  const text = plain(name);
  return KIND_BY_NAME.find(([pattern]) => pattern.test(text))?.[1] ?? 'otro';
}

export const wholeNumber = (value: number) => Math.round(value).toLocaleString('en-US');

export const conductorLabel = (size: string) =>
  Number(size) >= 250 ? `${size} kcmil` : `${size} AWG`;
