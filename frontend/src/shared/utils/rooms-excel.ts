import type { CellValue, Row, Workbook, Worksheet } from 'exceljs';
import type { Connection, Equipment, EquipmentKind, Room, RoomKind } from '@shared/types/dwelling.types';
import {
  CONNECTION_LABELS,
  EQUIPMENT_LABELS,
  inferRoomKind,
  options,
  ROOM_LABELS,
} from './dwelling-labels';

export interface RoomsData {
  rooms: Room[];
  equipment: Equipment[];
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
/** Columns a file may leave out: the first templates did not have them. */
const ROOM_EXTRAS = ['Tipo', 'Distancia al panel (m)'];
const LOAD_EXTRAS = ['Cantidad', 'Conexión', 'Real (W)', 'Horas por día', 'Circuito'];
const ROOM_KINDS = options(ROOM_LABELS);
const EQUIPMENT_KINDS = options(EQUIPMENT_LABELS);
const CONNECTIONS = options(CONNECTION_LABELS);
/** Rows with drop-down lists, also below what is already filled in. */
const LAST_ROW = 300;
const MIN_AREA_M2 = 0.1;
const MIN_POWER_W = 1;
const LISTS_SHEET = 'Listas';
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

type Choice = { sheet: Worksheet; column: number; formula: string; title: string; error: string };

/** Drop-down list on every row, also below what is already filled in. */
function offer({ sheet, column, formula, title, error }: Choice) {
  for (let row = 2; row <= LAST_ROW; row += 1) {
    sheet.getCell(row, column).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [formula],
      showErrorMessage: true,
      errorTitle: title,
      error,
    };
  }
}

/** Excel file to fill in, with what is already on the form. */
export async function buildRoomsExcel({ rooms, equipment }: RoomsData): Promise<Blob> {
  const book = await newWorkbook();

  const roomSheet = book.addWorksheet(ROOMS_SHEET);
  roomSheet.addRow([...ROOM_COLUMNS, ...ROOM_EXTRAS]);
  rooms.forEach((r) =>
    roomSheet.addRow([
      r.name,
      r.areaM2 || null,
      r.level ?? 1,
      ROOM_LABELS[r.kind ?? inferRoomKind(r.name)],
      r.distanceM ?? null,
    ]),
  );
  styleHeader(roomSheet, [32, 14, 10, 20, 24]);

  const loads = book.addWorksheet(LOADS_SHEET);
  loads.addRow([...LOAD_COLUMNS, ...LOAD_EXTRAS]);
  equipment.forEach((e) =>
    loads.addRow([
      e.name,
      e.room,
      EQUIPMENT_LABELS[e.kind],
      e.watts || null,
      e.quantity ?? 1,
      CONNECTION_LABELS[e.connection ?? '120'],
      e.averageWatts ?? null,
      e.hoursPerDay ?? null,
      e.circuit ?? null,
    ]),
  );
  styleHeader(loads, [32, 32, 22, 12, 12, 14, 12, 16, 22]);

  // Excel limits a list written in place to 255 characters, so long ones live in a sheet
  const lists = book.addWorksheet(LISTS_SHEET);
  const column = (index: number, values: string[]) => {
    values.forEach((value, row) => {
      lists.getCell(row + 1, index).value = value;
    });
    const letter = String.fromCharCode(64 + index);
    return `${LISTS_SHEET}!$${letter}$1:$${letter}$${values.length}`;
  };
  const labels = (list: { label: string }[]) => list.map((option) => option.label);
  const pick = 'Elige uno de la lista.';
  offer({ sheet: roomSheet, column: 4, formula: column(1, labels(ROOM_KINDS)), title: 'Tipo', error: pick });
  offer({
    sheet: loads,
    column: 2,
    formula: `${ROOMS_SHEET}!$A$2:$A$${LAST_ROW}`,
    title: 'Ambiente',
    error: 'Elige un nombre de la hoja Espacios.',
  });
  offer({ sheet: loads, column: 3, formula: column(2, labels(EQUIPMENT_KINDS)), title: 'Tipo', error: pick });
  offer({ sheet: loads, column: 6, formula: column(3, labels(CONNECTIONS)), title: 'Conexión', error: pick });
  lists.state = 'hidden';

  // The examples are apart: nobody has to delete them before loading the file
  const help = book.addWorksheet('Ayuda');
  help.addRows([
    ['Cómo llenar este archivo'],
    ['1. En la hoja Espacios escribe el nombre, el área en m² y el piso de cada ambiente.'],
    ['2. En la hoja Consumos escribe cada equipo, elige su ambiente y su tipo, y pon los watts de su placa.'],
    ['3. Guarda el archivo y súbelo en la calculadora.'],
    ['Lo demás es opcional. «Real (W)» y «Horas por día» solo sirven para estimar la energía.'],
    ['Los equipos con el mismo nombre en «Circuito» van juntos; si lo dejas vacío, los reparte el programa.'],
    [],
    ['Ejemplo de Espacios'],
    [...ROOM_COLUMNS, ...ROOM_EXTRAS],
    ['Cocina', 10.2, 1, 'Cocina', 8],
    ['Dormitorio 1', 12.3, 2, 'Dormitorio', 15],
    [],
    ['Ejemplo de Consumos'],
    [...LOAD_COLUMNS, ...LOAD_EXTRAS],
    ['Nevera', 'Cocina', 'De cocina', 600, 1, '120 V', 60, 24],
    ['Aire de 12,000 BTU', 'Dormitorio 1', 'Aire acondicionado', 1450, 1, '240 V', 750, 8],
  ]);
  help.getColumn(1).width = 32;
  help.getColumn(2).width = 18;
  help.getColumn(3).width = 22;
  [1, 8, 9, 13, 14].forEach((row) => {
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
    const cell = (column: string) => {
      const place = places.get(headerKey(column));
      return place ? row.getCell(place).value : null;
    };
    if (number > 1 && columns.some((column) => cellText(cell(column)))) {
      rows.push({ row: number, cell });
    }
  });
  return rows;
}

/** Types of the first templates, for the files people already filled in. */
function oldKind(label: string, name: string, room: RoomKind): EquipmentKind | undefined {
  const inKitchen = room === 'cocina' || room === 'comedor';
  if (label === 'electrodomestico') {
    if (/lavadora|secadora/.test(plain(name))) return 'laundry';
    return inKitchen ? 'kitchen' : 'receptacle';
  }
  if (label === 'tomacorriente') return inKitchen ? 'kitchen' : 'receptacle';
  if (label === 'climatizacion') return 'cooling';
  if (label === 'especial') return /bomba|motor/.test(plain(name)) ? 'motor' : 'fixed';
  return undefined;
}

const find = <T extends string>(list: { value: T; label: string }[], text: string) =>
  list.find((option) => plain(option.label) === plain(text))?.value;

/** Read a filled file. Rows with a problem are left out, and each one says why. */
export async function readRoomsExcel(data: ArrayBuffer): Promise<ExcelReading> {
  const book = await newWorkbook();
  await book.xlsx.load(data);
  const problems: ExcelProblem[] = [];

  const rooms: Room[] = [];
  const byName = new Map<string, Room>();
  /** Rooms with a problem of their own: their loads need no second warning. */
  const wrongRooms = new Set<string>();
  for (const { row, cell } of filledRows(book, ROOMS_SHEET, ROOM_COLUMNS, problems)) {
    const name = cellText(cell('Nombre'));
    const area = cellNumber(cell('Área (m²)'));
    const level = cellNumber(cell('Piso'));
    const kindText = cellText(cell('Tipo'));
    const kind = find(ROOM_KINDS, kindText);
    const distance = cellNumber(cell('Distancia al panel (m)'));
    const found: string[] = [];
    if (!name) found.push('falta el nombre');
    if (byName.has(plain(name))) found.push(`el nombre «${name}» está repetido`);
    if (area === null || area < MIN_AREA_M2) found.push('el área debe ser un número mayor que 0');
    if (cellText(cell('Piso')) && !Number.isInteger(level)) {
      found.push('el piso debe ser un número entero');
    }
    if (kindText && !kind) found.push('el tipo debe ser uno de la lista');
    if (cellText(cell('Distancia al panel (m)')) && !(distance && distance >= 1)) {
      found.push('la distancia debe ser de 1 m o más');
    }
    if (found.length) {
      problems.push({ sheet: ROOMS_SHEET, row, message: `${sentence(found)}.` });
      if (!byName.has(plain(name))) wrongRooms.add(plain(name));
      continue;
    }
    const room: Room = {
      name,
      areaM2: area!,
      kind: kind ?? inferRoomKind(name),
      ...(level !== null && { level }),
      ...(distance !== null && { distanceM: distance }),
    };
    byName.set(plain(name), room);
    rooms.push(room);
  }

  const equipment: Equipment[] = [];
  for (const { row, cell } of filledRows(book, LOADS_SHEET, LOAD_COLUMNS, problems)) {
    const name = cellText(cell('Nombre'));
    const place = cellText(cell('Ambiente'));
    const room = byName.get(plain(place));
    const kindText = cellText(cell('Tipo'));
    const kind =
      find(EQUIPMENT_KINDS, kindText) ?? (room && oldKind(plain(kindText), name, room.kind!));
    const watts = cellNumber(cell('Watts'));
    const connectionText = cellText(cell('Conexión'));
    const connection: Connection | undefined = find(CONNECTIONS, connectionText);
    const optional = (column: string, valid: (n: number) => boolean, message: string) => {
      const value = cellNumber(cell(column));
      if (cellText(cell(column)) && (value === null || !valid(value))) found.push(message);
      return value ?? undefined;
    };
    const found: string[] = [];
    if (!name) found.push('falta el nombre');
    if (!place) found.push('falta el ambiente');
    else if (!room) {
      found.push(
        wrongRooms.has(plain(place))
          ? `el ambiente «${place}» tiene un error en su hoja`
          : `el ambiente «${place}» no está en la hoja ${ROOMS_SHEET}`,
      );
    }
    if (!kind && (room || !find(EQUIPMENT_KINDS, kindText))) {
      found.push('el tipo debe ser uno de la lista');
    }
    if (watts === null || watts < MIN_POWER_W) found.push('los watts deben ser 1 o más');
    if (connectionText && !connection) found.push('la conexión debe ser una de la lista');
    const quantity = optional(
      'Cantidad',
      (n) => Number.isInteger(n) && n >= 1 && n <= 200,
      'la cantidad debe ser un número entero',
    );
    const averageWatts = optional('Real (W)', (n) => n >= 0, 'el consumo real debe ser un número');
    const hoursPerDay = optional(
      'Horas por día',
      (n) => n >= 0 && n <= 24,
      'las horas por día deben estar entre 0 y 24',
    );
    if (found.length || !room || !kind || watts === null) {
      problems.push({ sheet: LOADS_SHEET, row, message: `${sentence(found)}.` });
      continue;
    }
    const circuit = cellText(cell('Circuito'));
    equipment.push({
      name,
      room: room.name,
      kind,
      watts,
      ...(quantity && quantity > 1 && { quantity }),
      ...(connection && connection !== '120' && { connection }),
      ...(averageWatts !== undefined && { averageWatts }),
      ...(hoursPerDay !== undefined && { hoursPerDay }),
      ...(circuit && { circuit }),
    });
  }
  return { rooms, equipment, problems };
}

function sentence(parts: string[]): string {
  const text = parts.join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
