import type { DwellingResult, Service } from '@shared/types/dwelling.types';

/** The one-line diagram as data, for other programs. */
export function diagramJson(title: string, service: Service, result: DwellingResult) {
  const { basis, demand, feeder, grounding, balance, circuits, imbalancePct } = result;
  return {
    title,
    basis: { edition: basis.edition, engine: basis.engine },
    service: { voltage: service, demandVA: demand.demandVA, amps: demand.amps },
    feeder: {
      conductor: feeder.conductor,
      neutral: feeder.neutral,
      ground: feeder.ground,
      lengthM: feeder.lengthM,
      dropPct: feeder.dropPct,
    },
    grounding,
    // One panel: the engine does not divide a dwelling into subpanels
    panels: [
      {
        id: 1,
        mainBreaker: { amps: feeder.mainBreaker, poles: feeder.poles, symbol: 'mcb' },
        phaseMap: Object.fromEntries(
          balance.map(({ phase }) => [
            phase,
            circuits.filter((c) => c.phases.some((p) => p === phase)).map((c) => c.id),
          ]),
        ),
        balance,
        imbalancePct,
        circuits: circuits.map((c) => ({
          id: c.id,
          name: c.name,
          phases: c.phases,
          poles: c.poles,
          voltage: c.voltage,
          breaker: c.breaker,
          conductor: c.conductor,
          ground: c.ground,
          lengthM: c.lengthM,
          dropPct: c.dropPct,
          loadVA: c.va,
          amps: c.amps,
          symbols: ['mcb', ...(c.gfci ? ['gfci'] : []), ...(c.afci ? ['afci'] : [])],
          loads: c.loads,
        })),
      },
    ],
    render: { symbols: 'IEC', orientation: 'vertical' },
    notice: 'Resultado preliminar: debe revisarlo un ingeniero electricista.',
  };
}
