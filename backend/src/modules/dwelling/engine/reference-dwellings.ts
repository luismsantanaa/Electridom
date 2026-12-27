import type { DwellingInput } from './types';

/**
 * Dwellings with a result worked out by hand, step by step, from the articles.
 * They cover the cases the engine must get right for any house, not one in particular.
 * Power factor 1 keeps the arithmetic easy to follow.
 */
export interface ReferenceDwelling {
  name: string;
  input: DwellingInput;
  /** Hand calculation, in the order of Article 220. */
  steps: string[];
  demandVA: number;
  mainBreaker: number;
  feederSize: string;
}

const room = (name: string, areaM2: number, level = 1) => ({
  name,
  areaM2,
  level,
  distanceM: 12,
});

export const REFERENCE_DWELLINGS: ReferenceDwelling[] = [
  {
    name: 'Apartamento pequeño, 120 V',
    input: {
      dwelling: 'apartment',
      service: '120',
      rooms: [
        room('Sala', 16),
        room('Cocina', 8),
        room('Dormitorio', 12),
        room('Baño', 4),
      ],
      equipment: [
        { name: 'Televisor', room: 'Sala', kind: 'receptacle', watts: 120 },
        { name: 'Nevera', room: 'Cocina', kind: 'kitchen', watts: 300 },
      ],
      feeder: { lengthM: 10 },
    },
    steps: [
      '40 m² × 33 = 1,320',
      '+ 2 × 1,500 de cocina + 1,500 de lavandería = 5,820',
      '3,000 + 2,820 × 0.35 = 3,987',
      '3,987 / 120 = 33.2 A → 35 A',
    ],
    demandVA: 3987,
    mainBreaker: 35,
    feederSize: '8',
  },
  {
    name: 'Casa de un nivel, estufa de gas',
    input: {
      dwelling: 'house',
      service: '120/240',
      rooms: [
        room('Sala', 28),
        room('Comedor', 14),
        room('Cocina', 12),
        room('Dormitorio principal', 18),
        room('Dormitorio 2', 13),
        room('Dormitorio 3', 13),
        room('Baño principal', 5),
        room('Baño común', 4),
        room('Lavandería', 3),
        room('Marquesina', 18),
      ],
      equipment: [
        {
          name: 'Aire',
          room: 'Dormitorio principal',
          kind: 'cooling',
          watts: 1300,
          powerFactor: 1,
          connection: '240',
        },
        {
          name: 'Bomba',
          room: 'Marquesina',
          kind: 'motor',
          watts: 800,
          powerFactor: 1,
        },
      ],
      feeder: { lengthM: 15 },
    },
    steps: [
      '110 m² habitables × 33 = 3,630 (la marquesina no cuenta)',
      '+ 4,500 = 8,130 → 3,000 + 5,130 × 0.35 = 4,795.5',
      '+ aire 1,300 + bomba 800 + 25 % del aire 325 = 7,220.5',
      'Menos de 100 A: rige el mínimo de una casa, 230.79(C)',
      'Tabla 310.12: 100 A → 4 AWG de cobre',
    ],
    demandVA: 7220.5,
    mainBreaker: 100,
    feederSize: '4',
  },
  {
    name: 'Casa de dos niveles con varios aires',
    input: {
      dwelling: 'house',
      service: '120/240',
      rooms: [
        room('Sala', 30),
        room('Cocina', 16),
        room('Oficina', 10),
        room('Baño visitas', 3),
        room('Lavado', 6),
        room('Garaje', 32),
        room('Dormitorio principal', 22, 2),
        room('Dormitorio 2', 15, 2),
        room('Dormitorio 3', 14, 2),
        room('Estar', 18, 2),
        room('Baño principal', 7, 2),
        room('Baño 2', 5, 2),
        room('Pasillo', 9, 2),
        room('Balcón', 8, 2),
      ],
      equipment: [
        ...['Dormitorio principal', 'Sala'].map((name) => ({
          name: 'Aire 18,000',
          room: name,
          kind: 'cooling' as const,
          watts: 2000,
          powerFactor: 1,
          connection: '240' as const,
        })),
        ...['Dormitorio 2', 'Dormitorio 3', 'Estar'].map((name) => ({
          name: 'Aire 12,000',
          room: name,
          kind: 'cooling' as const,
          watts: 1300,
          powerFactor: 1,
          connection: '240' as const,
        })),
      ],
      feeder: { lengthM: 15 },
    },
    steps: [
      '155 m² habitables × 33 = 5,115',
      '+ 4,500 = 9,615 → 3,000 + 6,615 × 0.35 = 5,315.25',
      '+ aires 2 × 2,000 + 3 × 1,300 = 7,900',
      '+ 25 % del mayor = 500 → 13,715.25',
    ],
    demandVA: 13715.25,
    mainBreaker: 100,
    feederSize: '4',
  },
  {
    name: 'Casa grande con cocina, secadora y calentador eléctricos',
    input: {
      dwelling: 'house',
      service: '120/240',
      rooms: [
        room('Sala', 40),
        room('Comedor', 20),
        room('Cocina', 20),
        room('Dormitorio principal', 25),
        room('Dormitorio 2', 16),
        room('Dormitorio 3', 14),
        room('Baño principal', 8),
        room('Baño 2', 5),
        room('Lavandería', 2),
      ],
      equipment: [
        {
          name: 'Estufa',
          room: 'Cocina',
          kind: 'cooking',
          watts: 12000,
          connection: '240',
        },
        {
          name: 'Secadora',
          room: 'Lavandería',
          kind: 'dryer',
          watts: 5500,
          connection: '240',
        },
        {
          name: 'Calentador',
          room: 'Lavandería',
          kind: 'water_heater',
          watts: 4500,
          connection: '240',
        },
        {
          name: 'Lavaplatos',
          room: 'Cocina',
          kind: 'fixed',
          watts: 1200,
          powerFactor: 1,
        },
        {
          name: 'Triturador',
          room: 'Cocina',
          kind: 'fixed',
          watts: 900,
          powerFactor: 1,
        },
        {
          name: 'Microondas empotrado',
          room: 'Cocina',
          kind: 'fixed',
          watts: 1500,
          powerFactor: 1,
        },
        {
          name: 'Aire central',
          room: 'Sala',
          kind: 'cooling',
          quantity: 2,
          watts: 3500,
          powerFactor: 1,
          connection: '240',
        },
      ],
      feeder: { lengthM: 15 },
    },
    steps: [
      '150 m² × 33 = 4,950 + 4,500 = 9,450 → 3,000 + 6,450 × 0.35 = 5,257.5',
      '+ 4 equipos fijos: 8,100 × 0.75 = 6,075 (220.53)',
      '+ estufa de 12 kW: 8,000 (Tabla 220.55, columna C)',
      '+ secadora 5,500 (220.54)',
      '+ aires 7,000 + 25 % del mayor 875 = 32,707.5',
      '32,707.5 / 240 = 136.3 A → 150 A; Tabla 310.12: 1 AWG',
    ],
    demandVA: 32707.5,
    mainBreaker: 150,
    feederSize: '1',
  },
  {
    name: 'Casa con bomba, piscina y cargador de vehículo',
    input: {
      dwelling: 'house',
      service: '120/240',
      rooms: [
        room('Sala', 45),
        room('Cocina', 20),
        room('Dormitorio principal', 30),
        room('Dormitorio 2', 25),
        room('Dormitorio 3', 20),
        room('Baño', 12),
        room('Lavandería', 8),
        room('Garaje', 36),
        room('Área de piscina', 60),
      ],
      equipment: [
        {
          name: 'Cargador',
          room: 'Garaje',
          kind: 'ev_charger',
          watts: 7680,
          powerFactor: 1,
          connection: '240',
        },
        {
          name: 'Bomba de agua',
          room: 'Garaje',
          kind: 'motor',
          watts: 1500,
          powerFactor: 1,
          connection: '240',
        },
        {
          name: 'Bomba de piscina',
          room: 'Área de piscina',
          kind: 'motor',
          watts: 1100,
          powerFactor: 1,
          connection: '240',
          continuous: true,
        },
        {
          name: 'Aire',
          room: 'Sala',
          kind: 'cooling',
          watts: 5000,
          powerFactor: 1,
          connection: '240',
        },
      ],
      feeder: { lengthM: 15 },
    },
    steps: [
      '160 m² × 33 = 5,280 + 4,500 = 9,780 → 3,000 + 6,780 × 0.35 = 5,373',
      '+ aire 5,000 + bombas 2,600 + 25 % del aire 1,250',
      '+ cargador 7,680 (más de 7,200, 220.57) = 21,903',
    ],
    demandVA: 21903,
    mainBreaker: 100,
    feederSize: '4',
  },
  {
    name: 'Vivienda con servicio trifásico',
    input: {
      dwelling: 'house',
      service: '120/208',
      rooms: [
        room('Sala', 60),
        room('Cocina', 30),
        room('Dormitorio principal', 40),
        room('Dormitorio 2', 30),
        room('Baño principal', 15),
        room('Baño 2', 15),
        room('Lavandería', 10),
      ],
      equipment: [
        {
          name: 'Aire central',
          room: 'Sala',
          kind: 'cooling',
          watts: 6000,
          powerFactor: 1,
          connection: 'three_phase',
        },
      ],
      feeder: { lengthM: 15 },
    },
    steps: [
      '200 m² × 33 = 6,600 + 4,500 = 11,100 → 3,000 + 8,100 × 0.35 = 5,835',
      '+ aire 6,000 + 25 % 1,500 = 13,335',
      'Rige el mínimo de una casa, 100 A; Tabla 310.16 a 60 °C: 1 AWG (110 A)',
    ],
    demandVA: 13335,
    mainBreaker: 100,
    feederSize: '1',
  },
  {
    name: 'Vivienda sin lista de equipos',
    input: {
      dwelling: 'house',
      service: '120/240',
      rooms: [
        room('Sala', 30),
        room('Cocina', 12),
        room('Dormitorio 1', 16),
        room('Dormitorio 2', 14),
        room('Baño', 6),
        room('Pasillo', 12),
      ],
      equipment: [],
      feeder: { lengthM: 15 },
    },
    steps: [
      '90 m² × 33 = 2,970 + 4,500 = 7,470 → 3,000 + 4,470 × 0.35 = 4,564.5',
    ],
    demandVA: 4564.5,
    mainBreaker: 100,
    feederSize: '4',
  },
];
