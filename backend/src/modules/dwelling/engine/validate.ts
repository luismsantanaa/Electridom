import { RuleValues } from './nec-2023';
import { phasesOf, sharedUse } from './circuits';
import { isHabitable } from './rooms';
import type { Circuit, Issue, Room, Service } from './types';

const IMBALANCE_WARNING_PCT = 20;

export function imbalancePct(balance: { va: number }[]): number {
  const loads = balance.map((b) => b.va);
  const average = loads.reduce((t, va) => t + va, 0) / loads.length;
  if (loads.length < 2 || average === 0) return 0;
  const worst = Math.max(...loads.map((va) => Math.abs(va - average)));
  return Math.round((worst / average) * 1000) / 10;
}

export function balanceOf(circuits: Circuit[], service: Service) {
  return phasesOf(service).map((phase) => ({
    phase,
    va:
      Math.round(
        circuits
          .filter((c) => c.phases.includes(phase))
          .reduce((t, c) => t + c.va / c.phases.length, 0) * 100,
      ) / 100,
  }));
}

/**
 * Checks a set of circuits, wherever it comes from: the engine, a change made by the
 * user or a proposal of the AI.
 */
export function validateCircuits(
  circuits: Circuit[],
  rooms: Room[],
  service: Service,
  rules: RuleValues,
): Issue[] {
  const issues: Issue[] = [];
  const add = (
    severity: Issue['severity'],
    code: string,
    message: string,
    article?: string,
    circuit?: string,
  ) => issues.push({ severity, code, message, article, circuit });

  for (const c of circuits) {
    const label = `${c.id} ${c.name}`;
    if (c.breaker > c.conductor.ampacity + 0.01) {
      add(
        'error',
        'BREAKER_OVER_CONDUCTOR',
        `${label}: el breaker de ${c.breaker} A no protege un cable de ${c.conductor.ampacity} A.`,
        '240.4',
        c.id,
      );
    }
    if (c.designAmps > c.breaker + 0.01) {
      add(
        'error',
        'OVERLOADED',
        `${label}: la carga pide ${c.designAmps} A y el breaker es de ${c.breaker} A.`,
        '210.20(A)',
        c.id,
      );
    }
    if (c.loads.length > 1) {
      const use = sharedUse(c.kind, rules);
      if (c.breaker > 20 && c.poles === 1) {
        add(
          'error',
          'SHARED_CIRCUIT_TOO_BIG',
          `${label}: varios aparatos comparten un circuito de ${c.breaker} A. Repártelos en circuitos de 20 A.`,
          '210.23',
          c.id,
        );
      } else if (c.amps > c.breaker * use + 0.01) {
        add(
          'warning',
          'SHARED_CIRCUIT_FULL',
          `${label}: usa más del ${use * 100} % de su breaker.`,
          '210.23',
          c.id,
        );
      }
    }
    if (c.dropPct > rules.BRANCH_DROP_PCT + 0.005) {
      add(
        'warning',
        'BRANCH_DROP',
        `${label}: la caída de tensión es ${c.dropPct} % y se recomienda hasta ${rules.BRANCH_DROP_PCT} %.`,
        '210.19(A)',
        c.id,
      );
    }
    if (
      c.phases.some((p) => !phasesOf(service).includes(p)) ||
      c.poles > c.phases.length
    ) {
      add(
        'error',
        'NOT_IN_SERVICE',
        `${label}: el equipo necesita más fases de las que tiene el servicio de ${service} V.`,
        '220.5(A)',
        c.id,
      );
    }
  }

  const has = (kind: Circuit['kind']) => circuits.some((c) => c.kind === kind);
  const kitchens = circuits.filter((c) => c.kind === 'kitchen').length;
  const roomOf = (...kinds: Room['kind'][]) =>
    rooms.some((r) => kinds.includes(r.kind));
  const byArea = rooms
    .filter((r) => isHabitable(r.kind))
    .reduce((total, r) => total + r.areaM2 * rules.LIGHTING_VA_PER_M2, 0);
  const general = circuits
    .filter((c) => c.kind === 'lighting' || c.kind === 'receptacles')
    .reduce((total, c) => total + c.breaker * c.voltage, 0);
  if (general < byArea - 0.01) {
    add(
      'error',
      'GENERAL_CIRCUITS',
      `Los circuitos de luces y tomas suman ${Math.round(general)} VA y el área pide ${Math.round(byArea)} VA.`,
      '210.11(A)',
    );
  }
  if (roomOf('cocina') && kitchens < rules.SMALL_APPLIANCE_CIRCUITS) {
    add(
      'error',
      'KITCHEN_CIRCUITS',
      `La cocina necesita al menos ${rules.SMALL_APPLIANCE_CIRCUITS} circuitos de 20 A y hay ${kitchens}.`,
      '210.11(C)(1)',
    );
  }
  if (roomOf('lavanderia') && !has('laundry')) {
    add(
      'error',
      'LAUNDRY_CIRCUIT',
      'Falta el circuito de 20 A de la lavandería.',
      '210.11(C)(2)',
    );
  }
  if (roomOf('bano') && !has('bathroom')) {
    add(
      'error',
      'BATHROOM_CIRCUIT',
      'Falta el circuito de 20 A de los baños.',
      '210.11(C)(3)',
    );
  }
  if (roomOf('garaje') && !has('garage')) {
    add(
      'warning',
      'GARAGE_CIRCUIT',
      'Falta el circuito de 20 A del garaje.',
      '210.11(C)(4)',
    );
  }

  const imbalance = imbalancePct(balanceOf(circuits, service));
  if (imbalance > IMBALANCE_WARNING_PCT) {
    add(
      'warning',
      'IMBALANCE',
      `La carga entre fases difiere un ${imbalance} %. Conviene repartirla mejor.`,
      '220.61',
    );
  }
  return issues;
}
