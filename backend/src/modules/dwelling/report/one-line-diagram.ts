import type { Circuit, DwellingResult, Service } from '../engine/types';

const PER_ROW = 12;
const COLUMN = 92;
const MARGIN = 40;
const HEADER = 250;
const ROW = 300;
const INK = '#1f2937';

export const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

const text = (
  x: number,
  y: number,
  value: string,
  { size = 10, weight = 400, anchor = 'middle', extra = '' } = {},
) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${INK}" ${extra}>${escapeXml(value)}</text>`;

const wire = (x1: number, y1: number, x2: number, y2: number, width = 1.5) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="${width}"/>`;

/** Breaker as in IEC 60617: an open contact with a cross. */
const breaker = (x: number, y: number) =>
  [
    wire(x - 4, y - 4, x + 4, y + 4),
    wire(x - 4, y + 4, x + 4, y - 4),
    wire(x, y + 24, x - 10, y + 4),
  ].join('');

const shorten = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

const WIRES: Record<Service, string> = {
  '120': '1 fase + N + T',
  '120/240': '2 fases + N + T',
  '120/208': '3 fases + N + T',
};

const sizeLabel = (size: string) =>
  Number(size) >= 250 ? `${size} kcmil` : `${size} AWG`;

function branch(circuit: Circuit, x: number, top: number): string {
  const tags = [circuit.gfci && 'GFCI', circuit.afci && 'AFCI'].filter(Boolean);
  const label = top + 122;
  return [
    `<g data-circuit="${circuit.id}">`,
    wire(x, top, x, top + 20),
    breaker(x, top + 20),
    wire(x, top + 44, x, top + 104),
    // One stroke per phase conductor
    ...Array.from({ length: circuit.poles }, (_, i) =>
      wire(x - 5, top + 60 + i * 5, x + 5, top + 55 + i * 5, 1),
    ),
    text(x + 9, top + 30, `${circuit.breaker} A`, {
      size: 11,
      weight: 700,
      anchor: 'start',
    }),
    text(x + 9, top + 43, `${circuit.poles}P ${circuit.phases.join('')}`, {
      size: 9,
      anchor: 'start',
    }),
    text(x + 9, top + 68, sizeLabel(circuit.conductor.size), {
      size: 9,
      anchor: 'start',
    }),
    text(x + 9, top + 80, `T ${circuit.ground}`, { size: 9, anchor: 'start' }),
    tags.length
      ? `<rect x="${x + 7}" y="${top + 86}" width="${tags.length * 28 + 2}" height="13" rx="2" fill="#fef3c7" stroke="#d97706" stroke-width="0.7"/>${text(x + 8 + tags.length * 14, top + 96, tags.join(' '), { size: 8, weight: 700 })}`
      : '',
    `<circle cx="${x}" cy="${top + 108}" r="4" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
    text(x, label + 4, circuit.id, { size: 11, weight: 700 }),
    text(0, 0, shorten(circuit.name, 26), {
      size: 9,
      anchor: 'start',
      extra: `transform="translate(${x - 3} ${label + 14}) rotate(90)"`,
    }),
    text(
      0,
      0,
      `${Math.round(circuit.va).toLocaleString('en-US')} VA · ${circuit.lengthM.toFixed(0)} m`,
      {
        size: 9,
        anchor: 'start',
        extra: `transform="translate(${x + 9} ${label + 14}) rotate(90)"`,
      },
    ),
    '</g>',
  ].join('');
}

/** One-line diagram of the panel, from the same circuits as the rest of the results. */
export function oneLineDiagram(
  title: string,
  service: Service,
  result: DwellingResult,
): string {
  const { circuits, feeder, grounding, demand } = result;
  const columns = Math.min(PER_ROW, Math.max(circuits.length, 6));
  const rows = Math.max(1, Math.ceil(circuits.length / PER_ROW));
  const width = columns * COLUMN + MARGIN * 2;
  const height = HEADER + rows * ROW + 20;
  const x = MARGIN + 60;
  const parts: string[] = [];

  parts.push(
    text(MARGIN, 28, shorten(title, 60), {
      size: 16,
      weight: 700,
      anchor: 'start',
    }),
    text(
      MARGIN,
      46,
      `Diagrama unifilar · Servicio ${service} V · ${WIRES[service]} · ${result.basis.edition}`,
      { size: 10, anchor: 'start' },
    ),
    // Service and meter
    text(x, 70, 'Acometida', { size: 10 }),
    wire(x, 76, x, 92),
    `<circle cx="${x}" cy="107" r="15" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
    text(x, 111, 'kWh', { size: 9, weight: 700 }),
    wire(x, 122, x, 146),
    breaker(x, 146),
    text(x + 14, 156, `Principal ${feeder.mainBreaker} A ${feeder.poles}P`, {
      size: 12,
      weight: 700,
      anchor: 'start',
    }),
    wire(x, 170, x, HEADER),
    text(
      x + 14,
      190,
      `Alimentador ${sizeLabel(feeder.conductor.size)} ${feeder.conductor.material} · N ${feeder.neutral} · T ${feeder.ground} · ${feeder.lengthM} m`,
      { size: 10, anchor: 'start' },
    ),
    text(
      x + 14,
      205,
      `Demanda ${Math.round(demand.demandVA).toLocaleString('en-US')} VA · ${demand.amps} A · caída ${feeder.dropPct} %`,
      { size: 10, anchor: 'start' },
    ),
    // Grounding electrode
    wire(x, 222, x - 45, 222),
    wire(x - 45, 222, x - 45, 232),
    wire(x - 55, 232, x - 35, 232),
    wire(x - 51, 236, x - 39, 236),
    wire(x - 47, 240, x - 43, 240),
    text(
      x + 14,
      226,
      `Electrodo: ${grounding.rods} varillas, ${sizeLabel(grounding.electrodeConductor)} Cu`,
      { size: 10, anchor: 'start' },
    ),
  );

  for (let row = 0; row < rows; row++) {
    const top = HEADER + row * ROW;
    const inRow = circuits.slice(row * PER_ROW, (row + 1) * PER_ROW);
    parts.push(wire(MARGIN, top, width - MARGIN, top, 4));
    if (row > 0) {
      // The bus continues from the row above
      parts.push(wire(MARGIN, top - ROW, MARGIN, top, 4));
    }
    inRow.forEach((circuit, index) =>
      parts.push(branch(circuit, MARGIN + 24 + index * COLUMN, top)),
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Arial, Helvetica, sans-serif" role="img" aria-label="${escapeXml(`Diagrama unifilar de ${title}`)}"><rect width="100%" height="100%" fill="#ffffff"/>${parts.join('')}</svg>`;
}
