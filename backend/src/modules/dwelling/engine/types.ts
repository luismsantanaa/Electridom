import type { Material } from './nec-2023';

export const SERVICES = ['120', '120/240', '120/208'] as const;
/** 120 V two wires, 120/240 V three wires, or 120/208 V three phases. */
export type Service = (typeof SERVICES)[number];

export const ROOM_KINDS = [
  'sala',
  'comedor',
  'cocina',
  'dormitorio',
  'bano',
  'lavanderia',
  'pasillo',
  'escalera',
  'oficina',
  'closet',
  'deposito',
  'garaje',
  'terraza',
  'exterior',
  'otro',
] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const EQUIPMENT_KINDS = [
  'lighting',
  'receptacle',
  'kitchen',
  'laundry',
  'fixed',
  'water_heater',
  'cooking',
  'dryer',
  'cooling',
  'heating',
  'motor',
  'ev_charger',
] as const;
export type EquipmentKind = (typeof EQUIPMENT_KINDS)[number];

/** Across one phase and neutral, two phases, or the three phases. */
export const CONNECTIONS = ['120', '240', 'three_phase'] as const;
export type Connection = (typeof CONNECTIONS)[number];

export interface RoomInput {
  name: string;
  areaM2: number;
  /** Inferred from the name when missing. */
  kind?: RoomKind;
  level?: number;
  /** Wiring distance from the panel, in meters. */
  distanceM?: number;
}

export interface EquipmentInput {
  name: string;
  room: string;
  kind: EquipmentKind;
  quantity?: number;
  /** Nameplate power of each unit. */
  watts: number;
  powerFactor?: number;
  connection?: Connection;
  /** Runs for three hours or more. */
  continuous?: boolean;
  /** Items with the same label share a circuit, whatever the program would choose. */
  circuit?: string;
  /** Real use, only for the energy estimate. */
  averageWatts?: number;
  hoursPerDay?: number;
}

export interface DwellingInput {
  dwelling: 'house' | 'apartment';
  service: Service;
  rooms: RoomInput[];
  equipment: EquipmentInput[];
  feeder?: { lengthM?: number; material?: Material };
  conditions?: { ambientC?: number; conductorsPerConduit?: number };
}

export interface Room extends RoomInput {
  kind: RoomKind;
  level: number;
  distanceM: number;
}

export type Phase = 'A' | 'B' | 'C';

export interface ConductorChoice {
  size: string;
  mm2: number;
  material: Material;
  /** After temperature and grouping. */
  ampacity: number;
}

export const CIRCUIT_KINDS = [
  'lighting',
  'receptacles',
  'kitchen',
  'laundry',
  'bathroom',
  'garage',
  'small_fixed',
  'dedicated',
] as const;
export type CircuitKind = (typeof CIRCUIT_KINDS)[number];

export interface CircuitLoad {
  name: string;
  room: string;
  va: number;
}

export interface Circuit {
  id: string;
  name: string;
  kind: CircuitKind;
  rooms: string[];
  loads: CircuitLoad[];
  phases: Phase[];
  poles: 1 | 2 | 3;
  voltage: number;
  va: number;
  amps: number;
  /** With the 125 % of continuous loads and motors. */
  designAmps: number;
  breaker: number;
  conductor: ConductorChoice;
  ground: string;
  lengthM: number;
  dropPct: number;
  gfci: string | null;
  afci: string | null;
}

export interface DemandLine {
  concept: string;
  connectedVA: number;
  factor: number;
  demandVA: number;
  article: string;
}

export interface Issue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  article?: string;
  circuit?: string;
}

export interface RoomLoad {
  room: string;
  kind: RoomKind;
  level: number;
  areaM2: number;
  habitable: boolean;
  lightingVA: number;
  equipmentVA: number;
  totalVA: number;
}

export interface DwellingResult {
  basis: { edition: string; engine: string; rules: Record<string, number> };
  rooms: RoomLoad[];
  demand: {
    lines: DemandLine[];
    connectedVA: number;
    demandVA: number;
    amps: number;
  };
  circuits: Circuit[];
  balance: { phase: Phase; va: number }[];
  imbalancePct: number;
  feeder: {
    mainBreaker: number;
    poles: 1 | 2 | 3;
    conductor: ConductorChoice;
    neutral: string;
    ground: string;
    lengthM: number;
    dropPct: number;
    totalDropPct: number;
  };
  grounding: {
    electrodeConductor: string;
    equipmentConductor: string;
    rods: number;
  };
  energyKWhMonth: number | null;
  issues: Issue[];
}
