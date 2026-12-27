import { calculateDwelling } from '../engine/engine';
import { REFERENCE_DWELLINGS } from '../engine/reference-dwellings';
import type { DwellingInput } from '../engine/types';
import {
  billOfMaterials,
  conduitFor,
  type MaterialLine,
} from './bill-of-materials';
import { priceBill, referencePrice } from './prices';

const billOf = (input: DwellingInput) =>
  billOfMaterials(input, calculateDwelling(input)).lines;
const quantity = (lines: MaterialLine[], code: string) =>
  lines.find((l) => l.code === code)?.quantity ?? 0;

const flat: DwellingInput = {
  dwelling: 'apartment',
  service: '120/240',
  rooms: [
    { name: 'Sala', areaM2: 25, distanceM: 10 },
    { name: 'Baño', areaM2: 4, distanceM: 10 },
  ],
  equipment: [],
  feeder: { lengthM: 10 },
};

describe('bill of materials', () => {
  it('has one breaker per circuit, with the protections it needs', () => {
    const result = calculateDwelling(flat);
    const { lines } = billOfMaterials(flat, result);
    const breakers = lines.filter(
      (l) => l.code.startsWith('breaker-') && l.code !== 'breaker-60-2p-main',
    );
    expect(breakers.reduce((t, l) => t + l.quantity, 0)).toBe(
      result.circuits.length,
    );
    expect(quantity(lines, 'breaker-15-1p-afci')).toBe(1);
    // The bathroom asks only for GFCI
    expect(quantity(lines, 'breaker-20-1p-gfci')).toBe(1);
    expect(quantity(lines, 'breaker-60-2p-main')).toBe(1);
  });

  it('counts lights, switches and outlets by room', () => {
    const lines = billOf(flat);
    // 25 m²: three lights of 12 m²; the bathroom, one
    expect(quantity(lines, 'light')).toBe(4);
    expect(quantity(lines, 'switch')).toBe(2);
    // 4 × √25 = 20 m of wall / 3.6 = 6 outlets; the bathroom, one
    expect(quantity(lines, 'receptacle-15a')).toBe(7);
    expect(quantity(lines, 'box-octagonal')).toBe(4);
    expect(quantity(lines, 'box-2x4')).toBe(9);
  });

  it('measures the cable of a dedicated circuit', () => {
    const extra = (input: DwellingInput) => billOf(input);
    const air: DwellingInput = {
      ...flat,
      equipment: [
        {
          name: 'Aire',
          room: 'Sala',
          kind: 'cooling',
          watts: 1000,
          connection: '240',
        },
      ],
    };
    const added =
      quantity(extra(air), 'cable-14') - quantity(extra(flat), 'cable-14');
    // 10 m × (two phases + ground), no neutral, 10 % more: 108.3 feet
    expect(added).toBeGreaterThanOrEqual(100);
    expect(added).toBeLessThanOrEqual(120);
    expect(quantity(extra(air), 'disconnect')).toBe(1);
  });

  it('adds the neutral to a range', () => {
    const range = (kind: 'cooking' | 'heating'): DwellingInput => ({
      ...flat,
      equipment: [
        { name: 'Equipo', room: 'Sala', kind, watts: 8000, connection: '240' },
      ],
    });
    const cable = (input: DwellingInput) => {
      const circuit = calculateDwelling(input).circuits.find(
        (c) => c.poles === 2,
      )!;
      const base = calculateDwelling(flat);
      expect(base.circuits.some((c) => c.poles === 2)).toBe(false);
      return quantity(billOf(input), `cable-${circuit.conductor.size}`);
    };
    expect(cable(range('cooking'))).toBeGreaterThan(0);
    expect(quantity(billOf(range('cooking')), 'receptacle-240')).toBe(1);
    expect(quantity(billOf(range('heating')), 'receptacle-240')).toBe(0);
  });

  it('picks the conduit by its fill (Chapter 9)', () => {
    expect(conduitFor(['14', '14', '14'])).toBe('1/2');
    expect(conduitFor(['10', '10', '10'])).toBe('1/2');
    expect(conduitFor(['6', '6', '6', '10'])).toBe('3/4');
    expect(conduitFor(['4', '4', '4', '8'])).toBe('1');
    expect(conduitFor(Array(4).fill('750'))).toBe('4');
    expect(conduitFor(Array(8).fill('750'))).toBeNull();
  });

  it.each(REFERENCE_DWELLINGS.map((d) => [d.name, d.input] as const))(
    'has whole, positive quantities and no repeated line: %s',
    (_, input) => {
      const lines = billOf(input);
      expect(new Set(lines.map((l) => l.code)).size).toBe(lines.length);
      for (const line of lines) {
        expect(Number.isInteger(line.quantity)).toBe(true);
        expect(line.quantity).toBeGreaterThan(0);
      }
      expect(lines.some((l) => l.code.startsWith('panel-'))).toBe(true);
      expect(quantity(lines, 'ground-rod')).toBe(2);
    },
  );
});

describe('prices', () => {
  const line = (code: string, amount: number): MaterialLine => ({
    code,
    group: 'Cables',
    name: code,
    quantity: amount,
    unit: 'pie',
  });

  it('adds up a range, and says what has no price', () => {
    const { low, high } = referencePrice('cable-12')!;
    const priced = priceBill([line('cable-12', 100), line('panel-24', 1)], {});
    expect(priced).toMatchObject({
      low: low * 100,
      high: high * 100,
      missing: 1,
    });
    expect(priced.lines[1]).toMatchObject({ low: null, high: null });
  });

  it('uses the price of the user instead', () => {
    const priced = priceBill([line('cable-12', 100), line('panel-24', 1)], {
      'cable-12': 15,
      'panel-24': 6000,
    });
    expect(priced).toMatchObject({ low: 7500, high: 7500, missing: 0 });
  });
});
