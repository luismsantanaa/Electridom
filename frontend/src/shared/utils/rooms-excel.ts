import type { CellValue, Row, Workbook, Worksheet } from 'exceljs';
import type { Consumption, Surface } from '@shared/types/calc.types';
import { CONSUMPTION_TYPES } from './demand-categories';

export interface RoomsData {
  surfaces: Surface[];
  consumptions: Consumption[];
}

/** Something in the file that was not loaded. */
export interface ExcelProblem {
  sheet: string;
  /** Row as Excel numbers it; missing when it is about the whole sheet. */
  row?: number;
  message: string;
}

export interface ExcelReading extends RoomsData {
  problems: ExcelProblem[];
}

const ROOMS_SHEET = 'Espacios';
const LOADS_SHEET = 'Consumos';
const ROOM_COLUMNS = ['Nombre', 'Área (m²)', 'Piso'];
const LOAD_COLUMNS = ['Nombre', 'Ambiente', 'Tipo', 'Watts'];
/** Rows with drop-down lists, also below what is already filled in. */
const LAST_ROW = 300;
const MIN_AREA_M2 = 0.1;
const MIN_POWER_W = 1;
const HEADER_COLOR = 'FFEA580C';

/** Text without accents, case or extra spaces, to compare what people write. */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** First word of a header, so that "Área", "area m2" and "Área (m²)" are the same. */
const headerKey = (text: string) => plain(text).split(/[^a-z]/)[0];

// The library is large and most visits do not need it
const newWorkbook = async (): Promise<Workbook> => {
  const { default: ExcelJS } = await import('exceljs');
  return new ExcelJS.Workbook();
};

function styleHeader(sheet: Worksheet, widths: number[]) {
  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_COLOR } };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

/** Excel file to fill in, with what is already on the form. */
export async function buildRoomsExcel({ surfaces, consumptions }: RoomsData): Promise<Blob> {
  const book = await newWorkbook();

  const rooms = book.addWorksheet(ROOMS_SHEET);
  rooms.addRow(ROOM_COLUMNS);
  surfaces.forEach((s) => rooms.addRow([s.name, s.area_m2 || null, s.level ?? 1]));
  styleHeader(rooms, [32, 14, 10]);

  const loads = book.addWorksheet(LOADS_SHEET);
  loads.addRow(LOAD_COLUMNS);
  const typeLabel = (type: Consumption['type']) =>
    CONSUMPTION_TYPES.find((option) => option.value === type)?.label ?? '';
  consumptions.forEach((c) =>
    loads.addRow([c.name, c.environment, typeLabel(c.type), c.power_w || null]),
  );
  styleHeader(loads, [32, 32, 20, 12]);
  const types = `"${CONSUMPTION_TYPES.map((option) => option.label).join(',')}"`;
  for (let row = 2; row <= LAST_ROW; row += 1) {
    loads.getCell(row, 2).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`${ROOMS_SHEET}!$A$2:$A$${LAST_ROW}`],
      showErrorMessage: true,
      errorTitle: 'Ambiente',
      error: 'Elige un nombre de la hoja Espacios.',
    };
    loads.getCell(row, 3).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [types],
      showErrorMessage: true,
      errorTitle: 'Tipo',
      error: 'Elige uno de la lista.',
    };
  }

  // The examples are apart: nobody has to delete them before loading the file
  const help = book.addWorksheet('Ayuda');
  help.addRows([
    ['Cómo llenar este archivo'],
    ['1. En la hoja Espacios escribe el nombre, el área en m² y el piso de cada ambiente.'],
    ['2. En la hoja Consumos escribe cada equipo, elige su ambiente y su tipo, y pon sus watts.'],
    ['3. Guarda el archivo y súbelo en la calculadora, en el paso Habitaciones.'],
    [],
    ['Ejemplo de Espacios'],
    ROOM_COLUMNS,
    ['Cocina', 10.2, 1],
    ['Dormitorio 1', 12.3, 2],
    [],
    ['Ejemplo de Consumos'],
    LOAD_COLUMNS,
    ['Nevera', 'Cocina', 'Electrodoméstico', 800],
    ['Aire acondicionado', 'Dormitorio 1', 'Climatización', 1100],
  ]);
  help.getColumn(1).width = 32;
  help.getColumn(2).width = 18;
  help.getColumn(3).width = 20;
  [1, 6, 7, 11, 12].forEach((row) => {
    help.getRow(row).font = { bold: true };
  });

  return new Blob([await book.xlsx.writeBuffer()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/** What a cell shows, whether it was typed, formatted or calculated. */
function cellText(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value).trim();
  if ('result' in value) return cellText(value.result as CellValue);
  if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
  if ('text' in value) return cellText(value.text as CellValue);
  return '';
}

/** A number as people write it, with point or comma. */
function cellNumber(value: CellValue): number | null {
  const text = cellText(value).replace(/\s/g, '').replace(',', '.');
  return text !== '' && Number.isFinite(Number(text)) ? Number(text) : null;
}

/** Rows with something written, with their cells found by the name of the column. */
function filledRows(
  book: Workbook,
  name: string,
  columns: string[],
  problems: ExcelProblem[],
): { row: number; cell: (column: string) => CellValue }[] {
  const sheet = book.worksheets.find((s) => plain(s.name) === plain(name));
  if (!sheet) {
    problems.push({ sheet: name, message: 'El archivo no tiene esta hoja.' });
    return [];
  }
  const places = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    const key = headerKey(cellText(cell.value));
    if (!places.has(key)) places.set(key, column);
  });
  const missing = columns.filter((column) => !places.has(headerKey(column)));
  if (missing.length) {
    problems.push({ sheet: name, row: 1, message: `Falta la columna ${missing.join(' y ')}.` });
    return [];
  }
  const rows: { row: number; cell: (column: string) => CellValue }[] = [];
  sheet.eachRow((row: Row, number: number) => {
    const cell = (column: string) => row.getCell(places.get(headerKey(column))!).value;
    if (number > 1 && columns.some((column) => cellText(cell(column)))) {
      rows.push({ row: number, cell });
    }
  });
  return rows;
}

/** Read a filled file. Rows with a problem are left out, and each one says why. */
export async function readRoomsExcel(data: ArrayBuffer): Promise<ExcelReading> {
  const book = await newWorkbook();
  await book.xlsx.load(data);
  const problems: ExcelProblem[] = [];

  const surfaces: Surface[] = [];
  const rooms = new Map<string, string>();
  /** Rooms with a problem of their own: their loads need no second warning. */
  const wrongRooms = new Set<string>();
  for (const { row, cell } of filledRows(book, ROOMS_SHEET, ROOM_COLUMNS, problems)) {
    const name = cellText(cell('Nombre'));
    const area = cellNumber(cell('Área (m²)'));
    const written = cellText(cell('Piso'));
    const level = cellNumber(cell('Piso'));
    const found: string[] = [];
    if (!name) found.push('falta el nombre');
    if (rooms.has(plain(name))) found.push(`el nombre «${name}» está repetido`);
    if (area === null || area < MIN_AREA_M2) found.push('el área debe ser un número mayor que 0');
    if (written && !Number.isInteger(level)) found.push('el piso debe ser un número entero');
    if (found.length) {
      problems.push({ sheet: ROOMS_SHEET, row, message: `${sentence(found)}.` });
      if (!rooms.has(plain(name))) wrongRooms.add(plain(name));
      continue;
    }
    rooms.set(plain(name), name);
    surfaces.push({ name, area_m2: area!, ...(level !== null && { level }) });
  }

  const consumptions: Consumption[] = [];
  for (const { row, cell } of filledRows(book, LOADS_SHEET, LOAD_COLUMNS, problems)) {
    const name = cellText(cell('Nombre'));
    const place = cellText(cell('Ambiente'));
    const environment = rooms.get(plain(place));
    const kind = plain(cellText(cell('Tipo')));
    const type = CONSUMPTION_TYPES.find((option) => plain(option.label) === kind)?.value;
    const power = cellNumber(cell('Watts'));
    const found: string[] = [];
    if (!name) found.push('falta el nombre');
    if (!place) found.push('falta el ambiente');
    else if (!environment) {
      found.push(
        wrongRooms.has(plain(place))
          ? `el ambiente «${place}» tiene un error en su hoja`
          : `el ambiente «${place}» no está en la hoja ${ROOMS_SHEET}`,
      );
    }
    if (!type) {
      found.push(`el tipo debe ser ${CONSUMPTION_TYPES.map((option) => option.label).join(', ')}`);
    }
    if (power === null || power < MIN_POWER_W) found.push('los watts deben ser 1 o más');
    if (found.length || !environment || !type || power === null) {
      problems.push({ sheet: LOADS_SHEET, row, message: `${sentence(found)}.` });
      continue;
    }
    consumptions.push({ name, environment, type, power_w: power });
  }
  return { surfaces, consumptions, problems };
}

function sentence(parts: string[]): string {
  const text = parts.join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
