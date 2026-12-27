import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildRoomsExcel, readRoomsExcel, type RoomsData } from './rooms-excel';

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
    const data: RoomsData = {
      rooms: [
        { name: 'Cocina', areaM2: 10.22, level: 1, kind: 'cocina', distanceM: 9.5 },
        { name: 'Baño 1', areaM2: 4.2, level: 2, kind: 'bano' },
      ],
      equipment: [
        { name: 'Nevera', room: 'Cocina', kind: 'kitchen', watts: 800, averageWatts: 60, hoursPerDay: 24 },
        { name: 'Calentador', room: 'Baño 1', kind: 'water_heater', watts: 4500, connection: '240', quantity: 2, circuit: 'Agua' },
      ],
    };
    const reading = await readRoomsExcel(await toBuffer(await buildRoomsExcel(data)));
    expect(reading).toEqual({ ...data, problems: [] });
  });

  it('offers rooms, kinds and connections as lists, and loads none of the examples', async () => {
    const buffer = await toBuffer(await buildRoomsExcel({ rooms: [], equipment: [] }));
    expect(await readRoomsExcel(buffer)).toEqual({ rooms: [], equipment: [], problems: [] });

    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer);
    const loads = book.getWorksheet('Consumos')!;
    expect(loads.getCell('B2').dataValidation.formulae).toEqual(['Espacios!$A$2:$A$300']);
    expect(loads.getCell('C2').dataValidation.formulae).toEqual(['Listas!$B$1:$B$12']);
    expect(book.getWorksheet('Listas')!.getCell('B9').value).toBe('Aire acondicionado');
    expect(book.getWorksheet('Listas')!.state).toBe('hidden');
  });

  it('still reads the files of the first template', async () => {
    const reading = await readRoomsExcel(
      await file({
        Espacios: [ROOMS, ['Cocina', 10, 1], ['Dormitorio', 12, 2], ['Marquesina', 30, 1]],
        Consumos: [
          LOADS,
          ['Nevera', 'Cocina', 'Electrodoméstico', 800],
          ['TV', 'Dormitorio', 'Electrodoméstico', 120],
          ['Plancha', 'Dormitorio', 'Tomacorriente', 1200],
          ['Aire', 'Dormitorio', 'Climatización', 1450],
          ['Luces', 'Dormitorio', 'Iluminación', 50],
          ['Bomba del agua', 'Marquesina', 'Especial', 1650],
          ['Lavadora', 'Marquesina', 'Electrodoméstico', 600],
        ],
      }),
    );
    expect(reading.problems).toEqual([]);
    expect(reading.rooms.map((r) => r.kind)).toEqual(['cocina', 'dormitorio', 'garaje']);
    expect(reading.equipment.map((e) => e.kind)).toEqual([
      'kitchen',
      'receptacle',
      'receptacle',
      'cooling',
      'lighting',
      'motor',
      'laundry',
    ]);
  });

  it('accepts what people write: commas, accents, case, formulas and another order', async () => {
    const reading = await readRoomsExcel(
      await file({
        espacios: [
          ['Piso', 'Area', 'Nombre'],
          [2, '12,5', ' Baño   principal '],
          [null, { formula: '3*4', result: 12 }, 'Sala'],
        ],
        CONSUMOS: [LOADS, ['Secador', 'bano principal', 'de ENCHUFAR', '1200,5']],
      }),
    );
    expect(reading.problems).toEqual([]);
    expect(reading.rooms).toEqual([
      { name: 'Baño   principal', areaM2: 12.5, level: 2, kind: 'bano' },
      { name: 'Sala', areaM2: 12, kind: 'sala' },
    ]);
    expect(reading.equipment[0]).toMatchObject({
      room: 'Baño   principal',
      kind: 'receptacle',
      watts: 1200.5,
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
    expect(reading.rooms.map((r) => r.name)).toEqual(['Cocina']);
    expect(reading.equipment.map((c) => c.name)).toEqual(['Nevera']);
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
    expect(reading.rooms).toEqual([]);
    expect(reading.problems.map((p) => p.message)).toEqual([
      'Falta la columna Nombre y Área (m²) y Piso.',
      'El archivo no tiene esta hoja.',
    ]);
  });

  it('rejects what is not an Excel file', async () => {
    await expect(readRoomsExcel(new TextEncoder().encode('a,b').buffer)).rejects.toThrow();
  });
});
