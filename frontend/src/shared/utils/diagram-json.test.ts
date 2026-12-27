import { describe, expect, it } from 'vitest';
import { electricHouse } from '@/test/fixtures/runs';
import { diagramJson } from './diagram-json';

const { input, calculation } = electricHouse;
const { result } = calculation;

describe('diagramJson', () => {
  const data = diagramJson('Casa', input.service, result);
  const { circuits, phaseMap } = data.panels[0];

  it('has the service, the main breaker and every circuit of the result', () => {
    expect(data).toMatchObject({
      title: 'Casa',
      service: { voltage: '120/240', demandVA: result.demand.demandVA },
      panels: [{ mainBreaker: { amps: 150, poles: 2, symbol: 'mcb' } }],
      basis: { edition: 'NEC 2023' },
    });
    expect(circuits.map((c) => c.id)).toEqual(result.circuits.map((c) => c.id));
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  });

  it('puts a circuit of two poles on both phases', () => {
    const range = circuits.find((c) => c.name.startsWith('Estufa'))!;
    expect(range).toMatchObject({ poles: 2, phases: ['A', 'B'] });
    expect(phaseMap.A).toContain(range.id);
    expect(phaseMap.B).toContain(range.id);
  });

  it('lists the symbols of the protections each circuit needs', () => {
    result.circuits.forEach((c, i) => {
      expect(circuits[i].symbols).toEqual([
        'mcb',
        ...(c.gfci ? ['gfci'] : []),
        ...(c.afci ? ['afci'] : []),
      ]);
    });
    expect(circuits.some((c) => c.symbols.includes('gfci'))).toBe(true);
  });
});
