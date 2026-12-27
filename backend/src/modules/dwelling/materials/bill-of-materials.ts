import { isHabitable } from '../engine/rooms';
import type {
  Circuit,
  DwellingInput,
  DwellingResult,
  EquipmentInput,
  RoomLoad,
} from '../engine/types';

export type MaterialGroup =
  'Panel y breakers' | 'Cables' | 'Tubería' | 'Salidas' | 'Puesta a tierra';

export interface MaterialLine {
  /** Same code, same product: prices are kept by it. */
  code: string;
  group: MaterialGroup;
  name: string;
  quantity: number;
  unit: 'unidad' | 'pie' | 'tubo';
  note?: string;
}

export interface Bill {
  lines: MaterialLine[];
  /** What was supposed to count them, for the user to check. */
  assumptions: string[];
}

const FEET_PER_M = 3.28084;
const TUBE_M = 19 / FEET_PER_M;
/** Cable and conduit cut, bent or lost. */
const WASTE = 1.1;
const BETWEEN_POINTS_M = 3;
const LIGHT_COVERS_M2 = 12;
/** No point of the wall may be farther than 6 feet from an outlet (210.52(A)). */
const OUTLET_EVERY_M = 3.6;
const KITCHEN_OUTLETS = 4;
const SPARE_SPACES = 1.2;
const PANEL_SPACES = [6, 12, 16, 20, 24, 30, 40, 42, 60, 84];
const ELECTRODE_M = 6;
const BETWEEN_RODS_M = 2.5;

/** Area of a THHN conductor in square inches (Chapter 9, Table 5). */
const CABLE_AREA: Readonly<Record<string, number>> = {
  '14': 0.0097,
  '12': 0.0133,
  '10': 0.0211,
  '8': 0.0366,
  '6': 0.0507,
  '4': 0.0824,
  '3': 0.0973,
  '2': 0.1158,
  '1': 0.1562,
  '1/0': 0.1855,
  '2/0': 0.2223,
  '3/0': 0.2679,
  '4/0': 0.3237,
  '250': 0.397,
  '300': 0.4608,
  '350': 0.5242,
  '400': 0.5863,
  '500': 0.7073,
  '600': 0.8676,
  '700': 0.9887,
  '750': 1.0496,
};

/** 40 % of the inside of PVC SCH-40, in square inches (Chapter 9, Table 4). */
const CONDUIT_FILL: ReadonlyArray<readonly [string, number]> = [
  ['1/2', 0.114],
  ['3/4', 0.203],
  ['1', 0.333],
  ['1-1/4', 0.581],
  ['1-1/2', 0.794],
  ['2', 1.316],
  ['2-1/2', 1.878],
  ['3', 2.907],
  ['4', 5.022],
];

/** Smallest conduit for three conductors or more; null when none of them holds it. */
export function conduitFor(sizes: string[]): string | null {
  const area = sizes.reduce((total, size) => total + CABLE_AREA[size], 0);
  return CONDUIT_FILL.find(([, fill]) => fill >= area)?.[0] ?? null;
}

const cableName = (size: string) =>
  Number(size) >= 250 ? `${size} kcmil` : `${size} AWG`;

/** Outlets a room needs along its walls, taking it as a square. */
function outletsOf(room: RoomLoad, plugged: number): number {
  const byWall = Math.ceil((4 * Math.sqrt(room.areaM2)) / OUTLET_EVERY_M);
  const single =
    !isHabitable(room.kind) ||
    ['bano', 'lavanderia', 'pasillo', 'escalera', 'closet'].includes(room.kind);
  const minimum = single
    ? 1
    : Math.max(room.kind === 'cocina' ? KITCHEN_OUTLETS : 2, byWall);
  // Each outlet takes two plugs
  return Math.max(minimum, Math.ceil(plugged / 2));
}

/** What to buy for the calculated installation, without its appliances. */
export function billOfMaterials(
  input: DwellingInput,
  result: DwellingResult,
): Bill {
  const { circuits, feeder, grounding } = result;
  const lines = new Map<string, MaterialLine>();
  const add = (line: MaterialLine) => {
    const known = lines.get(line.code);
    if (known) known.quantity += line.quantity;
    else if (line.quantity > 0) lines.set(line.code, { ...line });
  };
  const outlet = (
    code: string,
    name: string,
    quantity: number,
    note?: string,
  ) => add({ code, group: 'Salidas', name, quantity, unit: 'unidad', note });

  // Lengths are added in meters and turned into feet and tubes once, at the end
  const cable = new Map<string, number>();
  const conduit = new Map<string, number>();
  const elbows = new Map<string, number>();
  const plus = (map: Map<string, number>, key: string, value: number) =>
    map.set(key, (map.get(key) ?? 0) + value);
  const run = (
    sizes: string[],
    material: string,
    meters: number,
    bends: number,
  ) => {
    for (const size of sizes) {
      plus(cable, `${material === 'Al' ? 'al-' : ''}${size}`, meters);
    }
    const size = conduitFor(sizes) ?? 'special';
    plus(conduit, size, meters);
    plus(elbows, size, bends);
  };

  const rooms = new Map(result.rooms.map((r) => [r.room, r]));
  /** The appliance of a load: several units are named "Aire 1", "Aire 2". */
  const applianceOf = (load: Circuit['loads'][number]) =>
    input.equipment.find(
      (e) =>
        e.room === load.room &&
        (e.name === load.name ||
          ((e.quantity ?? 1) > 1 &&
            load.name.startsWith(`${e.name} `) &&
            /^\d+$/.test(load.name.slice(e.name.length + 1)))),
    );
  const isPlugged = (e?: EquipmentInput) =>
    !e || ['receptacle', 'kitchen', 'laundry'].includes(e.kind);

  // A room served by several circuits shares its outlets among them
  const general = circuits.filter(
    (c) =>
      c.kind !== 'lighting' && (c.kind !== 'dedicated' || c.loads.length > 1),
  );
  const outletsByCircuit = new Map<string, number>();
  for (const room of result.rooms) {
    const serving = general.filter((c) =>
      c.loads.some((l) => l.room === room.room && isPlugged(applianceOf(l))),
    );
    if (!serving.length) continue;
    const plugged = serving
      .flatMap((c) => c.loads)
      .filter((l) => l.room === room.room && isPlugged(applianceOf(l))).length;
    const count = Math.max(outletsOf(room, plugged), serving.length);
    serving.forEach((c, i) =>
      plus(
        outletsByCircuit,
        c.id,
        Math.floor(count / serving.length) +
          (i < count % serving.length ? 1 : 0),
      ),
    );
  }

  const lit = new Set<string>();
  for (const circuit of circuits) {
    let points = outletsByCircuit.get(circuit.id) ?? 0;
    let switches = 0;
    if (points) {
      outlet('receptacle-15a', 'Tomacorriente doble de 120 V', points);
      outlet('box-2x4', 'Caja de 2 × 4', points);
      outlet('plate', 'Tapa para tomacorriente', points);
    }
    if (circuit.kind === 'lighting') {
      for (const name of circuit.rooms) {
        const room = rooms.get(name);
        if (!room || lit.has(name)) continue;
        lit.add(name);
        const lights = Math.max(1, Math.ceil(room.areaM2 / LIGHT_COVERS_M2));
        outlet('light', 'Luminaria LED de 12 W', lights);
        outlet('box-octagonal', 'Caja octagonal', lights);
        outlet('switch', 'Interruptor sencillo con tapa', 1);
        outlet('box-2x4', 'Caja de 2 × 4', 1);
        points += lights + 1;
        switches += 1;
      }
    }

    const appliances = circuit.loads.map(applianceOf);
    for (const appliance of appliances) {
      if (!appliance || appliance.kind === 'lighting') continue;
      const alone = circuit.kind === 'dedicated' && circuit.loads.length === 1;
      if (isPlugged(appliance)) {
        if (!alone) continue;
        outlet('receptacle-20a', 'Tomacorriente de 120 V, 20 A', 1);
        outlet('plate', 'Tapa para tomacorriente', 1);
      } else if (appliance.kind === 'cooking' || appliance.kind === 'dryer') {
        outlet(
          'receptacle-240',
          'Tomacorriente de 240 V para estufa o secadora',
          1,
          'Del amperaje de su circuito',
        );
      } else if (appliance.kind === 'cooling') {
        outlet('disconnect', 'Desconectivo para aire acondicionado', 1);
      }
      outlet('box-2x4', 'Caja de 2 × 4', 1);
      points += 1;
    }

    const neutral =
      circuit.poles === 1 ||
      appliances.some((a) => a?.kind === 'cooking' || a?.kind === 'dryer');
    const { size, material } = circuit.conductor;
    const meters = circuit.lengthM + Math.max(0, points - 1) * BETWEEN_POINTS_M;
    run(
      [
        ...Array.from({ length: circuit.poles }, () => size),
        ...(neutral ? [size] : []),
        circuit.ground,
      ],
      material,
      meters,
      2 + points,
    );
    // The wire that comes back from each switch
    if (switches) plus(cable, size, switches * BETWEEN_POINTS_M);

    const protection = [circuit.afci && 'afci', circuit.gfci && 'gfci'].filter(
      Boolean,
    );
    add({
      code: [
        'breaker',
        circuit.breaker,
        `${circuit.poles}p`,
        ...protection,
      ].join('-'),
      group: 'Panel y breakers',
      name: `Breaker de ${circuit.breaker} A, ${circuit.poles} ${circuit.poles === 1 ? 'polo' : 'polos'}${protection.length ? `, ${protection.map((p) => String(p).toUpperCase()).join(' y ')}` : ''}`,
      quantity: 1,
      unit: 'unidad',
      note: protection.length
        ? 'Debe ser de la misma marca que el panel'
        : undefined,
    });
  }

  const poles = feeder.poles;
  add({
    code: `breaker-${feeder.mainBreaker}-${poles}p-main`,
    group: 'Panel y breakers',
    name: `Breaker principal de ${feeder.mainBreaker} A, ${poles} ${poles === 1 ? 'polo' : 'polos'}`,
    quantity: 1,
    unit: 'unidad',
  });
  const wanted = circuits.reduce((t, c) => t + c.poles, 0) * SPARE_SPACES;
  const largest = PANEL_SPACES[PANEL_SPACES.length - 1];
  const spaces = PANEL_SPACES.find((s) => s >= wanted) ?? largest;
  add({
    code: `panel-${spaces}${poles === 3 ? '-3p' : ''}`,
    group: 'Panel y breakers',
    name: `Panel ${poles === 3 ? 'trifásico ' : ''}de ${spaces} espacios, con barras de neutro y tierra`,
    quantity: Math.ceil(wanted / largest),
    unit: 'unidad',
    note: `Barras de ${feeder.mainBreaker} A o más`,
  });

  run(
    [
      ...Array.from({ length: poles }, () => feeder.conductor.size),
      feeder.neutral,
      feeder.ground,
    ],
    feeder.conductor.material,
    feeder.lengthM,
    3,
  );

  plus(
    cable,
    grounding.electrodeConductor,
    ELECTRODE_M + (grounding.rods - 1) * BETWEEN_RODS_M,
  );
  add({
    code: 'ground-rod',
    group: 'Puesta a tierra',
    name: 'Varilla de tierra de 5/8" × 8 pies',
    quantity: grounding.rods,
    unit: 'unidad',
    note: 'No sirve la de 5 o 6 pies: deben entrar 8 pies en la tierra (250.52(A)(5))',
  });
  add({
    code: 'rod-clamp',
    group: 'Puesta a tierra',
    name: 'Conector para varilla de 5/8"',
    quantity: grounding.rods,
    unit: 'unidad',
  });

  for (const [key, meters] of cable) {
    const aluminium = key.startsWith('al-');
    const size = aluminium ? key.slice(3) : key;
    add({
      code: `cable-${key}`,
      group: 'Cables',
      name: `Cable THHN ${cableName(size)} de ${aluminium ? 'aluminio' : 'cobre'}`,
      // In tens of feet, as nobody buys 463
      quantity: Math.ceil((meters * WASTE * FEET_PER_M) / 10) * 10,
      unit: 'pie',
    });
  }
  for (const [size, meters] of conduit) {
    const tubes = Math.ceil((meters * WASTE) / TUBE_M);
    if (size === 'special') {
      add({
        code: 'conduit-special',
        group: 'Tubería',
        name: 'Tubería para conductores en paralelo',
        quantity: tubes,
        unit: 'tubo',
        note: 'Debe definirla el ingeniero',
      });
      continue;
    }
    add({
      code: `conduit-${size}`,
      group: 'Tubería',
      name: `Tubo PVC SCH-40 de ${size.replace('-', ' ')}" × 19 pies`,
      quantity: tubes,
      unit: 'tubo',
    });
    add({
      code: `coupling-${size}`,
      group: 'Tubería',
      name: `Coupling PVC de ${size.replace('-', ' ')}"`,
      quantity: tubes,
      unit: 'unidad',
    });
    add({
      code: `elbow-${size}`,
      group: 'Tubería',
      name: `Curva PVC de ${size.replace('-', ' ')}"`,
      quantity: elbows.get(size)!,
      unit: 'unidad',
    });
  }

  return {
    lines: [...lines.values()].sort(
      (a, b) =>
        GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || order(a, b),
    ),
    assumptions: [
      `Una luminaria por cada ${LIGHT_COVERS_M2} m² y un interruptor por espacio.`,
      `Un tomacorriente por cada ${OUTLET_EVERY_M} m de pared, tomando cada espacio como cuadrado. En la cocina, ${KITCHEN_OUTLETS} como mínimo.`,
      `Cada circuito va en su tubo: la distancia al panel, más ${BETWEEN_POINTS_M} m entre salidas y 10 % de desperdicio.`,
      'El panel deja 20 % de espacios libres.',
      'No incluye aparatos, medidor, acometida, consumibles menores ni mano de obra.',
    ],
  };
}

const GROUPS: MaterialGroup[] = [
  'Panel y breakers',
  'Cables',
  'Tubería',
  'Salidas',
  'Puesta a tierra',
];

const order = (a: MaterialLine, b: MaterialLine) =>
  a.group === 'Cables' || a.group === 'Tubería'
    ? 0
    : a.name.localeCompare(b.name, 'es', { numeric: true });
