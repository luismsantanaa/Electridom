import { calculateDwelling } from '../dwelling/engine/engine';
import type { DwellingInput } from '../dwelling/engine/types';
import { applyChanges, describeRun, reviewAnswer } from './ai-proposal';

const appliance = (name: string, watts: number, room = 'Cocina') => ({
  name,
  room,
  kind: 'kitchen' as const,
  watts,
  powerFactor: 1,
});

const input: DwellingInput = {
  dwelling: 'house',
  service: '120/240',
  rooms: [
    { name: 'Sala', areaM2: 25 },
    { name: 'Cocina', areaM2: 12 },
    { name: 'Baño', areaM2: 5 },
  ],
  equipment: [
    appliance('Nevera', 600),
    appliance('Microondas', 1200),
    appliance('Freidora', 1700),
    appliance('Cafetera', 900),
  ],
};
const result = calculateDwelling(input);
const review = (changes: unknown[], summary = 'Mejor así') =>
  reviewAnswer(JSON.stringify({ summary, changes }), input, result);

describe('AI proposal', () => {
  it('accepts a change that keeps the rules, with the circuit it gives', () => {
    const { summary, changes } = review([
      {
        index: 0,
        circuit: 'Nevera sola',
        reason: 'Que no se apague con otro equipo',
      },
    ]);

    expect(summary).toBe('Mejor así');
    expect(changes).toEqual([
      expect.objectContaining({
        equipment: 'Nevera',
        issues: [],
        result: { name: 'Nevera sola', breaker: 20, va: 600 },
      }),
    ]);
  });

  it('marks what breaks a rule, looking at everything that would share the circuit', () => {
    const { changes } = review([
      { index: 1, circuit: 'Junto', reason: '' },
      { index: 2, circuit: 'Junto', reason: '' },
      { index: 0, circuit: 'Aparte', reason: '' },
    ]);
    const codes = changes.map((c) => c.issues.map((i) => i.code));

    expect(codes[0]).toContain('SHARED_CIRCUIT_TOO_BIG');
    expect(codes[1]).toContain('SHARED_CIRCUIT_TOO_BIG');
    expect(codes[2]).toEqual([]);
  });

  it('does not blame a change for the problems that were already there', () => {
    const crowded = applyChanges(input, [
      { index: 1, circuit: 'Junto' },
      { index: 2, circuit: 'Junto' },
    ]);
    const before = calculateDwelling(crowded);
    expect(before.issues.some((i) => i.severity === 'error')).toBe(true);

    const { changes } = reviewAnswer(
      '{"changes":[{"index":0,"circuit":"Nevera sola"}]}',
      crowded,
      before,
    );
    expect(changes[0].issues).toEqual([]);
  });

  it('ignores what the AI makes up', () => {
    const { changes } = review([
      { index: 9, circuit: 'X' },
      { index: '0', circuit: 'X' },
      { index: 1, circuit: 'A' },
      { index: 1, circuit: 'B' },
      { index: 2, circuit: '' },
      null,
      { index: 3, circuit: 'C'.repeat(500), reason: 7 },
    ]);
    expect(changes.map((c) => [c.index, c.circuit.length, c.reason])).toEqual([
      [1, 1, ''],
      [3, 60, ''],
    ]);
  });

  it('reads the JSON inside a code block, and rejects anything else', () => {
    const answer = '```json\n{"summary":"Nada","changes":[]}\n```';
    expect(reviewAnswer(answer, input, result)).toEqual({
      summary: 'Nada',
      changes: [],
    });
    expect(() => reviewAnswer('No puedo ayudar', input, result)).toThrow();
    expect(() => reviewAnswer('{"changes":"todos"}', input, result)).toThrow();
  });

  it('sends the equipment and the circuits, and nothing about the project', () => {
    const sent = JSON.parse(describeRun(input, result));
    expect(Object.keys(sent)).toEqual([
      'service',
      'equipment',
      'circuits',
      'problems',
    ]);
    expect(sent.equipment[2]).toMatchObject({ index: 2, name: 'Freidora' });
  });
});
