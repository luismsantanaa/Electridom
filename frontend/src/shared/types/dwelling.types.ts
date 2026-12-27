/** The same model the backend engine uses (`modules/dwelling/engine/types.ts`). */
export type Service = '120' | '120/240' | '120/208';
export type Connection = '120' | '240' | 'three_phase';
export type Material = 'Cu' | 'Al';

export type RoomKind =
  | 'sala'
  | 'comedor'
  | 'cocina'
  | 'dormitorio'
  | 'bano'
  | 'lavanderia'
  | 'pasillo'
  | 'escalera'
  | 'oficina'
  | 'closet'
  | 'deposito'
  | 'garaje'
  | 'terraza'
  | 'exterior'
  | 'otro';

export type EquipmentKind =
  | 'lighting'
  | 'receptacle'
  | 'kitchen'
  | 'laundry'
  | 'fixed'
  | 'water_heater'
  | 'cooking'
  | 'dryer'
  | 'cooling'
  | 'heating'
  | 'motor'
  | 'ev_charger';

export interface Room {
  name: string;
  areaM2: number;
  kind?: RoomKind;
  level?: number;
  distanceM?: number;
}

export interface Equipment {
  name: string;
  room: string;
  kind: EquipmentKind;
  quantity?: number;
  watts: number;
  powerFactor?: number;
  connection?: Connection;
  continuous?: boolean;
  circuit?: string;
  averageWatts?: number;
  hoursPerDay?: number;
}

export interface DwellingInput {
  dwelling: 'house' | 'apartment';
  service: Service;
  rooms: Room[];
  equipment: Equipment[];
  feeder?: { lengthM?: number; material?: Material };
  conditions?: { ambientC?: number; conductorsPerConduit?: number };
}

export interface ConductorChoice {
  size: string;
  mm2: number;
  material: Material;
  ampacity: number;
}

export type CircuitKind =
  | 'lighting'
  | 'receptacles'
  | 'kitchen'
  | 'laundry'
  | 'bathroom'
  | 'garage'
  | 'small_fixed'
  | 'dedicated';

export interface Circuit {
  id: string;
  name: string;
  kind: CircuitKind;
  rooms: string[];
  loads: { name: string; room: string; va: number }[];
  phases: ('A' | 'B' | 'C')[];
  poles: 1 | 2 | 3;
  voltage: number;
  va: number;
  amps: number;
  designAmps: number;
  breaker: number;
  conductor: ConductorChoice;
  ground: string;
  lengthM: number;
  dropPct: number;
  /** Article that asks for it, or null. */
  gfci: string | null;
  afci: string | null;
}

export interface Issue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  article?: string;
  circuit?: string;
}

export interface DwellingResult {
  basis: { edition: string; engine: string; rules: Record<string, number> };
  rooms: {
    room: string;
    kind: RoomKind;
    level: number;
    areaM2: number;
    habitable: boolean;
    lightingVA: number;
    equipmentVA: number;
    totalVA: number;
  }[];
  demand: {
    lines: {
      concept: string;
      connectedVA: number;
      factor: number;
      demandVA: number;
      article: string;
    }[];
    connectedVA: number;
    demandVA: number;
    amps: number;
  };
  circuits: Circuit[];
  balance: { phase: string; va: number }[];
  imbalancePct: number;
  feeder: {
    mainBreaker: number;
    poles: number;
    conductor: ConductorChoice;
    neutral: string;
    ground: string;
    lengthM: number;
    dropPct: number;
    totalDropPct: number;
  };
  grounding: { electrodeConductor: string; equipmentConductor: string; rods: number };
  energyKWhMonth: number | null;
  issues: Issue[];
}

export interface MaterialLine {
  /** Same code, same product: prices are kept by it. */
  code: string;
  group: string;
  name: string;
  quantity: number;
  unit: 'unidad' | 'pie' | 'tubo';
  note?: string;
  /** Price of the user, in Dominican pesos per unit. */
  own: number | null;
  /** Published by stores; null when none did. */
  reference: { low: number; high: number } | null;
}

export interface Materials {
  lines: MaterialLine[];
  assumptions: string[];
  pricesReadOn: string;
  priceSources: string[];
}

export interface Calculation {
  result: DwellingResult;
  /** SVG of the one-line diagram. */
  diagram: string;
  materials: Materials;
}

export interface CatalogItem {
  /** Only the ones the user added. */
  id?: string;
  name: string;
  kind: EquipmentKind;
  watts: number;
  connection: Connection;
  averageWatts?: number;
  hoursPerDay?: number;
}

export interface NormRule {
  code: string;
  value: number;
  defaultValue: number;
  unit: string;
  article: string;
  description: string;
}
