import { cookingDemand } from './circuits';
import { calculateDwelling } from './engine';
import { BREAKERS, CONDUCTORS } from './nec-2023';
import { REFERENCE_DWELLINGS } from './reference-dwellings';
import { inferRoomKind } from './rooms';
import type {
  Connection,
  DwellingInput,
  EquipmentInput,
  EquipmentKind,
} from './types';
import { EQUIPMENT_KINDS, SERVICES } from './types';

const house = (
  equipment: EquipmentInput[] = [],
  extra: Partial<DwellingInput> = {},
): DwellingInput => ({
  dwelling: 'house',
  service: '120/240',
  rooms: [
    { name: 'Sala', areaM2: 25 },
    { name: 'Cocina', areaM2: 12 },
    { name: 'Dormitorio', areaM2: 15 },
    { name: 'Baño', areaM2: 5 },
    { name: 'Lavandería', areaM2: 4 },
    { name: 'Patio', areaM2: 30 },
  ],
  equipment,
  ...extra,
});

const codes = (input: DwellingInput) =>
  calculateDwelling(input).issues.map((i) => i.code);

describe('reference dwellings', () => {
  it.each(REFERENCE_DWELLINGS.map((d) => [d.name, d] as const))(
    '%s',
    (_, dwelling) => {
      const result = calculateDwelling(dwelling.input);

      expect(result.demand.demandVA).toBeCloseTo(dwelling.demandVA, 1);
      expect(result.feeder.mainBreaker).toBe(dwelling.mainBreaker);
      expect(result.feeder.conductor.size).toBe(dwelling.feederSize);
      expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    },
  );
});

describe('circuits', () => {
  const kitchen = [600, 550, 1700, 1200, 600, 900].map((watts, i) => ({
    name: `Aparato ${i}`,
    room: 'Cocina',
    kind: 'kitchen' as const,
    watts,
    powerFactor: 1,
  }));

  it('divides a loaded kitchen into circuits of 20 A', () => {
    const { circuits } = calculateDwelling(house(kitchen));
    const own = circuits.filter((c) => c.kind === 'kitchen');

    // 5,550 VA: two circuits hold 4,800 at most
    expect(own).toHaveLength(3);
    expect(own.every((c) => c.breaker === 20)).toBe(true);
    expect(own.flatMap((c) => c.loads)).toHaveLength(kitchen.length);
    expect(own.every((c) => c.va <= 2400)).toBe(true);
  });

  it('never lets an appliance over 80 % of the breaker share it', () => {
    const { circuits } = calculateDwelling(
      house([
        { ...kitchen[0], name: 'Horno de mesa', watts: 2000 },
        ...kitchen,
      ]),
    );
    const own = circuits.find((c) =>
      c.loads.some((l) => l.name === 'Horno de mesa'),
    )!;
    expect(own.loads).toHaveLength(1);
  });

  it('serves the outlets of every bathroom with one circuit when they fit', () => {
    const { circuits } = calculateDwelling(
      house([
        // Heats: its power factor is 1, 15.6 A
        {
          name: 'Secador de pelo',
          room: 'Baño',
          kind: 'receptacle',
          watts: 1875,
        },
        { name: 'Afeitadora', room: 'Baño', kind: 'receptacle', watts: 20 },
      ]),
    );
    const own = circuits.filter((c) => c.kind === 'bathroom');
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ breaker: 20, va: 1897.22 });
  });

  const twoFloors = (equipment: EquipmentInput[] = []) =>
    house(equipment, {
      rooms: [
        { name: 'Oficina', areaM2: 20 },
        // In this order, filling one circuit after another would waste space
        ...[50, 30, 50, 30, 30].map((areaM2, i) => ({
          name: `Sala ${i}`,
          areaM2,
          level: 2,
        })),
        { name: 'Cocina', areaM2: 12, level: 1 },
        { name: 'Baño', areaM2: 5, level: 1 },
      ],
    });

  it('shares the load by area between lights and outlets, on the fewest circuits', () => {
    const { circuits } = calculateDwelling(twoFloors());
    const of = (kind: string, floor: number) =>
      circuits.filter(
        (c) => c.kind === kind && c.name.endsWith(`piso ${floor}`),
      );

    expect(of('lighting', 1)).toHaveLength(1);
    // 190 m² × 33 / 2 = 3,135 VA: three of 1,440
    expect(of('lighting', 2)).toHaveLength(3);
    // The other half needs two of 2,400, though nobody listed that much
    expect(of('receptacles', 2)).toHaveLength(2);
    expect(of('lighting', 2).every((c) => c.va <= 1440)).toBe(true);
  });

  it('gives the lights the whole load on a floor without general outlets', () => {
    const { circuits } = calculateDwelling(
      house([], { rooms: [{ name: 'Cocina', areaM2: 40 }] }),
    );
    expect(circuits.find((c) => c.kind === 'lighting')!.va).toBe(1320);
  });

  it('puts a small fixed appliance with the lights, unless it is outside or too much', () => {
    const hood = (name: string, room: string, watts = 250): EquipmentInput => ({
      name,
      room,
      kind: 'fixed',
      watts,
      powerFactor: 1,
    });
    const kindOf = (name: string, ...equipment: EquipmentInput[]) =>
      calculateDwelling(house(equipment)).circuits.find((c) =>
        c.loads.some((l) => l.name === name),
      )!.kind;

    expect(kindOf('Extractor', hood('Extractor', 'Cocina'))).toBe('lighting');
    expect(kindOf('Timbre', hood('Timbre', 'Patio'))).toBe('small_fixed');
    // Fastened equipment may take half of a circuit with lights: 900 VA
    expect(
      kindOf('A', ...['A', 'B', 'C'].map((n) => hood(n, 'Cocina', 450))),
    ).toBe('small_fixed');
  });

  it('creates the circuits every dwelling must have, without any equipment', () => {
    const kinds = calculateDwelling(house()).circuits.map((c) => c.kind);

    expect(kinds.filter((k) => k === 'kitchen')).toHaveLength(2);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'lighting',
        'receptacles',
        'laundry',
        'bathroom',
      ]),
    );
  });

  it('gives fastened equipment its own circuit, at its voltage', () => {
    const { circuits } = calculateDwelling(
      house([
        {
          name: 'Calentador',
          room: 'Baño',
          kind: 'water_heater',
          watts: 4500,
          connection: '240',
        },
        {
          name: 'Estufa',
          room: 'Cocina',
          kind: 'cooking',
          watts: 12000,
          connection: '240',
        },
      ]),
    );
    const heater = circuits.find((c) => c.name.startsWith('Calentador'))!;
    const range = circuits.find((c) => c.name.startsWith('Estufa'))!;

    // 4500 / 240 × 1.25 = 23.4 A
    expect(heater).toMatchObject({ poles: 2, voltage: 240, breaker: 25 });
    // Table 220.55: 8000 / 240 = 33.3 A, and 40 A at least
    expect(range).toMatchObject({ breaker: 40, conductor: { size: '8' } });
  });

  it('keeps together what the user put in one circuit, and says if it is too much', () => {
    const together = kitchen.map((e) => ({ ...e, circuit: 'Mi circuito' }));
    const result = calculateDwelling(house(together));
    const mine = result.circuits.find((c) => c.name === 'Mi circuito')!;

    expect(mine.loads).toHaveLength(kitchen.length);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: 'SHARED_CIRCUIT_TOO_BIG',
        severity: 'error',
        circuit: mine.id,
      }),
    );
  });

  it('asks for GFCI and AFCI by the place each circuit serves', () => {
    const { circuits } = calculateDwelling(
      house([
        { name: 'Bomba', room: 'Patio', kind: 'motor', watts: 750 },
        { name: 'Televisor', room: 'Sala', kind: 'receptacle', watts: 120 },
      ]),
    );
    const of = (text: string) => circuits.find((c) => c.name.startsWith(text))!;

    expect(of('Baños')).toMatchObject({ gfci: '210.8(A)', afci: null });
    expect(of('Cocina 1')).toMatchObject({
      gfci: '210.8(A)',
      afci: '210.12(B)',
    });
    expect(of('Iluminación')).toMatchObject({ gfci: null, afci: '210.12(B)' });
    expect(of('Bomba')).toMatchObject({ gfci: '210.8(F)', afci: null });
  });

  it('uses a thicker conductor when the distance drops too much voltage', () => {
    const at = (distanceM: number) =>
      calculateDwelling(
        house([], {
          rooms: house().rooms.map((r) => ({ ...r, distanceM })),
        }),
      ).circuits.find((c) => c.kind === 'laundry')!;

    expect(at(5).conductor.size).toBe('12');
    expect(at(60).conductor.mm2).toBeGreaterThan(at(5).conductor.mm2);
    expect(at(60).dropPct).toBeLessThanOrEqual(3);
    expect(at(60).breaker).toBe(20);
    // The ground grows with it (250.122(B))
    expect(at(60).ground).not.toBe('12');
  });
});

describe('demand', () => {
  const line = (input: DwellingInput, text: string) =>
    calculateDwelling(input).demand.lines.find((l) => l.concept.includes(text));
  const fixed = (count: number): EquipmentInput[] => [
    {
      name: 'Equipo',
      room: 'Cocina',
      kind: 'fixed',
      watts: 1000,
      powerFactor: 1,
      quantity: count,
    },
  ];

  it('reduces the fixed appliances only from four on', () => {
    expect(line(house(fixed(3)), 'Equipos fijos')!.factor).toBe(1);
    expect(line(house(fixed(4)), 'Equipos fijos')!.factor).toBe(0.75);
  });

  it('counts the lights once: by area, or the listed ones when they are more', () => {
    const lights = (watts: number): EquipmentInput[] => [
      { name: 'Luces', room: 'Sala', kind: 'lighting', watts, powerFactor: 1 },
    ];
    expect(line(house(lights(300)), 'Iluminación')!.connectedVA).toBe(61 * 33);
    expect(line(house(lights(1825)), 'Iluminación')!.connectedVA).toBe(
      61 * 33 + 1000,
    );
  });

  it('counts only the larger of heating and cooling', () => {
    const both: EquipmentInput[] = [
      {
        name: 'Aire',
        room: 'Sala',
        kind: 'cooling',
        watts: 2000,
        powerFactor: 1,
        connection: '240',
      },
      {
        name: 'Calefactor',
        room: 'Sala',
        kind: 'heating',
        watts: 3000,
        connection: '240',
      },
    ];
    expect(line(house(both), 'Aire')!.demandVA).toBe(0);
    expect(line(house(both), 'Calefacción')!.demandVA).toBe(3000);
  });

  it('follows Table 220.55 for cooking equipment', () => {
    expect(cookingDemand([3000])).toBeCloseTo(2400);
    expect(cookingDemand([5000])).toBeCloseTo(4000);
    expect(cookingDemand([4000, 6000])).toBeCloseTo(6500);
    expect(cookingDemand([12000])).toBe(8000);
    expect(cookingDemand([16000])).toBeCloseTo(9600); // four kW over: 20 % more
  });

  it('uses the rules of an active rule set', () => {
    const base = calculateDwelling(house());
    const changed = calculateDwelling(house(), { LIGHTING_VA_PER_M2: 50 });

    expect(changed.demand.demandVA).toBeGreaterThan(base.demand.demandVA);
    expect(changed.basis.rules.LIGHTING_VA_PER_M2).toBe(50);
  });
});

describe('service', () => {
  it('warns about 240 V equipment on a 120 V service', () => {
    const heater: EquipmentInput[] = [
      {
        name: 'Calentador',
        room: 'Baño',
        kind: 'water_heater',
        watts: 4500,
        connection: '240',
      },
    ];
    expect(codes(house(heater, { service: '120' }))).toContain(
      'NOT_IN_SERVICE',
    );
    expect(codes(house(heater))).not.toContain('NOT_IN_SERVICE');
  });

  it('sizes aluminium larger than copper', () => {
    const size = (material: 'Cu' | 'Al') =>
      calculateDwelling(house([], { feeder: { material, lengthM: 10 } })).feeder
        .conductor;
    expect(size('Cu').size).toBe('4');
    expect(size('Al').size).toBe('2');
  });

  it('says when a dwelling is too big for the tables', () => {
    expect(
      codes(
        house([
          {
            name: 'Horno industrial',
            room: 'Patio',
            kind: 'heating',
            watts: 200000,
            connection: '240',
          },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['SERVICE_TOO_BIG', 'CIRCUIT_TOO_BIG']));
  });
});

describe('input', () => {
  it('rejects equipment in a room that does not exist', () => {
    expect(() =>
      calculateDwelling(
        house([{ name: 'Horno', room: 'Azotea', kind: 'fixed', watts: 1000 }]),
      ),
    ).toThrow('Azotea');
  });

  it.each([
    ['Baño Dormitorio Principal', 'bano'],
    ['Walk-in Closet Dorm. Principal', 'closet'],
    ['Habitación 2', 'dormitorio'],
    ['Pasillo de Habitaciones', 'pasillo'],
    ['Balcón Dormitorio Principal', 'terraza'],
    ['Área de Lavado', 'lavanderia'],
    ['Cocina - Comedor', 'cocina'],
    ['Cuarto de Música', 'sala'],
    ['Marquesina', 'garaje'],
    ['Escalera Piso 2', 'escalera'],
    ['Espacio 4', 'otro'],
  ])('takes "%s" as %s', (name, kind) => {
    expect(inferRoomKind(name)).toBe(kind);
  });
});

/** Same numbers on every run, so a failure can be repeated. */
function generator(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

function randomDwelling(seed: number): DwellingInput {
  const next = generator(seed);
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(next() * list.length)];
  const names = [
    'Sala',
    'Comedor',
    'Cocina',
    'Dormitorio',
    'Baño',
    'Lavandería',
    'Pasillo',
    'Garaje',
    'Terraza',
    'Oficina',
  ];
  const rooms = Array.from({ length: 2 + Math.floor(next() * 18) }, (_, i) => ({
    name: `${pick(names)} ${i}`,
    areaM2: 2 + next() * 60,
    level: 1 + Math.floor(next() * 3),
    distanceM: 3 + next() * 45,
  }));
  const service = pick(SERVICES.slice(1));
  const limits: Partial<Record<EquipmentKind, number>> = {
    receptacle: 1800,
    kitchen: 1800,
    laundry: 1500,
    lighting: 600,
    fixed: 1500,
    motor: 2200,
    cooling: 5000,
  };
  const equipment = Array.from({ length: Math.floor(next() * 40) }, (_, i) => {
    const kind = pick(EQUIPMENT_KINDS);
    const big = limits[kind] === undefined;
    const connection: Connection = big
      ? '240'
      : kind === 'cooling' && service === '120/208' && next() > 0.5
        ? 'three_phase'
        : '120';
    return {
      name: `Equipo ${i}`,
      room: pick(rooms).name,
      kind,
      watts: 10 + next() * (limits[kind] ?? 9000),
      quantity: 1 + Math.floor(next() * 2),
      connection,
    };
  });
  return {
    dwelling: pick(['house', 'apartment'] as const),
    service,
    rooms,
    equipment,
  };
}

describe('any dwelling', () => {
  it.each(Array.from({ length: 200 }, (_, i) => i + 1))(
    'keeps the basic rules in the random dwelling %i',
    (seed) => {
      const input = randomDwelling(seed);
      const result = calculateDwelling(input);
      const unfit = new Set(
        result.issues.filter((i) => i.severity === 'error').map((i) => i.code),
      );
      // Only a demand beyond the tables may fail
      for (const code of unfit) {
        expect(['SERVICE_TOO_BIG', 'FEEDER_CONDUCTOR']).toContain(code);
      }

      for (const circuit of result.circuits) {
        expect(circuit.conductor.ampacity).toBeGreaterThanOrEqual(
          circuit.breaker,
        );
        expect(circuit.breaker).toBeGreaterThanOrEqual(
          circuit.designAmps - 0.02,
        );
        expect(BREAKERS).toContain(circuit.breaker);
        expect(CONDUCTORS.map((c) => c.size)).toContain(circuit.ground);
        expect(circuit.phases).toHaveLength(circuit.poles);
      }
      expect(result.feeder.mainBreaker).toBeGreaterThanOrEqual(
        result.demand.amps - 0.02,
      );

      // The general circuits hold the load by area (210.11(A))
      const general = result.circuits
        .filter((c) => c.kind === 'lighting' || c.kind === 'receptacles')
        .reduce((total, c) => total + c.breaker * 120, 0);
      const byArea = result.rooms
        .filter((r) => r.habitable)
        .reduce((total, r) => total + r.areaM2 * 33, 0);
      expect(general).toBeGreaterThanOrEqual(byArea - 0.01);

      // Every appliance is in exactly one circuit
      const served = result.circuits
        .flatMap((c) => c.loads.map((l) => l.name))
        .filter((name) => name.startsWith('Equipo'));
      const expected = input.equipment
        .filter((e) => e.kind !== 'lighting')
        .reduce((total, e) => total + e.quantity!, 0);
      expect(new Set(served).size).toBe(expected);
      expect(served).toHaveLength(expected);

      const byPhase = result.balance.reduce((t, b) => t + b.va, 0);
      const byCircuit = result.circuits.reduce((t, c) => t + c.va, 0);
      expect(byPhase).toBeCloseTo(byCircuit, 0);
      expect(Number.isFinite(result.demand.demandVA)).toBe(true);
    },
  );
});
