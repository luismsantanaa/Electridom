import { types } from 'pg';
import './pg-types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { prepareValue } = require('pg/lib/utils');

const parse = types.getTypeParser(types.builtins.TIMESTAMP) as (
  value: string,
) => Date;

describe('pg-types', () => {
  const originalTz = process.env.TZ;

  // Un servidor en República Dominicana (UTC-4)
  beforeAll(() => {
    process.env.TZ = 'America/Santo_Domingo';
  });

  afterAll(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it('lee las columnas NUMERIC como número', () => {
    expect(types.getTypeParser(types.builtins.NUMERIC)('10.00')).toBe(10);
  });

  it('lee las columnas TIMESTAMP como UTC, igual que las guarda la base de datos', () => {
    expect(new Date().getTimezoneOffset()).toBe(240);
    expect(parse('2026-12-27 01:00:54.35922').toISOString()).toBe(
      '2026-12-27T01:00:54.359Z',
    );
  });

  it('conserva los valores infinitos', () => {
    expect(parse('infinity')).toBe(Infinity);
  });

  it('escribe las fechas en UTC para que se lean iguales', () => {
    const date = new Date('2026-12-27T01:00:54.359Z');
    const written: string = prepareValue(date);

    expect(written).toBe('2026-12-27T01:00:54.359+00:00');
    // PostgreSQL descarta el desfase al guardar en TIMESTAMP
    expect(parse(written.slice(0, 23).replace('T', ' '))).toEqual(date);
  });
});
