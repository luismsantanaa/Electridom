import { cookingDemand, lightingByRoom } from './circuits';
import { isPortable, Unit } from './equipment';
import { DRYER_FACTORS, RuleValues } from './nec-2023';
import { isHabitable } from './rooms';
import type { Circuit, DemandLine, Room } from './types';
import { round } from './wiring';

const total = (units: Unit[]) => units.reduce((t, u) => t + u.va, 0);

const line = (
  concept: string,
  connectedVA: number,
  demandVA: number,
  article: string,
): DemandLine => ({
  concept,
  connectedVA: round(connectedVA),
  factor:
    connectedVA > 0 ? Math.round((demandVA / connectedVA) * 1e4) / 1e4 : 1,
  demandVA: round(demandVA),
  article,
});

function lightingDemand(va: number, rules: RuleValues): number {
  const first = Math.min(va, rules.LIGHTING_TIER_1_VA);
  const second = Math.max(
    0,
    Math.min(va, rules.LIGHTING_TIER_2_VA) - rules.LIGHTING_TIER_1_VA,
  );
  const rest = Math.max(0, va - rules.LIGHTING_TIER_2_VA);
  return (
    first +
    second * rules.LIGHTING_TIER_2_FACTOR +
    rest * rules.LIGHTING_TIER_3_FACTOR
  );
}

/** Standard method for one dwelling (Article 220, Part III). */
export function calculateDemand(
  rooms: Room[],
  units: Unit[],
  circuits: Circuit[],
  rules: RuleValues,
): DemandLine[] {
  const lines: DemandLine[] = [];
  const of = (...kinds: Unit['kind'][]) =>
    units.filter((u) => kinds.includes(u.kind));

  // Lighting, kitchen and laundry share the tiers of Table 220.45
  const lighting = lightingByRoom(rooms, units, rules);
  const inside = rooms.filter((r) => isHabitable(r.kind));
  const outside = rooms.filter((r) => !isHabitable(r.kind));
  const lightingOf = (list: Room[]) =>
    list.reduce((t, r) => t + (lighting.get(r.name) ?? 0), 0);
  const count = (kind: Circuit['kind']) =>
    circuits.filter((c) => c.kind === kind).length;
  const group: [string, number, string][] = [
    ['Iluminación y tomas generales', lightingOf(inside), '220.41'],
    ['Luces de garajes y exteriores', lightingOf(outside), '220.41'],
    [
      'Circuitos de cocina',
      Math.max(count('kitchen'), rules.SMALL_APPLIANCE_CIRCUITS) *
        rules.SMALL_APPLIANCE_VA,
      '220.52(A)',
    ],
    [
      'Circuitos de lavandería',
      Math.max(count('laundry'), 1) * rules.LAUNDRY_VA,
      '220.52(B)',
    ],
  ];
  const general = group.reduce((t, [, va]) => t + va, 0);
  const factor = general > 0 ? lightingDemand(general, rules) / general : 1;
  for (const [concept, va, article] of group) {
    if (va > 0)
      lines.push(line(concept, va, va * factor, `${article} y 220.45`));
  }

  // Under 1.75 kW it is one more appliance (220.55)
  const cooking = of('cooking').filter((u) => u.watts >= 1750);
  const fixed = [
    ...of('fixed', 'water_heater'),
    ...of('cooking').filter((u) => u.watts < 1750),
  ];
  const counted = fixed.filter((u) => u.watts >= rules.FIXED_APPLIANCE_MIN_W);
  const small = fixed.filter((u) => u.watts < rules.FIXED_APPLIANCE_MIN_W);
  if (counted.length) {
    const reduced = counted.length >= rules.FIXED_APPLIANCE_COUNT;
    lines.push(
      line(
        `Equipos fijos (${counted.length})`,
        total(counted),
        total(counted) * (reduced ? rules.FIXED_APPLIANCE_FACTOR : 1),
        '220.53',
      ),
    );
  }
  if (small.length) {
    lines.push(
      line('Equipos fijos pequeños', total(small), total(small), '220.14(A)'),
    );
  }
  if (cooking.length) {
    lines.push(
      line(
        'Cocina eléctrica',
        total(cooking),
        cookingDemand(cooking.map((u) => u.watts)),
        '220.55',
      ),
    );
  }
  const dryers = of('dryer');
  if (dryers.length) {
    const va = dryers.reduce(
      (t, u) => t + Math.max(u.va, rules.DRYER_MIN_VA),
      0,
    );
    lines.push(
      line(
        'Secadora eléctrica',
        va,
        va * DRYER_FACTORS[Math.min(dryers.length, DRYER_FACTORS.length) - 1],
        '220.54',
      ),
    );
  }

  // Only the larger of heating and cooling: they do not run together (220.60)
  const cooling = of('cooling');
  const heating = of('heating');
  const coolingWins = total(cooling) >= total(heating);
  if (cooling.length) {
    lines.push(
      line(
        'Aire acondicionado',
        total(cooling),
        coolingWins ? total(cooling) : 0,
        coolingWins ? '220.50(B)' : '220.60',
      ),
    );
  }
  if (heating.length) {
    lines.push(
      line(
        'Calefacción',
        total(heating),
        coolingWins ? 0 : total(heating),
        coolingWins ? '220.60' : '220.51',
      ),
    );
  }

  const motors = of('motor');
  if (motors.length) {
    lines.push(line('Motores', total(motors), total(motors), '220.50(A)'));
  }
  const running = coolingWins ? [...motors, ...cooling] : motors;
  if (running.length) {
    const largest = Math.max(...running.map((u) => u.va));
    lines.push({
      ...line(
        'Recargo del motor más grande',
        0,
        largest * (rules.LARGEST_MOTOR_FACTOR - 1),
        '430.24',
      ),
      factor: 1,
    });
  }

  const chargers = of('ev_charger');
  if (chargers.length) {
    const va = chargers.reduce(
      (t, u) => t + Math.max(u.va, rules.EV_MIN_VA),
      0,
    );
    lines.push(line('Cargador de vehículo', va, va, '220.57'));
  }

  return lines;
}

export const portableVA = (units: Unit[]) =>
  round(total(units.filter((u) => isPortable(u.kind))));
