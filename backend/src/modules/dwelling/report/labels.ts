import type {
  CircuitKind,
  EquipmentKind,
  Issue,
  RoomKind,
} from '../engine/types';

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
  kitchen: 'De cocina, de enchufar',
  laundry: 'De lavandería',
  fixed: 'Fijo',
  water_heater: 'Calentador de agua',
  cooking: 'Estufa u horno eléctrico',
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

export const SEVERITY_LABELS: Record<Issue['severity'], string> = {
  error: 'Corregir',
  warning: 'Revisar',
  info: 'Nota',
};
