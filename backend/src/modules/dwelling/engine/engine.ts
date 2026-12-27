import { buildCircuits, lightingByRoom } from './circuits';
import { calculateDemand, portableVA } from './demand';
import { expandUnits } from './equipment';
import {
  CONDUCTORS,
  DEFAULT_RULES,
  EDITION,
  ELECTRODE_GROUND,
  RuleValues,
} from './nec-2023';
import { isHabitable, resolveRooms } from './rooms';
import type {
  Connection,
  DwellingInput,
  DwellingResult,
  Issue,
  RoomLoad,
  Service,
} from './types';
import { balanceOf, imbalancePct, validateCircuits } from './validate';
import {
  chooseWire,
  DEFAULT_CONDITIONS,
  groundFor,
  nextBreaker,
  round,
  voltageOf,
} from './wiring';

/** Changes whenever the same input may give another result. */
export const ENGINE_VERSION = '2';

const DEFAULT_FEEDER_M = 20;
const LARGEST_SERVICE_TABLE_A = 400;

/** The feeder as one circuit of the whole service. */
const FEEDER: Record<Service, { connection: Connection; poles: 1 | 2 | 3 }> = {
  '120': { connection: '120', poles: 1 },
  '120/240': { connection: '240', poles: 2 },
  '120/208': { connection: 'three_phase', poles: 3 },
};

export class InvalidDwellingError extends Error {}

function check(input: DwellingInput): void {
  const names = new Set<string>();
  for (const { name } of input.rooms) {
    if (names.has(name)) {
      throw new InvalidDwellingError(`El espacio "${name}" está repetido`);
    }
    names.add(name);
  }
  const lost = input.equipment.find((item) => !names.has(item.room));
  if (lost) {
    throw new InvalidDwellingError(
      `El equipo "${lost.name}" está en un espacio que no existe: "${lost.room}"`,
    );
  }
}

/** Everything about the installation of one dwelling, from its rooms and equipment. */
export function calculateDwelling(
  input: DwellingInput,
  overrides: Partial<RuleValues> = {},
): DwellingResult {
  check(input);
  const rules: RuleValues = { ...DEFAULT_RULES, ...overrides };
  const conditions = { ...DEFAULT_CONDITIONS, ...input.conditions };
  const { service } = input;
  const rooms = resolveRooms(input);
  const units = expandUnits(input.equipment, rooms);
  const issues: Issue[] = [];

  const { circuits, impossible } = buildCircuits(rooms, units, {
    service,
    rules,
    conditions,
  });
  const lines = calculateDemand(rooms, units, circuits, rules);
  const demandVA = lines.reduce((t, l) => t + l.demandVA, 0);

  // The most loaded phase decides, not the average
  const balance = balanceOf(circuits, service);
  const connected = balance.reduce((t, b) => t + b.va, 0);
  const share = connected
    ? Math.max(...balance.map((b) => b.va)) / connected
    : 1 / balance.length;
  const amps = (demandVA * share) / 120;

  const minimum =
    service === '120'
      ? 0
      : input.dwelling === 'house'
        ? rules.HOUSE_MIN_SERVICE_A
        : rules.APARTMENT_MIN_SERVICE_A;
  const largestBranch = Math.max(0, ...circuits.map((c) => c.breaker));
  const mainBreaker = nextBreaker(Math.max(amps, minimum, largestBranch));
  const main = mainBreaker ?? Math.ceil(amps);
  if (mainBreaker === null) {
    issues.push({
      severity: 'error',
      code: 'SERVICE_TOO_BIG',
      message: `La demanda pide ${round(amps)} A, más de lo que cubre este programa para una vivienda.`,
    });
  }

  const { connection, poles } = FEEDER[service];
  const lengthM = input.feeder?.lengthM ?? DEFAULT_FEEDER_M;
  const voltage = voltageOf(connection, service);
  // Table 310.12: a dwelling service may use 83 % of its rating, at 75 °C
  const byServiceTable =
    service === '120/240' && main >= 100 && main <= LARGEST_SERVICE_TABLE_A;
  const wire = chooseWire({
    required: byServiceTable ? main * 0.83 : main,
    terminals: byServiceTable ? 75 : undefined,
    breaker: main,
    amps,
    connection,
    voltage,
    lengthM,
    maxDropPct: rules.TOTAL_DROP_PCT - rules.BRANCH_DROP_PCT,
    material: input.feeder?.material ?? 'Cu',
    conditions,
  });
  if (!wire.enough) {
    issues.push({
      severity: 'error',
      code: 'FEEDER_CONDUCTOR',
      message: `Ningún cable de la tabla soporta el breaker principal de ${main} A. Hacen falta conductores en paralelo.`,
      article: '310.10(G)',
    });
  }
  const totalDropPct = round(
    wire.dropPct + Math.max(0, ...circuits.map((c) => c.dropPct)),
  );
  if (totalDropPct > rules.TOTAL_DROP_PCT + 0.01) {
    issues.push({
      severity: 'warning',
      code: 'TOTAL_DROP',
      message: `La caída de tensión total llega a ${totalDropPct} % y se recomienda hasta ${rules.TOTAL_DROP_PCT} %.`,
      article: '215.2(A)',
    });
  }

  for (const id of impossible) {
    issues.push({
      severity: 'error',
      code: 'CIRCUIT_TOO_BIG',
      message: `${id}: ningún breaker o cable de la tabla sirve para esta carga.`,
      circuit: id,
    });
  }
  issues.push(...validateCircuits(circuits, rooms, service, rules));
  issues.push(...adviseOn(input, rooms, units));

  const electrodeRow = ELECTRODE_GROUND[wire.conductor.material].find(
    ([size]) =>
      CONDUCTORS.find((c) => c.size === size)!.mm2 >= wire.conductor.mm2,
  );
  const lighting = lightingByRoom(rooms, units, rules);
  const equipmentIn = (name: string) =>
    units
      .filter((u) => u.room.name === name && u.kind !== 'lighting')
      .reduce((t, u) => t + u.va, 0);

  const ground = groundFor(main, wire);
  return {
    basis: { edition: EDITION, engine: ENGINE_VERSION, rules },
    rooms: rooms.map((room): RoomLoad => {
      const lightingVA = lighting.get(room.name)!;
      const equipmentVA = equipmentIn(room.name);
      return {
        room: room.name,
        kind: room.kind,
        level: room.level,
        areaM2: room.areaM2,
        habitable: isHabitable(room.kind),
        lightingVA: round(lightingVA),
        equipmentVA: round(equipmentVA),
        totalVA: round(lightingVA + equipmentVA),
      };
    }),
    demand: {
      lines,
      connectedVA: round(lines.reduce((t, l) => t + l.connectedVA, 0)),
      demandVA: round(demandVA),
      amps: round(amps),
    },
    circuits,
    balance,
    imbalancePct: imbalancePct(balance),
    feeder: {
      mainBreaker: main,
      poles,
      conductor: wire.conductor,
      neutral: wire.conductor.size,
      ground,
      lengthM,
      dropPct: wire.dropPct,
      totalDropPct,
    },
    grounding: {
      electrodeConductor: electrodeRow?.[1] ?? '2/0',
      equipmentConductor: ground,
      // One rod is enough only if it measures 25 Ω or less (250.53(A)(2))
      rods: 2,
    },
    energyKWhMonth: energyOf(input),
    issues: issues.sort((a, b) => RANK[a.severity] - RANK[b.severity]),
  };
}

const RANK: Record<Issue['severity'], number> = {
  error: 0,
  warning: 1,
  info: 2,
};

function energyOf(input: DwellingInput): number | null {
  const known = input.equipment.filter((e) => e.hoursPerDay !== undefined);
  if (!known.length) return null;
  return round(
    known.reduce(
      (total, e) =>
        total +
        ((e.averageWatts ?? e.watts) *
          (e.quantity ?? 1) *
          e.hoursPerDay! *
          30) /
          1000,
      0,
    ),
  );
}

/** Things the user should know, that are not mistakes of the circuits. */
function adviseOn(
  input: DwellingInput,
  rooms: ReturnType<typeof resolveRooms>,
  units: ReturnType<typeof expandUnits>,
): Issue[] {
  const issues: Issue[] = [];
  const missing = (
    [
      ['cocina', 'cocina'],
      ['bano', 'baño'],
    ] as const
  ).filter(([kind]) => !rooms.some((r) => r.kind === kind));
  for (const [, name] of missing) {
    issues.push({
      severity: 'warning',
      code: 'ROOM_MISSING',
      message: `Ningún espacio está marcado como ${name}. Revisa los tipos: de ellos dependen los circuitos obligatorios.`,
      article: '210.11(C)',
    });
  }
  if (input.service === '120' && input.dwelling === 'house') {
    issues.push({
      severity: 'warning',
      code: 'SERVICE_120',
      message:
        'Una casa debe tener un servicio de 3 hilos de al menos 100 A. Con 120 V no se pueden conectar equipos de 240 V.',
      article: '230.79(C)',
    });
  }
  if (
    input.service === '120/208' &&
    units.some((u) => u.connection === '240')
  ) {
    issues.push({
      severity: 'info',
      code: 'EQUIPMENT_AT_208',
      message:
        'Los equipos de 240 V trabajarán a 208 V. Confirma en su placa que lo admiten.',
    });
  }
  const portable = portableVA(units);
  if (portable > 0) {
    issues.push({
      severity: 'info',
      code: 'PORTABLE_INCLUDED',
      message: `Los aparatos de enchufar (${Math.round(portable).toLocaleString('en-US')} VA) no se suman a la demanda: la iluminación por área y los circuitos de cocina y lavandería ya los cubren.`,
      article: '220.41 y 220.52',
    });
  }
  if (!input.equipment.length) {
    issues.push({
      severity: 'warning',
      code: 'NO_EQUIPMENT',
      message:
        'No hay equipos en la lista. El resultado solo cubre los mínimos de una vivienda.',
    });
  }
  issues.push({
    severity: 'info',
    code: 'NEEDS_ENGINEER',
    message:
      'Resultado preliminar. Un ingeniero electricista debe revisarlo antes de construir.',
  });
  return issues;
}
