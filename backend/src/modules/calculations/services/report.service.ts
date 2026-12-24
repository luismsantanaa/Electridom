import { Injectable, Logger } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { MetricsService } from '../../metrics/metrics.service';
import { CalcRoomsResponseDto } from '../dtos/calc-rooms-response.dto';
import { CalcDemandResponseDto } from '../dtos/calc-demand-response.dto';
import { CalcCircuitsResponseDto } from '../dtos/calc-circuits-response.dto';
import { CalcFeederResponseDto } from '../dtos/calc-feeder-response.dto';
import { CalcGroundingResponseDto } from '../dtos/calc-grounding-response.dto';

const CATEGORIAS: Record<string, string> = {
  lighting_general: 'Iluminación',
  tomas_generales: 'Tomacorrientes',
  electrodomesticos: 'Electrodomésticos',
  climatizacion: 'Climatización',
  especiales: 'Especiales',
};

const ESTADOS: Record<string, string> = {
  OK: 'Cumple',
  WARNING: 'Cerca del límite',
  ERROR: 'No cumple',
};

const nombreCategoria = (category: string) => CATEGORIAS[category] ?? category;
const nombreEstado = (status: string) => ESTADOS[status] ?? status;
const redondear = (value: number) => Math.round(value * 100) / 100;

const escaparHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export interface ReportData {
  calculationDate: string;
  normsVersion: string;
  normsHash: string;
  systemVersion: string;
  installationType: string;
  electricalSystem: string;
  totalCurrent: number;
  totalLoad: number;
  circuitCount: number;
  generalStatus: string;
  roomLoads: any[];
  demandAnalysis: any[];
  circuits: any[];
  voltageDropAnalysis: any[];
  feederMaterial: string;
  feederSection: number;
  feederLength: number;
  totalVoltageDrop: number;
  egcSection: number;
  egcAwg: string;
  egcMaterial: string;
  gecSection: number;
  gecAwg: string;
  gecMaterial: string;
  groundingSystemType: string;
  electrodeCount: number;
  maxResistance: number;
  groundingStatus: string;
  observations: string[];
}

export interface ReportRequest {
  calculationId?: string;
  roomsData?: CalcRoomsResponseDto;
  demandData?: CalcDemandResponseDto;
  circuitsData?: CalcCircuitsResponseDto;
  feederData?: CalcFeederResponseDto;
  groundingData?: CalcGroundingResponseDto;
  installationType?: string;
  electricalSystem?: string;
}

export interface ReportResponse {
  pdfBuffer: Buffer;
  excelBuffer: Buffer;
  pdfHash: string;
  excelHash: string;
  reportData: ReportData;
}

@Injectable()
export class ReportService {
  private readonly logger = new Logger(ReportService.name);
  private browser: puppeteer.Browser | null = null;

  constructor(private readonly metricsService: MetricsService) {}

  /**
   * Generar reporte completo (PDF y Excel)
   */
  async generateReport(request: ReportRequest): Promise<ReportResponse> {
    const startTime = Date.now();

    try {
      this.logger.log('Iniciando generación de reporte completo');

      // Preparar datos del reporte
      const reportData = await this.prepareReportData(request);

      // Generar PDF
      const pdfBuffer = await this.generatePDF(reportData);

      // Generar Excel
      const excelBuffer = await this.generateExcel(reportData);

      // MD5 de cada archivo, para que quien lo reciba pueda comprobarlo
      const md5 = (file: Buffer) =>
        crypto.createHash('md5').update(file).digest('hex');
      const pdfHash = md5(pdfBuffer);
      const excelHash = md5(excelBuffer);

      // Registrar métricas
      const duration = Date.now() - startTime;
      this.recordMetrics('success', duration);

      this.logger.log(`Reporte generado exitosamente en ${duration}ms`);

      return {
        pdfBuffer,
        excelBuffer,
        pdfHash,
        excelHash,
        reportData,
      };
    } catch (error) {
      this.logger.error('Error generando reporte:', error.message);
      this.recordMetrics('error', Date.now() - startTime);
      throw error;
    }
  }

  /**
   * Preparar datos del reporte
   */
  private async prepareReportData(request: ReportRequest): Promise<ReportData> {
    const calculationDate = new Date().toLocaleString('es-DO', {
      timeZone: 'America/Santo_Domingo',
    });
    const systemVersion = '1.0.0';
    const normsHash = await this.calculateNormsHash();

    // Extraer datos de las respuestas
    const roomsData = request.roomsData;
    const demandData = request.demandData;
    const circuitsData = request.circuitsData;
    const feederData = request.feederData;
    const groundingData = request.groundingData;

    // Cargas por ambiente
    const roomLoads =
      roomsData?.environments?.map((environment) => {
        const load = (category: string) =>
          redondear(
            environment.cargas_por_categoria.find(
              (c) => c.category === category,
            )?.carga_va ?? 0,
          );
        return {
          name: environment.name,
          area: environment.area_m2,
          lightingLoad: load('lighting_general'),
          outletLoad: load('tomas_generales'),
          applianceLoad: load('electrodomesticos'),
          hvacLoad: load('climatizacion'),
          specialLoad: load('especiales'),
          totalLoad: redondear(environment.carga_va),
        };
      }) || [];

    // Análisis de demanda
    const demandAnalysis =
      demandData?.cargas_diversificadas?.map((analisis) => ({
        category: nombreCategoria(analisis.category),
        grossLoad: analisis.carga_original_va,
        demandFactor: analisis.demand_factor,
        diversifiedLoad: analisis.carga_diversificada_va,
        percentage: redondear(
          (analisis.carga_diversificada_va /
            (demandData?.totales_diversificados?.carga_total_diversificada_va ||
              1)) *
            100,
        ),
      })) || [];

    // Circuitos
    const circuits =
      circuitsData?.circuitos_ramales?.map((circuit) => {
        const ambientes = circuit.loads
          .map((l) => l.environment)
          .filter(Boolean)
          .join(', ');
        const categoria = circuit.loads[0]?.category;
        const nombre = [
          categoria ? nombreCategoria(categoria) : circuit.name,
          circuit.level === undefined ? '' : ` (piso ${circuit.level})`,
        ].join('');
        return {
          id: circuit.id_circuito,
          name: ambientes ? `${nombre}: ${ambientes}` : nombre,
          current: circuit.corriente_total_a,
          load: circuit.carga_total_va,
          conductor: `${circuit.conductor.calibre_awg} AWG (${circuit.conductor.section_mm2} mm²) ${circuit.conductor.material}`,
          breaker: `${circuit.breaker.amp} A ${circuit.breaker.poles}P`,
          status: this.estadoCircuito(circuit),
        };
      }) || [];

    // Preparar análisis de caída de tensión
    const voltageDropAnalysis =
      feederData?.circuitos_analisis?.map((circuit) => ({
        circuitId: circuit.id_circuito,
        length: circuit.length_m,
        voltageDrop: circuit.caida_tension_ramal_pct,
        status: circuit.estado,
      })) || [];

    // Calcular totales
    const totalCurrent =
      demandData?.totales_diversificados?.corriente_total_diversificada_a || 0;
    const totalLoad =
      demandData?.totales_diversificados?.carga_total_diversificada_va || 0;
    const circuitCount = circuits.length;

    // Determinar estado general
    const generalStatus = this.determineGeneralStatus(
      circuits,
      voltageDropAnalysis,
      feederData,
    );

    // Preparar observaciones
    const observations = this.generateObservations(
      generalStatus,
      circuitsData,
      feederData,
      groundingData,
    );

    return {
      calculationDate,
      normsVersion: 'NEC 2023 + RIE RD',
      normsHash,
      systemVersion,
      installationType: request.installationType || 'Residencial',
      electricalSystem: request.electricalSystem || 'Monofásico 120V',
      totalCurrent,
      totalLoad,
      circuitCount,
      generalStatus,
      roomLoads,
      demandAnalysis,
      circuits,
      voltageDropAnalysis,
      feederMaterial: feederData?.feeder?.material || 'Cu',
      feederSection: feederData?.feeder?.section_mm2 || 0,
      feederLength: feederData?.feeder?.length_m || 0,
      totalVoltageDrop: feederData?.feeder?.caida_tension_total_max_pct || 0,
      egcSection: groundingData?.conductor_proteccion?.section_mm2 || 0,
      egcAwg: groundingData?.conductor_proteccion?.calibre_awg || '',
      egcMaterial: groundingData?.conductor_proteccion?.material || 'Cu',
      gecSection: groundingData?.conductor_tierra?.section_mm2 || 0,
      gecAwg: groundingData?.conductor_tierra?.calibre_awg || '',
      gecMaterial: groundingData?.conductor_tierra?.material || 'Cu',
      groundingSystemType:
        groundingData?.sistema_tierra?.tipo_sistema || 'TN-S',
      electrodeCount: groundingData?.sistema_tierra?.numero_electrodos || 1,
      maxResistance:
        groundingData?.sistema_tierra?.resistencia_maxima_ohm || 25,
      groundingStatus: groundingData?.resumen?.estado || 'ESTÁNDAR',
      observations,
    };
  }

  /**
   * Generar PDF usando Puppeteer
   */
  private async generatePDF(reportData: ReportData): Promise<Buffer> {
    if (!this.browser) {
      this.browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          // En Docker /dev/shm solo tiene 64 MB y el navegador se cerraría
          '--disable-dev-shm-usage',
        ],
      });
    }

    const page = await this.browser.newPage();

    try {
      // Leer plantilla HTML
      const templatePath = path.join(
        __dirname,
        '../templates/report-template.html',
      );
      let template = fs.readFileSync(templatePath, 'utf8');

      // Reemplazar variables en la plantilla
      template = this.replaceTemplateVariables(template, reportData);

      // Configurar página
      // NOTE: Puppeteer's Page.setContent only accepts waitUntil values
      // 'load' | 'domcontentloaded' (networkidle0/2 are excluded for setContent).
      // The previous `'networkidle' as any` was a latent bug: 'networkidle' is
      // not a valid setContent lifecycle event. Use 'load' (window.onload) as
      // the closest behavior-preserving choice that waits for resources.
      // El contenido es estático: nada de lo que escriba el usuario se ejecuta
      await page.setJavaScriptEnabled(false);
      await page.setContent(template, { waitUntil: 'load' });
      await page.setViewport({ width: 1200, height: 800 });

      // Generar PDF
      const pdfBuffer = await page.pdf({
        format: 'A4',
        margin: {
          top: '20mm',
          right: '20mm',
          bottom: '20mm',
          left: '20mm',
        },
        printBackground: true,
      });

      return Buffer.from(pdfBuffer);
    } finally {
      await page.close();
    }
  }

  /**
   * Generar Excel usando XLSX
   */
  private generateExcel(reportData: ReportData): Buffer {
    const workbook = XLSX.utils.book_new();

    // Hoja 1: Resumen Ejecutivo
    const summaryData = [
      ['REPORTE DE CÁLCULO ELÉCTRICO'],
      [''],
      ['Información del Proyecto'],
      ['Fecha de Cálculo', reportData.calculationDate],
      ['Versión de Normas', reportData.normsVersion],
      ['Hash de Normas', reportData.normsHash],
      ['Tipo de Instalación', reportData.installationType],
      ['Sistema Eléctrico', reportData.electricalSystem],
      [''],
      ['Resumen Ejecutivo'],
      ['Corriente Total', `${reportData.totalCurrent} A`],
      ['Carga Total', `${reportData.totalLoad} VA`],
      ['Número de Circuitos', reportData.circuitCount],
      ['Estado General', nombreEstado(reportData.generalStatus)],
    ];

    const summarySheet = XLSX.utils.aoa_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(workbook, summarySheet, 'Resumen');

    // Hoja 2: Cuadro de loads por environment
    const roomLoadsData = [
      [
        'Ambiente',
        'Área (m²)',
        'Iluminación (VA)',
        'Tomas (VA)',
        'Electrodomésticos (VA)',
        'Climatización (VA)',
        'Especiales (VA)',
        'Total Ambiente (VA)',
      ],
      ...reportData.roomLoads.map((room) => [
        room.name,
        room.area,
        room.lightingLoad,
        room.outletLoad,
        room.applianceLoad,
        room.hvacLoad,
        room.specialLoad,
        room.totalLoad,
      ]),
    ];

    const roomLoadsSheet = XLSX.utils.aoa_to_sheet(roomLoadsData);
    XLSX.utils.book_append_sheet(
      workbook,
      roomLoadsSheet,
      'Cargas por Ambiente',
    );

    // Hoja 3: Análisis de Demanda
    const demandData = [
      [
        'Categoría',
        'Carga Bruta (VA)',
        'Factor de Demanda',
        'Carga Diversificada (VA)',
        'Porcentaje (%)',
      ],
      ...reportData.demandAnalysis.map((demand) => [
        demand.category,
        demand.grossLoad,
        demand.demandFactor,
        demand.diversifiedLoad,
        demand.percentage,
      ]),
    ];

    const demandSheet = XLSX.utils.aoa_to_sheet(demandData);
    XLSX.utils.book_append_sheet(workbook, demandSheet, 'Análisis de Demanda');

    // Hoja 4: circuits Ramales
    const circuitsData = [
      [
        'Circuito',
        'Nombre',
        'Corriente (A)',
        'Carga (VA)',
        'Conductor',
        'Breaker',
        'Estado',
      ],
      ...reportData.circuits.map((circuit) => [
        circuit.id,
        circuit.name,
        circuit.current,
        circuit.load,
        circuit.conductor,
        circuit.breaker,
        nombreEstado(circuit.status),
      ]),
    ];

    const circuitsSheet = XLSX.utils.aoa_to_sheet(circuitsData);
    XLSX.utils.book_append_sheet(workbook, circuitsSheet, 'Circuitos Ramales');

    // Hoja 5: Análisis de Caída de Tensión
    const voltageDropData = [
      ['Circuito', 'Longitud (m)', 'Caída Ramal (%)', 'Estado'],
      ...reportData.voltageDropAnalysis.map((vd) => [
        vd.circuitId,
        vd.length,
        vd.voltageDrop,
        nombreEstado(vd.status),
      ]),
      [''],
      ['Alimentador Principal'],
      ['Material', reportData.feederMaterial],
      ['Sección', `${reportData.feederSection} mm²`],
      ['Longitud', `${reportData.feederLength} m`],
      ['Caída Total', `${reportData.totalVoltageDrop}%`],
    ];

    const voltageDropSheet = XLSX.utils.aoa_to_sheet(voltageDropData);
    XLSX.utils.book_append_sheet(
      workbook,
      voltageDropSheet,
      'Caída de Tensión',
    );

    // Hoja 6: system de Puesta a Tierra
    const groundingData = [
      ['Sistema de Puesta a Tierra'],
      [''],
      ['Componente', 'Tipo', 'Sección (mm²)', 'Calibre AWG', 'Material'],
      [
        'Conductor de Protección',
        'EGC',
        reportData.egcSection,
        reportData.egcAwg,
        reportData.egcMaterial,
      ],
      [
        'Conductor de Tierra',
        'GEC',
        reportData.gecSection,
        reportData.gecAwg,
        reportData.gecMaterial,
      ],
      [''],
      ['Configuración del Sistema'],
      ['Tipo de Sistema', reportData.groundingSystemType],
      ['Número de Electrodos', reportData.electrodeCount],
      ['Resistencia Máxima', `${reportData.maxResistance} Ω`],
      ['Nivel de Exigencia', reportData.groundingStatus],
    ];

    const groundingSheet = XLSX.utils.aoa_to_sheet(groundingData);
    XLSX.utils.book_append_sheet(workbook, groundingSheet, 'Puesta a Tierra');

    // Hoja 7: Observaciones
    const observationsData = [
      ['Observaciones y Recomendaciones'],
      [''],
      ...reportData.observations.map((obs) => [obs]),
    ];

    const observationsSheet = XLSX.utils.aoa_to_sheet(observationsData);
    XLSX.utils.book_append_sheet(workbook, observationsSheet, 'Observaciones');

    // Generar buffer
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  }

  /**
   * Reemplazar variables en la plantilla HTML
   */
  private replaceTemplateVariables(template: string, data: ReportData): string {
    const conEstado = <T extends { status: string }>(item: T) => ({
      ...item,
      status: nombreEstado(item.status),
      statusClass: item.status.toLowerCase(),
    });
    const listas: Record<string, Array<Record<string, unknown> | string>> = {
      roomLoads: data.roomLoads,
      demandAnalysis: data.demandAnalysis,
      circuits: data.circuits.map(conEstado),
      voltageDropAnalysis: data.voltageDropAnalysis.map(conEstado),
      observations: data.observations,
    };

    // Primero las listas: comparten nombres con las variables generales
    // (totalLoad es la carga del ambiente dentro de la tabla de ambientes)
    const conListas = Object.entries(listas).reduce(
      (html, [nombre, items]) => this.replaceList(html, nombre, items),
      template,
    );

    return this.fill(conListas, {
      ...data,
      totalVoltageDrop: data.totalVoltageDrop.toFixed(2),
      generalStatus: nombreEstado(data.generalStatus),
      generalStatusClass: data.generalStatus.toLowerCase(),
    });
  }

  /** Repite el bloque {{#each nombre}} por cada elemento. */
  private replaceList(
    template: string,
    nombre: string,
    items: Array<Record<string, unknown> | string>,
  ): string {
    const bloque = new RegExp(
      `\\{\\{#each ${nombre}\\}\\}([\\s\\S]*?)\\{\\{/each\\}\\}`,
    );
    return template.replace(bloque, (_, contenido: string) =>
      items
        .map((item) =>
          this.fill(contenido, typeof item === 'string' ? { this: item } : item),
        )
        .join(''),
    );
  }

  /** Sustituye cada {{variable}} conocida por su valor, escapado para HTML. */
  private fill(template: string, values: Record<string, unknown>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (marca, clave: string) =>
      clave in values ? escaparHtml(String(values[clave] ?? '')) : marca,
    );
  }

  /** Un circuit con avisos del cálculo no puede salir como correcto. */
  private estadoCircuito(
    circuit: CalcCircuitsResponseDto['circuitos_ramales'][number],
  ): string {
    if (circuit.utilizacion_pct > 100) return 'ERROR';
    return circuit.observaciones?.some((o) => o.startsWith('⚠️'))
      ? 'WARNING'
      : 'OK';
  }

  /**
   * Calcular hash de las norms (semillas)
   */
  private async calculateNormsHash(): Promise<string> {
    // En una implementación real, esto calcularía el hash de las semillas de norms
    // Por ahora, retornamos un hash simulado
    return crypto
      .createHash('md5')
      .update('norms-seed-data')
      .digest('hex')
      .substring(0, 8);
  }

  /**
   * Determinar estado general del system
   */
  private determineGeneralStatus(
    circuits: any[],
    voltageDropAnalysis: any[],
    feederData: CalcFeederResponseDto | undefined,
  ): string {
    const hasErrors =
      circuits.some((c) => c.status === 'ERROR') ||
      voltageDropAnalysis.some((vd) => vd.status === 'ERROR') ||
      feederData?.feeder?.estado === 'ERROR';

    const hasWarnings =
      circuits.some((c) => c.status === 'WARNING') ||
      voltageDropAnalysis.some((vd) => vd.status === 'WARNING') ||
      feederData?.feeder?.estado === 'WARNING';

    if (hasErrors) return 'ERROR';
    if (hasWarnings) return 'WARNING';
    return 'OK';
  }

  /**
   * Generar observaciones del reporte
   */
  private generateObservations(
    generalStatus: string,
    circuitsData?: CalcCircuitsResponseDto,
    feederData?: CalcFeederResponseDto,
    groundingData?: CalcGroundingResponseDto,
  ): string[] {
    const observations: string[] = [];

    // Observaciones generales
    observations.push(
      'Reporte generado automáticamente por Calculadora Eléctrica RD',
    );
    observations.push(
      generalStatus === 'OK'
        ? 'Todos los cálculos cumplen con las normas NEC 2023 y RIE RD'
        : '⚠️ Hay resultados fuera de los límites o cerca de ellos: revise los estados señalados',
    );

    // Observaciones de circuits
    if (circuitsData?.circuitos_ramales) {
      const circuitCount = circuitsData.circuitos_ramales.length;
      observations.push(`Se dimensionaron ${circuitCount} circuitos ramales`);

      const errorCircuits = circuitsData.circuitos_ramales.filter(
        (c) => c.utilizacion_pct > 100,
      ).length;
      if (errorCircuits > 0) {
        observations.push(`⚠️ ${errorCircuits} circuito(s) requieren atención`);
      }
    }

    // Observaciones de caída de tensión
    if (feederData?.feeder) {
      const totalDrop = feederData.feeder.caida_tension_total_max_pct;
      if (totalDrop > 5) {
        observations.push(
          `⚠️ Caída de tensión total (${totalDrop.toFixed(2)}%) excede el límite recomendado`,
        );
      }
    }

    // El nivel indica cuánto se exige a la instalación, no si lo cumple: eso
    // solo se sabe midiendo la resistencia en sitio
    if (groundingData?.resumen) {
      const { estado, resistencia_maxima_ohm } = groundingData.resumen;
      observations.push(
        `Puesta a tierra de nivel ${estado}: verificar en sitio que la resistencia no supere ${resistencia_maxima_ohm} Ω`,
      );
    }

    return observations;
  }

  /**
   * Registrar métricas
   */
  private recordMetrics(status: string, duration: number): void {
    this.metricsService.incrementCalcRuns('report', status);
    this.metricsService.observeCalcDuration('report', duration / 1000);
  }

  /**
   * Limpiar recursos al destruir el servicio
   */
  async onModuleDestroy() {
    if (this.browser) {
      await this.browser.close();
    }
  }
}
