import { COOKING, Material, RuleValues } from './nec-2023';
import { Unit } from './equipment';
import { isHabitable } from './rooms';
import type {
  Circuit,
  CircuitKind,
  Connection,
  Phase,
  Room,
  Service,
} from './types';
import {
  ampsOf,
  chooseWire,
  Conditions,
  groundFor,
  nextBreaker,
  round,
  voltageOf,
} from './wiring';

interface Piece {
  name: string;
  room: Room;
  va: number;
  factor: number;
}

/** A circuit before it has a breaker and a conductor. */
interface Draft {
  name: string;
  kind: CircuitKind;
  pieces: Piece[];
  connection: Connection;
  minBreaker: number;
  /** Fastened equipment: decides which outlets need GFCI. */
  fixed: boolean;
}

export interface CircuitContext {
  service: Service;
  rules: RuleValues;
  conditions: Conditions;
}

const SMALL_FIXED_BREAKER = 15;
const LIGHTING_BREAKER = 15;
const RECEPTACLE_BREAKER = 20;

const sum = (pieces: Piece[]) => pieces.reduce((t, p) => t + p.va, 0);

const listedLights = (room: Room, units: Unit[]) =>
  units
    .filter((u) => u.kind === 'lighting' && u.room === room)
    .reduce((total, u) => total + u.va, 0);

/** Lighting of each room: by area, or the listed fixtures when they add up to more. */
export function lightingByRoom(
  rooms: Room[],
  units: Unit[],
  rules: RuleValues,
): Map<string, number> {
  return new Map(
    rooms.map((room) => {
      const listed = listedLights(room, units);
      const minimum = isHabitable(room.kind)
        ? room.areaM2 * rules.LIGHTING_VA_PER_M2
        : 0;
      return [room.name, Math.max(listed, minimum)];
    }),
  );
}

/** How full a circuit may be when several things share it. */
export const sharedUse = (kind: CircuitKind, rules: RuleValues) =>
  kind === 'kitchen' || kind === 'bathroom'
    ? rules.APPLIANCE_CIRCUIT_USE
    : rules.SHARED_CIRCUIT_USE;

/** Fills one circuit after another, in order, so each one covers nearby rooms. */
function fillInOrder(pieces: Piece[], capacity: number): Piece[][] {
  const bins: Piece[][] = [];
  for (const piece of pieces) {
    const last = bins[bins.length - 1];
    if (last && sum(last) + piece.va <= capacity + 0.01) last.push(piece);
    else bins.push([piece]);
  }
  return bins;
}

/**
 * Spreads the load over the fewest circuits that hold it, and at least `minimum`.
 * What is over `largest` stays alone.
 */
function spread(
  pieces: Piece[],
  capacity: number,
  minimum: number,
  largest = capacity,
): Piece[][] {
  const fits = (bin: Piece[]) =>
    bin.length <= 1 ||
    (sum(bin) <= capacity + 0.01 && bin.every((p) => p.va <= largest + 0.01));
  const sorted = [...pieces].sort((a, b) => b.va - a.va);
  for (let count = Math.max(minimum, 1); ; count++) {
    const bins: Piece[][] = Array.from({ length: count }, () => []);
    for (const piece of sorted) {
      bins.reduce((a, b) => (sum(b) < sum(a) ? b : a)).push(piece);
    }
    // A single appliance over the capacity cannot be split
    if (bins.every(fits)) return bins;
  }
}

/** Nearby rooms together, unless mixing them saves a circuit. */
function fewest(pieces: Piece[], capacity: number): Piece[][] {
  const nearby = fillInOrder(pieces, capacity);
  if (nearby.length <= Math.ceil(sum(pieces) / capacity - 0.001)) return nearby;
  const mixed = spread(pieces, capacity, 1);
  if (mixed.length >= nearby.length) return nearby;
  const place = (bin: Piece[]) =>
    Math.min(...bin.map((p) => pieces.indexOf(p)));
  return mixed
    .map((bin) =>
      [...bin].sort((a, b) => pieces.indexOf(a) - pieces.indexOf(b)),
    )
    .sort((a, b) => place(a) - place(b));
}

/** A big room takes more than one lighting circuit. */
function slice(piece: Piece, capacity: number): Piece[] {
  const parts = Math.max(1, Math.ceil(piece.va / capacity - 0.001));
  return Array.from({ length: parts }, () => ({
    ...piece,
    va: piece.va / parts,
  }));
}

const levelsOf = (rooms: Room[]) =>
  [...new Set(rooms.map((r) => r.level))].sort((a, b) => a - b);

/** "Tomas 2, piso 1": the number goes first so it is not taken for the floor. */
const circuitName = (
  name: string,
  index: number,
  total: number,
  level?: number,
) =>
  `${name}${total > 1 ? ` ${index + 1}` : ''}${level === undefined ? '' : `, piso ${level}`}`;

function draftCircuits(
  rooms: Room[],
  units: Unit[],
  { rules }: CircuitContext,
): Draft[] {
  const drafts: Draft[] = [];
  const capacity = (breaker: number, kind: CircuitKind = 'receptacles') =>
    breaker * 120 * sharedUse(kind, rules);
  const levels = levelsOf(rooms);
  /** The floor only matters when there is more than one. */
  const floor = (level: number) => (levels.length > 1 ? level : undefined);
  const pieceOf = (unit: Unit): Piece => ({
    name: unit.name,
    room: unit.room,
    va: unit.va,
    factor: unit.continuous ? rules.CONTINUOUS_FACTOR : 1,
  });
  const allowance = (room: Room, outlets: number, name = 'Tomas'): Piece => ({
    name,
    room,
    va: outlets * rules.RECEPTACLE_VA,
    factor: 1,
  });
  const add = (
    name: string,
    kind: CircuitKind,
    bins: Piece[][],
    minBreaker: number,
    { fixed = false, level }: { fixed?: boolean; level?: number } = {},
  ) =>
    bins.forEach((pieces, index) =>
      drafts.push({
        name: circuitName(name, index, bins.length, level),
        kind,
        pieces,
        connection: '120',
        minBreaker,
        fixed,
      }),
    );

  // Circuits the user put together
  const manual = new Map<string, Unit[]>();
  for (const unit of units) {
    if (unit.circuit && unit.kind !== 'lighting') {
      manual.set(unit.circuit, [...(manual.get(unit.circuit) ?? []), unit]);
    }
  }
  const automatic = units.filter((u) => !u.circuit && u.kind !== 'lighting');

  const isKitchen = (room: Room) => ['cocina', 'comedor'].includes(room.kind);
  const ofKind = (kind: Unit['kind']) =>
    automatic.filter((u) => u.kind === kind && u.connection === '120');
  const isSmall = (u: Unit) =>
    u.kind === 'fixed' &&
    u.connection === '120' &&
    u.watts < rules.FIXED_APPLIANCE_MIN_W;
  /** Rooms whose outlets are on the general circuits. */
  const hasGeneralOutlets = (room: Room) =>
    !isKitchen(room) && !['bano', 'lavanderia', 'garaje'].includes(room.kind);

  // The load by area covers the lights and the general outlets of the floor
  const shareOf = (level: number) =>
    rooms.some((r) => r.level === level && hasGeneralOutlets(r))
      ? rules.LIGHTING_CIRCUIT_SHARE
      : 1;
  const areaLoad = (room: Room) =>
    isHabitable(room.kind) ? room.areaM2 * rules.LIGHTING_VA_PER_M2 : 0;

  // Small fastened equipment goes with the lights, if it takes little of them
  const withLights = new Set<Unit>();
  for (const level of levels) {
    const small = automatic.filter(
      (u) =>
        isSmall(u) &&
        u.room.level === level &&
        !NO_AFCI_ROOMS.includes(u.room.kind),
    );
    const design = small
      .map(pieceOf)
      .reduce((total, p) => total + p.va * p.factor, 0);
    if (design <= LIGHTING_BREAKER * 120 * rules.FIXED_WITH_LIGHTS_USE) {
      small.forEach((u) => withLights.add(u));
    }
  }

  for (const level of levels) {
    const share = shareOf(level);
    const pieces = rooms
      .filter((room) => room.level === level)
      .flatMap((room) => {
        const va = Math.max(listedLights(room, units), areaLoad(room) * share);
        return [
          ...slice(
            va > 0
              ? { name: 'Iluminación', room, va, factor: 1 }
              : allowance(room, 1, 'Iluminación'),
            capacity(LIGHTING_BREAKER),
          ),
          ...[...withLights].filter((u) => u.room === room).map(pieceOf),
        ];
      });
    add(
      'Iluminación',
      'lighting',
      fewest(pieces, capacity(LIGHTING_BREAKER)),
      LIGHTING_BREAKER,
      { level: floor(level) },
    );
  }

  const portable = ofKind('receptacle');
  const outletsIn = (test: (room: Room) => boolean) =>
    portable.filter((u) => test(u.room)).map(pieceOf);

  for (const level of levels) {
    const served = rooms.filter(
      (room) => room.level === level && hasGeneralOutlets(room),
    );
    const pieces = served.flatMap((room) => {
      const listed = outletsIn((r) => r === room);
      const outlets =
        ['pasillo', 'escalera', 'closet'].includes(room.kind) ||
        !isHabitable(room.kind)
          ? 1
          : 2;
      return listed.length ? listed : [allowance(room, outlets)];
    });
    const bins = fewest(pieces, capacity(RECEPTACLE_BREAKER));
    if (served.length) {
      // Enough circuits for their part of the load by area, whatever was listed
      const load = rooms
        .filter((r) => r.level === level)
        .reduce((total, r) => total + areaLoad(r), 0);
      const part = load * (1 - shareOf(level));
      const needed = Math.ceil(part / (RECEPTACLE_BREAKER * 120) - 0.001);
      const largest = served.reduce((a, b) => (b.areaM2 > a.areaM2 ? b : a));
      while (bins.length < needed) bins.push([allowance(largest, 2)]);
    }
    add('Tomas', 'receptacles', bins, RECEPTACLE_BREAKER, {
      level: floor(level),
    });
  }

  const kitchen = [...ofKind('kitchen').map(pieceOf), ...outletsIn(isKitchen)];
  const kitchenRooms = rooms.filter(isKitchen);
  if (kitchen.length || kitchenRooms.length) {
    const bins = spread(
      kitchen,
      capacity(RECEPTACLE_BREAKER, 'kitchen'),
      rules.SMALL_APPLIANCE_CIRCUITS,
      capacity(RECEPTACLE_BREAKER),
    ).map((bin) =>
      bin.length
        ? bin
        : [
            {
              name: 'Tomas de cocina',
              room: kitchenRooms[0] ?? kitchen[0].room,
              va: rules.SMALL_APPLIANCE_VA,
              factor: 1,
            },
          ],
    );
    add('Cocina', 'kitchen', bins, RECEPTACLE_BREAKER);
  }

  const inRoom = (kind: Room['kind']) => rooms.filter((r) => r.kind === kind);
  const laundry = [
    ...ofKind('laundry').map(pieceOf),
    ...outletsIn((r) => r.kind === 'lavanderia'),
  ];
  const laundryRoom = inRoom('lavanderia')[0] ?? laundry[0]?.room;
  if (laundryRoom) {
    add(
      'Lavandería',
      'laundry',
      laundry.length
        ? spread(laundry, capacity(RECEPTACLE_BREAKER), 1)
        : [
            [
              {
                name: 'Tomas de lavandería',
                room: laundryRoom,
                va: rules.LAUNDRY_VA,
                factor: 1,
              },
            ],
          ],
      RECEPTACLE_BREAKER,
    );
  }

  const outletsPerRoom = (kind: Room['kind']) =>
    inRoom(kind).flatMap((room) => {
      const listed = outletsIn((r) => r === room);
      return listed.length ? listed : [allowance(room, 1)];
    });
  for (const [name, circuitKind, kind] of [
    ['Baños', 'bathroom', 'bano'],
    ['Garaje', 'garage', 'garaje'],
  ] as const) {
    const pieces = outletsPerRoom(kind);
    if (pieces.length) {
      add(
        name,
        circuitKind,
        spread(
          pieces,
          capacity(RECEPTACLE_BREAKER, circuitKind),
          1,
          capacity(RECEPTACLE_BREAKER),
        ),
        RECEPTACLE_BREAKER,
      );
    }
  }

  for (const level of levels) {
    const pieces = automatic
      .filter((u) => isSmall(u) && !withLights.has(u) && u.room.level === level)
      .map(pieceOf);
    if (pieces.length) {
      add(
        'Equipos fijos pequeños',
        'small_fixed',
        fillInOrder(pieces, capacity(SMALL_FIXED_BREAKER)),
        SMALL_FIXED_BREAKER,
        { fixed: true, level: floor(level) },
      );
    }
  }

  const shared = (u: Unit) =>
    isSmall(u) ||
    (u.connection === '120' &&
      ['receptacle', 'kitchen', 'laundry'].includes(u.kind));
  for (const unit of automatic.filter((u) => !shared(u))) {
    drafts.push(dedicated(unit, rules));
  }

  for (const [label, group] of manual) {
    const single = group.length === 1;
    drafts.push(
      single
        ? { ...dedicated(group[0], rules), name: label }
        : {
            name: label,
            kind: 'receptacles',
            pieces: group.map(pieceOf),
            connection: group[0].connection,
            minBreaker: group[0].connection === '120' ? RECEPTACLE_BREAKER : 15,
            fixed: group.every(
              (u) => !['receptacle', 'kitchen', 'laundry'].includes(u.kind),
            ),
          },
    );
  }

  return drafts;
}

/** Equipment alone in its circuit. */
function dedicated(unit: Unit, rules: RuleValues): Draft {
  const big = unit.kind === 'cooking' && unit.watts >= 8750;
  // A range does not use every burner at full power (Table 220.55, note 4)
  const va = big ? cookingDemand([unit.watts]) : unit.va;
  const motor = unit.kind === 'motor' || unit.kind === 'cooling';
  return {
    name: `${unit.name} (${unit.room.name})`,
    kind: 'dedicated',
    pieces: [
      {
        name: unit.name,
        room: unit.room,
        va,
        factor: motor
          ? rules.LARGEST_MOTOR_FACTOR
          : unit.continuous
            ? rules.CONTINUOUS_FACTOR
            : 1,
      },
    ],
    connection: unit.connection,
    minBreaker: big
      ? 40
      : unit.kind === 'dryer'
        ? 30
        : unit.connection === '120'
          ? RECEPTACLE_BREAKER
          : 15,
    fixed: !['receptacle', 'kitchen', 'laundry'].includes(unit.kind),
  };
}

/** Cooking equipment of one dwelling (Table 220.55), in volt-amperes. */
export function cookingDemand(watts: readonly number[]): number {
  const pick = <T>(column: readonly T[], count: number) =>
    column[Math.min(count, column.length) - 1];
  const small = watts.filter((w) => w < 3500);
  const medium = watts.filter((w) => w >= 3500 && w < 8750);
  const large = watts.filter((w) => w >= 8750);
  const total = (list: number[]) => list.reduce((t, w) => t + w, 0);

  let demand = 0;
  if (small.length) {
    demand += total(small) * pick(COOKING.columnA, small.length);
  }
  if (medium.length) {
    demand += total(medium) * pick(COOKING.columnB, medium.length);
  }
  if (large.length) {
    // Five percent more for each kilowatt over twelve (note 1)
    const average = total(large.map((w) => Math.max(w, 12000))) / large.length;
    const over = Math.round((average - 12000) / 1000);
    demand += pick(COOKING.columnC, large.length) * (1 + 0.05 * over);
  }
  return demand;
}

export const phasesOf = (service: Service): Phase[] =>
  service === '120'
    ? ['A']
    : service === '120/240'
      ? ['A', 'B']
      : ['A', 'B', 'C'];

/** Which phases a circuit can take, one option per combination. */
function phaseOptions(connection: Connection, phases: Phase[]): Phase[][] {
  if (connection === '120') return phases.map((p) => [p]);
  if (connection === 'three_phase') return [phases];
  return phases.length < 3
    ? [phases]
    : [
        ['A', 'B'],
        ['B', 'C'],
        ['C', 'A'],
      ];
}

const GFCI_ROOMS: readonly Room['kind'][] = [
  'bano',
  'cocina',
  'lavanderia',
  'garaje',
  'terraza',
  'exterior',
];
const NO_AFCI_ROOMS: readonly Room['kind'][] = [
  'bano',
  'garaje',
  'terraza',
  'exterior',
  'deposito',
];

function protections(draft: Draft, breaker: number) {
  const rooms = draft.pieces.map((p) => p.room.kind);
  const outside = rooms.some((k) => ['exterior', 'terraza'].includes(k));
  const receptacles = !draft.fixed && draft.kind !== 'lighting';
  const kitchen = draft.kind === 'kitchen' || draft.kind === 'laundry';

  let gfci: string | null = null;
  if (receptacles && breaker <= 50) {
    if (kitchen || rooms.some((k) => GFCI_ROOMS.includes(k))) gfci = '210.8(A)';
  } else if (draft.fixed && outside && breaker <= 50) {
    gfci = '210.8(F)';
  }

  const afci =
    draft.connection === '120' &&
    breaker <= 20 &&
    (kitchen || rooms.some((k) => !NO_AFCI_ROOMS.includes(k)))
      ? '210.12(B)'
      : null;
  return { gfci, afci };
}

export interface BuiltCircuits {
  circuits: Circuit[];
  /** Circuits no breaker or conductor of the tables can serve. */
  impossible: string[];
}

export function buildCircuits(
  rooms: Room[],
  units: Unit[],
  context: CircuitContext,
): BuiltCircuits {
  const { service, rules, conditions } = context;
  const phases = phasesOf(service);
  const load = new Map(phases.map((p) => [p, 0]));
  const impossible: string[] = [];

  const sized = draftCircuits(rooms, units, context).map((draft) => {
    const va = sum(draft.pieces);
    const amps = ampsOf(va, draft.connection, service);
    const designVa = draft.pieces.reduce((t, p) => t + p.va * p.factor, 0);
    const designAmps = ampsOf(designVa, draft.connection, service);
    const needed =
      draft.pieces.length > 1
        ? Math.max(designAmps, amps / sharedUse(draft.kind, rules))
        : designAmps;
    return { draft, va, amps, designAmps, needed };
  });

  // The heaviest first, so the light ones even out the phases
  const assigned = new Map<Draft, Phase[]>();
  for (const { draft, va } of [...sized].sort((a, b) => b.va - a.va)) {
    const heaviest = (option: Phase[]) =>
      Math.max(...option.map((p) => load.get(p) ?? 0));
    const choice = phaseOptions(draft.connection, phases).reduce((a, b) =>
      heaviest(b) < heaviest(a) ? b : a,
    );
    for (const phase of choice) {
      load.set(phase, (load.get(phase) ?? 0) + va / choice.length);
    }
    assigned.set(draft, choice);
  }

  const circuits = sized.map(
    ({ draft, va, amps, designAmps, needed }, index) => {
      const id = `C${String(index + 1).padStart(2, '0')}`;
      const breaker = nextBreaker(Math.max(needed, draft.minBreaker));
      const voltage = voltageOf(draft.connection, service);
      const lengthM = Math.max(...draft.pieces.map((p) => p.room.distanceM));
      const material: Material = 'Cu';
      const wire = chooseWire({
        required: breaker ?? needed,
        breaker: breaker ?? needed,
        amps,
        connection: draft.connection,
        voltage,
        lengthM,
        maxDropPct: rules.BRANCH_DROP_PCT,
        material,
        conditions,
      });
      if (breaker === null || !wire.enough) impossible.push(id);
      const size = breaker ?? Math.ceil(needed);
      return {
        id,
        name: draft.name,
        kind: draft.kind,
        rooms: [...new Set(draft.pieces.map((p) => p.room.name))],
        loads: draft.pieces.map((p) => ({
          name: p.name,
          room: p.room.name,
          va: round(p.va),
        })),
        phases: assigned.get(draft)!,
        poles: (draft.connection === '120'
          ? 1
          : draft.connection === '240'
            ? 2
            : 3) as Circuit['poles'],
        voltage,
        va: round(va),
        amps: round(amps),
        designAmps: round(designAmps),
        breaker: size,
        conductor: wire.conductor,
        ground: groundFor(size, wire),
        lengthM,
        dropPct: wire.dropPct,
        ...protections(draft, size),
      };
    },
  );

  return { circuits, impossible };
}
