import { Injectable, OnModuleDestroy } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { Workbook } from 'exceljs';
import type { ReportFormat } from '../dtos/dwelling-input.dto';
import type { DwellingInput, DwellingResult } from '../engine/types';
import type { Materials } from '../materials/materials.service';
import {
  CIRCUIT_LABELS,
  EQUIPMENT_LABELS,
  ROOM_LABELS,
  SEVERITY_LABELS,
} from './labels';
import { escapeXml, oneLineDiagram } from './one-line-diagram';

export interface ReportSource {
  title: string;
  /** Version, date or whatever tells this report from another. */
  subtitle?: string;
  input: DwellingInput;
  result: DwellingResult;
  materials: Materials;
}

type Cell = string | number;

interface Table {
  title: string;
  headers: string[];
  rows: Cell[][];
}

const number = (value: number, digits = 0) =>
  value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const awg = (size: string) =>
  Number(size) >= 250 ? `${size} kcmil` : `${size} AWG`;

/** The same tables feed the PDF and the workbook, so both always agree. */
export function reportTables({
  input,
  result,
  materials,
}: ReportSource): Table[] {
  const { demand, feeder, grounding } = result;
  return [
    {
      title: 'Resumen',
      headers: ['Dato', 'Valor'],
      rows: [
        ['Vivienda', input.dwelling === 'house' ? 'Casa' : 'Apartamento'],
        ['Servicio', `${input.service} V`],
        [
          'Área total (m²)',
          input.rooms.reduce((t, r) => t + r.areaM2, 0).toFixed(2),
        ],
        ['Demanda (VA)', Math.round(demand.demandVA)],
        ['Corriente de demanda (A)', demand.amps],
        ['Breaker principal', `${feeder.mainBreaker} A ${feeder.poles}P`],
        [
          'Alimentador',
          `${awg(feeder.conductor.size)} ${feeder.conductor.material}, neutro ${feeder.neutral}, tierra ${feeder.ground}`,
        ],
        ['Longitud del alimentador (m)', feeder.lengthM],
        ['Caída de tensión total (%)', feeder.totalDropPct],
        [
          'Electrodo de tierra',
          `${grounding.rods} varillas, ${awg(grounding.electrodeConductor)} Cu`,
        ],
        ['Diferencia entre fases (%)', result.imbalancePct],
        ...(result.energyKWhMonth === null
          ? []
          : [
              [
                'Energía estimada (kWh al mes)',
                result.energyKWhMonth,
              ] as Cell[],
            ]),
        [
          'Norma y motor',
          `${result.basis.edition}, versión ${result.basis.engine}`,
        ],
      ],
    },
    {
      title: 'Revisión',
      headers: ['Tipo', 'Observación', 'Artículo'],
      rows: result.issues.map((i) => [
        SEVERITY_LABELS[i.severity],
        i.message,
        i.article ?? '',
      ]),
    },
    {
      title: 'Demanda',
      headers: [
        'Concepto',
        'Conectada (VA)',
        'Factor',
        'Demanda (VA)',
        'Artículo',
      ],
      rows: demand.lines.map((l) => [
        l.concept,
        Math.round(l.connectedVA),
        l.factor,
        Math.round(l.demandVA),
        l.article,
      ]),
    },
    {
      title: 'Circuitos',
      headers: [
        'No.',
        'Circuito',
        'Tipo',
        'Fases',
        'Carga (VA)',
        'Corriente (A)',
        'Breaker',
        'Cable',
        'Tierra',
        'Longitud (m)',
        'Caída (%)',
        'Protección',
      ],
      rows: result.circuits.map((c) => [
        c.id,
        c.name,
        CIRCUIT_LABELS[c.kind],
        c.phases.join(''),
        Math.round(c.va),
        c.amps,
        `${c.breaker} A ${c.poles}P`,
        `${awg(c.conductor.size)} ${c.conductor.material}`,
        awg(c.ground),
        c.lengthM,
        c.dropPct,
        [c.gfci && 'GFCI', c.afci && 'AFCI'].filter(Boolean).join(' + ') || '—',
      ]),
    },
    {
      title: 'Cargas por circuito',
      headers: ['Circuito', 'Carga', 'Espacio', 'VA'],
      rows: result.circuits.flatMap((c) =>
        c.loads.map((l) => [c.id, l.name, l.room, Math.round(l.va)]),
      ),
    },
    {
      title: 'Espacios',
      headers: [
        'Espacio',
        'Tipo',
        'Piso',
        'Área (m²)',
        'Iluminación (VA)',
        'Equipos (VA)',
      ],
      rows: result.rooms.map((r) => [
        r.room,
        ROOM_LABELS[r.kind],
        r.level,
        r.areaM2,
        Math.round(r.lightingVA),
        Math.round(r.equipmentVA),
      ]),
    },
    {
      title: 'Equipos',
      headers: [
        'Equipo',
        'Espacio',
        'Tipo',
        'Cantidad',
        'Placa (W)',
        'Conexión',
      ],
      rows: input.equipment.map((e) => [
        e.name,
        e.room,
        EQUIPMENT_LABELS[e.kind],
        e.quantity ?? 1,
        e.watts,
        e.connection === 'three_phase'
          ? 'Trifásica'
          : `${e.connection ?? '120'} V`,
      ]),
    },
    materialsTable(materials),
    {
      title: 'Notas de materiales',
      headers: ['Nota'],
      rows: [
        ...materials.assumptions.map((text) => [text]),
        [
          `Precios de referencia publicados el ${materials.pricesReadOn} por ${materials.priceSources.join(', ')}. Pueden cambiar.`,
        ],
        ...(materials.missing
          ? [
              [
                `El total no incluye ${materials.missing} materiales sin precio.`,
              ],
            ]
          : []),
      ],
    },
  ];
}

const NO_PRICE = 'Sin precio';

function materialsTable({ lines, low, high }: Materials): Table {
  const money = (value: number) => Math.round(value * 100) / 100;
  return {
    title: 'Materiales',
    headers: [
      'Grupo',
      'Material',
      'Cantidad',
      'Unidad',
      'Precio desde (RD$)',
      'Precio hasta (RD$)',
      'Subtotal desde (RD$)',
      'Subtotal hasta (RD$)',
    ],
    rows: [
      ...lines.map((l) => [
        l.group,
        l.name,
        l.quantity,
        l.unit,
        l.low ?? NO_PRICE,
        l.high ?? NO_PRICE,
        l.low === null ? NO_PRICE : money(l.low * l.quantity),
        l.high === null ? NO_PRICE : money(l.high * l.quantity),
      ]),
      ['Total', '', '', '', '', '', low, high],
    ],
  };
}

const STYLE = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1f2937; font-size: 10px; margin: 0; }
  h1 { font-size: 20px; margin: 0; }
  .subtitle { color: #4b5563; margin: 4px 0 14px; }
  h2 { font-size: 13px; margin: 18px 0 6px; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { text-align: left; border-bottom: 1.5px solid #1f2937; padding: 4px 6px; }
  td { border-bottom: 0.5px solid #d1d5db; padding: 4px 6px; vertical-align: top; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
  .diagram { break-before: page; }
  .diagram svg { width: 100%; height: auto; max-height: 180mm; }
  .notice { border: 1px solid #d97706; background: #fffbeb; padding: 8px 10px; border-radius: 4px; }
`;

function tableHtml({ title, headers, rows }: Table): string {
  const numeric = headers.map(
    (_, i) =>
      rows.length > 0 &&
      rows.some((row) => typeof row[i] === 'number') &&
      rows.every(
        (row) => typeof row[i] === 'number' || ['', NO_PRICE].includes(row[i]),
      ),
  );
  const cell = (value: Cell, index: number) =>
    `<td class="${numeric[index] ? 'n' : ''}">${typeof value === 'number' ? number(value, Number.isInteger(value) ? 0 : 2) : escapeXml(value)}</td>`;
  return `<h2>${escapeXml(title)}</h2><table><thead><tr>${headers
    .map((h, i) => `<th class="${numeric[i] ? 'n' : ''}">${escapeXml(h)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map(cell).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

export function reportHtml(source: ReportSource): string {
  const [summary, review, ...rest] = reportTables(source);
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${escapeXml(source.title)}</title><style>${STYLE}</style></head><body>
    <h1>${escapeXml(source.title)}</h1>
    <p class="subtitle">Memoria de cálculo eléctrico${source.subtitle ? ` · ${escapeXml(source.subtitle)}` : ''}</p>
    <p class="notice">Documento preliminar. Un ingeniero electricista debe revisarlo y firmarlo antes de construir.</p>
    ${tableHtml(summary)}${tableHtml(review)}
    <div class="diagram">${oneLineDiagram(source.title, source.input.service, source.result)}</div>
    ${rest.map(tableHtml).join('')}
  </body></html>`;
}

@Injectable()
export class ReportService implements OnModuleDestroy {
  private browser: Promise<puppeteer.Browser> | null = null;

  async create(
    source: ReportSource,
    format: ReportFormat,
  ): Promise<{ data: Buffer; type: string; filename: string }> {
    const name =
      source.title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase() || 'reporte';
    return format === 'pdf'
      ? {
          data: await this.pdf(source),
          type: 'application/pdf',
          filename: `${name}.pdf`,
        }
      : {
          data: await this.workbook(source),
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          filename: `${name}.xlsx`,
        };
  }

  private async workbook(source: ReportSource): Promise<Buffer> {
    const book = new Workbook();
    for (const { title, headers, rows } of reportTables(source)) {
      const sheet = book.addWorksheet(title, {
        views: [{ state: 'frozen', ySplit: 1 }],
      });
      sheet.addRow(headers).font = { bold: true };
      sheet.addRows(rows);
      headers.forEach((header, index) => {
        const longest = Math.max(
          header.length,
          ...rows.map((row) => String(row[index]).length),
        );
        sheet.getColumn(index + 1).width = Math.min(60, longest + 2);
      });
    }
    return Buffer.from(await book.xlsx.writeBuffer());
  }

  private async pdf(source: ReportSource): Promise<Buffer> {
    const page = await (await this.openBrowser()).newPage();
    try {
      await page.setJavaScriptEnabled(false);
      await page.setContent(reportHtml(source), { waitUntil: 'load' });
      return Buffer.from(
        await page.pdf({
          format: 'A4',
          landscape: true,
          printBackground: true,
          margin: { top: '12mm', bottom: '14mm', left: '12mm', right: '12mm' },
          displayHeaderFooter: true,
          headerTemplate: '<span></span>',
          footerTemplate:
            '<div style="font-size:8px;width:100%;text-align:center;color:#6b7280">Página <span class="pageNumber"></span> de <span class="totalPages"></span></div>',
        }),
      );
    } finally {
      await page.close();
    }
  }

  private async openBrowser(): Promise<puppeteer.Browser> {
    const current = await this.browser?.catch(() => null);
    if (!current?.connected) {
      this.browser = puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          // /dev/shm is only 64 MB in Docker and the browser would crash
          '--disable-dev-shm-usage',
        ],
      });
    }
    return this.browser!;
  }

  async onModuleDestroy(): Promise<void> {
    const browser = await this.browser?.catch(() => null);
    await browser?.close();
  }
}
