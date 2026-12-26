import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildRoomsExcel, readRoomsExcel } from './rooms-excel';

type Cells = (string | number | null | object)[][];

async function file(sheets: Record<string, Cells>): Promise<ArrayBuffer> {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    book.addWorksheet(name).addRows(rows);
  }
  return (await book.xlsx.writeBuffer()) as unknown as ArrayBuffer;
}

const toBuffer = (blob: Blob) =>
  new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });

const ROOMS = ['Nombre', 'Área (m²)', 'Piso'];
const LOADS = ['Nombre', 'Ambiente', 'Tipo', 'Watts'];

describe('rooms excel', () => {
  it('reads back what it wrote', async () => {
    const data = {
      surfaces: [
        { name: 'Cocina', area_m2: 10.22, level: 1 },
        { name: 'Baño 1', area_m2: 4.2, level: 2 },
      ],
      consumptions: [
        { name: 'Nevera', environment: 'Cocina', type: 'electrodomestico' as const, power_w: 800 },
        { name: 'Extractor', environment: 'Baño 1', type: 'especial' as const, power_w: 60 },
      ],
    };
    const reading = await readRoomsExcel(await toBuffer(await buildRoomsExcel(data)));
    expect(reading).toEqual({ ...data, problems: [] });
  });

  it('offers the rooms and the types as lists, and loads none of the examples', async () => {
    const buffer = await toBuffer(await buildRoomsExcel({ surfaces: [], consumptions: [] }));
    expect(await readRoomsExcel(buffer)).toEqual({ surfaces: [], consumptions: [], problems: [] });

    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer);
    const loads = book.getWorksheet('Consumos')!;
    expect(loads.getCell('B2').dataValidation.formulae).toEqual(['Espacios!$A$2:$A$300']);
    expect(loads.getCell('C2').dataValidation.formulae[0]).toContain('Climatización');
  });

  it('accepts what people write: commas, accents, case, formulas and another order', async () => {
    const reading = await readRoomsExcel(
      await file({
        espacios: [
          ['Piso', 'Area', 'Nombre'],
          [2, '12,5', ' Baño   principal '],
          [null, { formula: '3*4', result: 12 }, 'Sala'],
        ],
        CONSUMOS: [LOADS, ['Secadora', 'bano principal', 'electrodomestico', '1200,5']],
      }),
    );
    expect(reading.problems).toEqual([]);
    expect(reading.surfaces).toEqual([
      { name: 'Baño   principal', area_m2: 12.5, level: 2 },
      { name: 'Sala', area_m2: 12 },
    ]);
    expect(reading.consumptions[0]).toMatchObject({
      environment: 'Baño   principal',
      type: 'electrodomestico',
      power_w: 1200.5,
    });
  });

  it('says the row of every problem and keeps the good ones', async () => {
    const reading = await readRoomsExcel(
      await file({
        Espacios: [ROOMS, ['Cocina', 10, 1], ['cocina', 8, 1], [], ['Sala', 'grande', 1], ['Patio', 5, 1.5]],
        Consumos: [
          LOADS,
          ['Nevera', 'Cocina', 'Electrodoméstico', 800],
          ['TV', 'Sala', 'Electrodoméstico', 120],
          ['Bomba', 'Azotea', 'Motor', 0],
          [null, 'Cocina', 'Iluminación', 60],
        ],
      }),
    );
    expect(reading.surfaces.map((s) => s.name)).toEqual(['Cocina']);
    expect(reading.consumptions.map((c) => c.name)).toEqual(['Nevera']);
    expect(reading.problems.map((p) => [p.sheet, p.row])).toEqual([
      ['Espacios', 3],
      ['Espacios', 5],
      ['Espacios', 6],
      ['Consumos', 3],
      ['Consumos', 4],
      ['Consumos', 5],
    ]);
    expect(reading.problems[3].message).toContain('tiene un error en su hoja');
    expect(reading.problems[4].message).toMatch(/«Azotea» no está.*tipo debe ser.*watts/);
  });

  it('explains a file with another shape', async () => {
    const reading = await readRoomsExcel(await file({ Espacios: [['name', 'value'], ['Sala', 9]] }));
    expect(reading.surfaces).toEqual([]);
    expect(reading.problems.map((p) => p.message)).toEqual([
      'Falta la columna Nombre y Área (m²) y Piso.',
      'El archivo no tiene esta hoja.',
    ]);
  });

  it('rejects what is not an Excel file', async () => {
    await expect(readRoomsExcel(new TextEncoder().encode('a,b').buffer)).rejects.toThrow();
  });
});
