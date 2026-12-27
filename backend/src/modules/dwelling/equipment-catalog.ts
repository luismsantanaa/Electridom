import type { Connection, EquipmentKind } from './engine/types';

export interface CatalogEntry {
  name: string;
  kind: EquipmentKind;
  /** Typical nameplate power: a starting point until the real one is read. */
  watts: number;
  connection: Connection;
  averageWatts?: number;
  hoursPerDay?: number;
}

const item = (
  name: string,
  kind: EquipmentKind,
  watts: number,
  connection: Connection = '120',
  averageWatts?: number,
  hoursPerDay?: number,
): CatalogEntry => ({
  name,
  kind,
  watts,
  connection,
  averageWatts,
  hoursPerDay,
});

/** Typical values. The user replaces them with the nameplate of each appliance. */
export const EQUIPMENT_CATALOG: readonly CatalogEntry[] = [
  item('Luz LED', 'lighting', 10, '120', 10, 5),
  item('Luminaria LED de techo', 'lighting', 24, '120', 24, 5),
  item('Reflector exterior', 'lighting', 50, '120', 50, 8),
  item('Abanico de techo', 'receptacle', 80, '120', 50, 10),
  item('Abanico de pie', 'receptacle', 70, '120', 50, 8),
  item('Televisor de 32"', 'receptacle', 60, '120', 40, 5),
  item('Televisor de 55"', 'receptacle', 150, '120', 90, 5),
  item('Computadora portátil', 'receptacle', 90, '120', 45, 6),
  item('Computadora de escritorio', 'receptacle', 400, '120', 150, 6),
  item('Router de internet', 'receptacle', 15, '120', 10, 24),
  item('Plancha', 'receptacle', 1200, '120', 600, 0.5),
  item('Secador de pelo', 'receptacle', 1875, '120', 1500, 0.2),
  item('Aspiradora', 'receptacle', 1200, '120', 1000, 0.3),
  item('Nevera inverter', 'kitchen', 600, '120', 60, 24),
  item('Congelador', 'kitchen', 500, '120', 70, 24),
  item('Microondas', 'kitchen', 1200, '120', 1200, 0.4),
  item('Licuadora', 'kitchen', 600, '120', 400, 0.1),
  item('Cafetera', 'kitchen', 900, '120', 700, 0.5),
  item('Tostadora', 'kitchen', 900, '120', 900, 0.1),
  item('Freidora de aire', 'kitchen', 1700, '120', 1400, 0.4),
  item('Olla arrocera', 'kitchen', 700, '120', 500, 0.7),
  item('Bebedero', 'kitchen', 550, '120', 80, 24),
  item('Lavadora', 'laundry', 600, '120', 400, 0.7),
  item('Lavadora y secadora de gas', 'laundry', 1200, '120', 500, 0.7),
  item('Extractor de cocina', 'fixed', 250, '120', 150, 1),
  item('Lavaplatos', 'fixed', 1200, '120', 900, 0.7),
  item('Triturador de alimentos', 'fixed', 750, '120', 500, 0.05),
  item('Microondas empotrado', 'fixed', 1500, '120', 1200, 0.4),
  item('Motor de portón', 'fixed', 500, '120', 300, 0.1),
  item('Grabador de cámaras', 'receptacle', 95, '120', 60, 24),
  item(
    'Calentador de agua de 40 galones',
    'water_heater',
    4500,
    '240',
    4500,
    1,
  ),
  item('Calentador de agua de paso', 'water_heater', 8000, '240', 8000, 0.5),
  item('Ducha eléctrica', 'water_heater', 3500, '120', 3500, 0.3),
  item('Estufa eléctrica', 'cooking', 12000, '240', 2500, 1),
  item('Tope eléctrico', 'cooking', 7000, '240', 2000, 1),
  item('Horno empotrado', 'cooking', 4000, '240', 2000, 0.5),
  item('Secadora eléctrica', 'dryer', 5500, '240', 4000, 0.7),
  item('Aire de 9,000 BTU inverter', 'cooling', 1000, '240', 550, 8),
  item('Aire de 12,000 BTU inverter', 'cooling', 1450, '240', 750, 8),
  item('Aire de 18,000 BTU inverter', 'cooling', 2150, '240', 1200, 8),
  item('Aire de 24,000 BTU inverter', 'cooling', 2800, '240', 1700, 8),
  item('Aire de ventana de 12,000 BTU', 'cooling', 1300, '120', 1200, 8),
  item('Aire central de 3 toneladas', 'cooling', 4200, '240', 3000, 8),
  item('Calefactor', 'heating', 1500, '120', 1500, 3),
  item('Bomba de agua de 1/2 HP', 'motor', 800, '120', 600, 1),
  item('Bomba de agua de 1 HP', 'motor', 1650, '120', 1100, 1),
  item('Bomba de piscina de 1 HP', 'motor', 1650, '240', 1100, 6),
  item('Cargador de vehículo de 32 A', 'ev_charger', 7680, '240', 7000, 2),
];
