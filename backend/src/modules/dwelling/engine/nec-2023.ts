/**
 * Values of the National Electrical Code, 2023 edition, used for dwellings.
 *
 * This is the only place that holds them. Every value names its article, so an
 * engineer can check it against the book. None has been validated by one yet.
 */

export const EDITION = 'NEC 2023';

export interface Rule {
  value: number;
  unit: string;
  article: string;
  description: string;
}

/** Single values. An active rule set can replace any of them by its code. */
export const RULES = {
  LIGHTING_VA_PER_M2: {
    value: 33,
    unit: 'VA/m²',
    article: '220.41',
    description: 'Iluminación y tomas generales por área habitable',
  },
  SMALL_APPLIANCE_CIRCUITS: {
    value: 2,
    unit: 'circuitos',
    article: '210.11(C)(1)',
    description: 'Mínimo de circuitos de 20 A para la cocina',
  },
  SMALL_APPLIANCE_VA: {
    value: 1500,
    unit: 'VA',
    article: '220.52(A)',
    description: 'Carga por cada circuito de cocina',
  },
  LAUNDRY_VA: {
    value: 1500,
    unit: 'VA',
    article: '220.52(B)',
    description: 'Carga por cada circuito de lavandería',
  },
  RECEPTACLE_VA: {
    value: 180,
    unit: 'VA',
    article: '220.14(I)',
    description: 'Carga por toma cuando no se indican aparatos',
  },
  LIGHTING_TIER_1_VA: {
    value: 3000,
    unit: 'VA',
    article: 'Tabla 220.45',
    description: 'Hasta aquí la iluminación se cuenta completa',
  },
  LIGHTING_TIER_2_VA: {
    value: 120000,
    unit: 'VA',
    article: 'Tabla 220.45',
    description: 'Hasta aquí se aplica el segundo factor',
  },
  LIGHTING_TIER_2_FACTOR: {
    value: 0.35,
    unit: 'factor',
    article: 'Tabla 220.45',
    description: 'Factor del segundo tramo de iluminación',
  },
  LIGHTING_TIER_3_FACTOR: {
    value: 0.25,
    unit: 'factor',
    article: 'Tabla 220.45',
    description: 'Factor del tercer tramo de iluminación',
  },
  FIXED_APPLIANCE_COUNT: {
    value: 4,
    unit: 'equipos',
    article: '220.53',
    description: 'Equipos fijos necesarios para aplicar el factor',
  },
  FIXED_APPLIANCE_FACTOR: {
    value: 0.75,
    unit: 'factor',
    article: '220.53',
    description: 'Factor de demanda de los equipos fijos',
  },
  FIXED_APPLIANCE_MIN_W: {
    value: 500,
    unit: 'W',
    article: '220.53',
    description: 'Potencia desde la que un equipo fijo cuenta',
  },
  DRYER_MIN_VA: {
    value: 5000,
    unit: 'VA',
    article: '220.54',
    description: 'Carga mínima de una secadora eléctrica',
  },
  EV_MIN_VA: {
    value: 7200,
    unit: 'VA',
    article: '220.57',
    description: 'Carga mínima de un cargador de vehículo',
  },
  LARGEST_MOTOR_FACTOR: {
    value: 1.25,
    unit: 'factor',
    article: '220.50 y 430.24',
    description: 'Factor del motor más grande',
  },
  CONTINUOUS_FACTOR: {
    value: 1.25,
    unit: 'factor',
    article: '210.20(A)',
    description: 'Factor de las cargas continuas en su circuito',
  },
  SHARED_CIRCUIT_USE: {
    value: 0.8,
    unit: 'fracción',
    article: '210.23(B)(1)',
    description:
      'Uso máximo de un circuito compartido, y de cada aparato que comparte',
  },
  APPLIANCE_CIRCUIT_USE: {
    value: 1,
    unit: 'fracción',
    article: '210.11(C) y 210.23',
    description:
      'Uso máximo de un circuito de cocina o baño con todo encendido a la vez',
  },
  FIXED_WITH_LIGHTS_USE: {
    value: 0.5,
    unit: 'fracción',
    article: '210.23(B)(2)',
    description: 'Parte de un circuito de luces que pueden tomar equipos fijos',
  },
  LIGHTING_CIRCUIT_SHARE: {
    value: 0.5,
    unit: 'fracción',
    article: '220.41 y 210.11(B)',
    description:
      'Parte de la carga por área que llevan los circuitos de luces; las tomas llevan el resto',
  },
  BRANCH_DROP_PCT: {
    value: 3,
    unit: '%',
    article: '210.19(A) nota informativa',
    description: 'Caída de tensión recomendada en un circuito',
  },
  TOTAL_DROP_PCT: {
    value: 5,
    unit: '%',
    article: '215.2(A) nota informativa',
    description: 'Caída de tensión recomendada en total',
  },
  HOUSE_MIN_SERVICE_A: {
    value: 100,
    unit: 'A',
    article: '230.79(C)',
    description: 'Servicio mínimo de una casa',
  },
  APARTMENT_MIN_SERVICE_A: {
    value: 60,
    unit: 'A',
    article: '230.79(D)',
    description: 'Servicio mínimo de otras acometidas',
  },
} as const satisfies Record<string, Rule>;

export type RuleCode = keyof typeof RULES;
export type RuleValues = Record<RuleCode, number>;

export const DEFAULT_RULES = Object.fromEntries(
  Object.entries(RULES).map(([code, rule]) => [code, rule.value]),
) as RuleValues;

export type Material = 'Cu' | 'Al';

export interface Conductor {
  size: string;
  mm2: number;
  /** Ampacity at 60, 75 and 90 °C (Table 310.16). */
  ampacity: Record<Material, readonly [number, number, number] | null>;
  /** Resistance in Ω/km at 75 °C (Chapter 9, Table 8). */
  ohmPerKm: Record<Material, number | null>;
}

const conductor = (
  size: string,
  mm2: number,
  cu: readonly [number, number, number],
  cuOhm: number,
  al: readonly [number, number, number] | null,
  alOhm: number | null,
): Conductor => ({
  size,
  mm2,
  ampacity: { Cu: cu, Al: al },
  ohmPerKm: { Cu: cuOhm, Al: alOhm },
});

/** Table 310.16 and Chapter 9 Table 8, smallest first. */
export const CONDUCTORS: readonly Conductor[] = [
  conductor('14', 2.08, [15, 20, 25], 10.3, null, null),
  conductor('12', 3.31, [20, 25, 30], 6.5, [15, 20, 25], 10.69),
  conductor('10', 5.26, [30, 35, 40], 4.07, [25, 30, 35], 6.679),
  conductor('8', 8.37, [40, 50, 55], 2.551, [35, 40, 45], 4.204),
  conductor('6', 13.3, [55, 65, 75], 1.608, [40, 50, 55], 2.652),
  conductor('4', 21.15, [70, 85, 95], 1.01, [55, 65, 75], 1.666),
  conductor('3', 26.67, [85, 100, 115], 0.802, [65, 75, 85], 1.32),
  conductor('2', 33.62, [95, 115, 130], 0.634, [75, 90, 100], 1.045),
  conductor('1', 42.41, [110, 130, 145], 0.505, [85, 100, 115], 0.829),
  conductor('1/0', 53.49, [125, 150, 170], 0.399, [100, 120, 135], 0.66),
  conductor('2/0', 67.43, [145, 175, 195], 0.317, [115, 135, 150], 0.523),
  conductor('3/0', 85.01, [165, 200, 225], 0.2512, [130, 155, 175], 0.413),
  conductor('4/0', 107.2, [195, 230, 260], 0.1996, [150, 180, 205], 0.328),
  conductor('250', 127, [215, 255, 290], 0.1687, [170, 205, 230], 0.2778),
  conductor('300', 152, [240, 285, 320], 0.1409, [195, 230, 260], 0.2318),
  conductor('350', 177, [260, 310, 350], 0.1205, [210, 250, 280], 0.1984),
  conductor('400', 203, [280, 335, 380], 0.1053, [225, 270, 305], 0.1737),
  conductor('500', 253, [320, 380, 430], 0.0845, [260, 310, 350], 0.1391),
  conductor('600', 304, [350, 420, 475], 0.0704, [285, 340, 385], 0.1159),
  conductor('700', 355, [385, 460, 520], 0.0603, [315, 375, 425], 0.0994),
  conductor('750', 380, [400, 475, 535], 0.0563, [320, 385, 435], 0.0927),
];

/** Largest breaker of the small conductors (240.4(D)). */
export const SMALL_CONDUCTOR_LIMIT: Record<
  Material,
  Readonly<Record<string, number>>
> = {
  Cu: { '14': 15, '12': 20, '10': 30 },
  Al: { '12': 15, '10': 25 },
};

/** Standard breakers (240.6(A)), up to what a dwelling may need. */
export const BREAKERS: readonly number[] = [
  15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200,
  225, 250, 300, 350, 400, 450, 500, 600,
];

/** Ambient temperature correction at 90 °C (Table 310.15(B)(1)(1)): [up to °C, factor]. */
export const AMBIENT_FACTORS: ReadonlyArray<readonly [number, number]> = [
  [30, 1],
  [35, 0.96],
  [40, 0.91],
  [45, 0.87],
  [50, 0.82],
  [55, 0.76],
  [60, 0.71],
];

/** Conductors in the same conduit (Table 310.15(C)(1)): [up to, factor]. */
export const BUNDLING_FACTORS: ReadonlyArray<readonly [number, number]> = [
  [3, 1],
  [6, 0.8],
  [9, 0.7],
  [20, 0.5],
  [30, 0.45],
  [40, 0.4],
];

/** Dryers of the dwelling (Table 220.54): factor by quantity. */
export const DRYER_FACTORS: readonly number[] = [
  1, 1, 1, 1, 0.85, 0.75, 0.65, 0.6, 0.55, 0.5,
];

/** Cooking equipment (Table 220.55), by quantity starting at one. */
export const COOKING = {
  /** Under 3.5 kW. */
  columnA: [0.8, 0.75, 0.7, 0.66, 0.62],
  /** From 3.5 to 8.75 kW. */
  columnB: [0.8, 0.65, 0.55, 0.5, 0.45],
  /** Over 8.75 kW, in watts, for units up to 12 kW. */
  columnC: [8000, 11000, 14000, 17000, 20000],
} as const;

/** Equipment grounding conductor (Table 250.122): [up to breaker A, Cu, Al]. */
export const EQUIPMENT_GROUND: ReadonlyArray<
  readonly [number, string, string]
> = [
  [15, '14', '12'],
  [20, '12', '10'],
  [60, '10', '8'],
  [100, '8', '6'],
  [200, '6', '4'],
  [300, '4', '2'],
  [400, '3', '1'],
  [500, '2', '1/0'],
  [600, '1', '2/0'],
];

/** Copper grounding electrode conductor (Table 250.66): [up to service conductor, size]. */
export const ELECTRODE_GROUND: Record<
  Material,
  ReadonlyArray<readonly [string, string]>
> = {
  Cu: [
    ['2', '8'],
    ['1/0', '6'],
    ['3/0', '4'],
    ['350', '2'],
    ['600', '1/0'],
    ['750', '2/0'],
  ],
  Al: [
    ['1/0', '8'],
    ['3/0', '6'],
    ['250', '4'],
    ['500', '2'],
    ['750', '1/0'],
  ],
};
