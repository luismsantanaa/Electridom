import {
  AMBIENT_FACTORS,
  BREAKERS,
  BUNDLING_FACTORS,
  CONDUCTORS,
  Conductor,
  EQUIPMENT_GROUND,
  Material,
  SMALL_CONDUCTOR_LIMIT,
} from './nec-2023';
import type { Connection, ConductorChoice, Service } from './types';

export const round = (value: number) => Math.round(value * 100) / 100;

export interface Conditions {
  ambientC: number;
  conductorsPerConduit: number;
}

export const DEFAULT_CONDITIONS: Conditions = {
  ambientC: 35,
  conductorsPerConduit: 3,
};

const factorFor = (
  table: ReadonlyArray<readonly [number, number]>,
  value: number,
) => (table.find(([limit]) => value <= limit) ?? table[table.length - 1])[1];

/** Terminals of up to 100 A are taken at 60 °C, larger ones at 75 °C (110.14(C)). */
export const terminalsOf = (breaker: number) => (breaker <= 100 ? 60 : 75);

export function ampacityOf(
  conductor: Conductor,
  material: Material,
  terminals: 60 | 75,
  conditions: Conditions,
): number {
  const table = conductor.ampacity[material];
  if (!table) return 0;
  const corrected =
    table[2] *
    factorFor(AMBIENT_FACTORS, conditions.ambientC) *
    factorFor(BUNDLING_FACTORS, conditions.conductorsPerConduit);
  return Math.min(terminals === 60 ? table[0] : table[1], corrected);
}

export function nextBreaker(amps: number): number | null {
  // A hundredth of an ampere is rounding, not load
  return BREAKERS.find((size) => size >= amps - 0.01) ?? null;
}

/** Volts lost per ampere and ohm: both ways in one phase, √3 in three. */
const pathFactor = (connection: Connection) =>
  connection === 'three_phase' ? Math.sqrt(3) : 2;

export function dropPct(
  conductor: Conductor,
  material: Material,
  connection: Connection,
  voltage: number,
  amps: number,
  lengthM: number,
): number {
  const ohm = conductor.ohmPerKm[material] ?? Infinity;
  return (
    ((pathFactor(connection) * amps * ohm * lengthM) / 1000 / voltage) * 100
  );
}

export function voltageOf(connection: Connection, service: Service): number {
  if (connection === '120') return 120;
  return service === '120/208' ? 208 : 240;
}

export function ampsOf(
  va: number,
  connection: Connection,
  service: Service,
): number {
  const voltage = voltageOf(connection, service);
  return va / (connection === 'three_phase' ? voltage * Math.sqrt(3) : voltage);
}

export interface WireRequest {
  /** What the conductor must carry; the breaker unless the code allows less. */
  required: number;
  breaker: number;
  amps: number;
  connection: Connection;
  voltage: number;
  lengthM: number;
  maxDropPct: number;
  material: Material;
  conditions: Conditions;
  /** Column of Table 310.16; by the size of the breaker when missing. */
  terminals?: 60 | 75;
}

export interface WireChoice {
  conductor: ConductorChoice;
  dropPct: number;
  /** Smallest that carries the current; the chosen one may be larger for the drop. */
  minimumMm2: number;
  enough: boolean;
}

/** The smallest conductor its breaker protects and that keeps the voltage drop. */
export function chooseWire(request: WireRequest): WireChoice {
  const { material, breaker, required, conditions } = request;
  const terminals = request.terminals ?? terminalsOf(breaker);
  const available = CONDUCTORS.filter((c) => c.ampacity[material]);
  const carries = available.filter(
    (c) =>
      ampacityOf(c, material, terminals, conditions) >= required - 0.01 &&
      (SMALL_CONDUCTOR_LIMIT[material][c.size] ?? Infinity) >= breaker,
  );
  const drop = (c: Conductor) =>
    dropPct(
      c,
      material,
      request.connection,
      request.voltage,
      request.amps,
      request.lengthM,
    );
  const largest = available[available.length - 1];
  const chosen =
    carries.find((c) => drop(c) <= request.maxDropPct) ??
    carries[carries.length - 1] ??
    largest;

  return {
    conductor: {
      size: chosen.size,
      mm2: chosen.mm2,
      material,
      ampacity: round(
        Math.min(
          ampacityOf(chosen, material, terminals, conditions),
          SMALL_CONDUCTOR_LIMIT[material][chosen.size] ?? Infinity,
        ),
      ),
    },
    dropPct: round(drop(chosen)),
    minimumMm2: (carries[0] ?? largest).mm2,
    enough: carries.length > 0,
  };
}

/** Grows with the phase conductors when they grow for the voltage drop (250.122(B)). */
export function groundFor(breaker: number, wire: WireChoice): string {
  const { material, mm2 } = wire.conductor;
  const row =
    EQUIPMENT_GROUND.find(([limit]) => breaker <= limit) ??
    EQUIPMENT_GROUND[EQUIPMENT_GROUND.length - 1];
  const base = CONDUCTORS.find(
    (c) => c.size === (material === 'Cu' ? row[1] : row[2]),
  )!;
  const needed = base.mm2 * (mm2 / wire.minimumMm2);
  const grown = CONDUCTORS.find(
    (c) => c.ampacity[material] && c.mm2 >= needed - 0.01,
  )!;
  return grown.mm2 > mm2 ? wire.conductor.size : grown.size;
}
