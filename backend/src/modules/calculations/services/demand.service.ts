import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DemandFactor } from '../entities/demand-factor.entity';
import { CATEGORIA_ILUMINACION } from './calc-engine.service';
import { MetricsService } from '../../metrics/metrics.service';
import {
  CalcDemandRequestDto,
  CargaPorCategoriaDto,
} from '../dtos/calc-demand-request.dto';
import {
  CalcDemandResponseDto,
  CargaDiversificadaDto,
  TotalesDiversificadosDto,
} from '../dtos/calc-demand-response.dto';

const CATEGORIA_TOMAS = 'tomas_generales';

interface FactorAplicado {
  category: string;
  carga_original: number;
  factor: number;
  carga_diversificada: number;
  rango: string;
  observaciones: string;
}

@Injectable()
export class DemandService {
  private readonly logger = new Logger(DemandService.name);

  constructor(
    @InjectRepository(DemandFactor)
    private readonly demandFactorRepository: Repository<DemandFactor>,
    private readonly metricsService: MetricsService,
  ) {}

  /**
   * Aplicar factores de demanda a loads agregadas
   */
  async apply(request: CalcDemandRequestDto): Promise<CalcDemandResponseDto> {
    const startTime = Date.now();

    try {
      this.logger.log('Iniciando aplicación de factores de demanda');

      // Obtener factores de demanda de la base de datos
      const factores = await this.getDemandFactors();

      // Aplicar factores a cada categoría
      const factoresAplicados = await this.applyDemandFactors(
        request.cargas_por_categoria,
        factores,
      );

      // Calcular totales diversificados
      const totalesDiversificados = this.calculateDiversifiedTotals(
        factoresAplicados,
        request.totales,
      );

      // Generar observaciones
      const observacionesGenerales =
        this.generateObservations(factoresAplicados);

      // Registrar métricas
      const duration = Date.now() - startTime;
      this.recordMetrics(totalesDiversificados, duration);

      this.logger.log(`Aplicación de factores completada en ${duration}ms`);

      return {
        cargas_diversificadas: factoresAplicados.map((factor) => ({
          category: factor.category,
          carga_original_va: factor.carga_original,
          demand_factor: factor.factor,
          carga_diversificada_va: factor.carga_diversificada,
          rango_aplicado: factor.rango,
          observaciones: factor.observaciones,
        })),
        totales_diversificados: totalesDiversificados,
        observaciones_generales: observacionesGenerales,
        metadata: {
          version: '1.0',
          timestamp: new Date().toISOString(),
          duracion_calculo_ms: duration,
        },
      };
    } catch (error) {
      this.logger.error('Error aplicando factores de demanda:', error.message);
      throw error;
    }
  }

  /**
   * Obtener factores de demanda activos de la base de datos
   */
  private async getDemandFactors(): Promise<DemandFactor[]> {
    return this.demandFactorRepository.find({
      where: { active: true },
      order: { category: 'ASC', rangeMin: 'ASC' },
    });
  }

  /**
   * Aplicar factores de demanda a cada categoría
   */
  private async applyDemandFactors(
    loads: CargaPorCategoriaDto[],
    factores: DemandFactor[],
  ): Promise<FactorAplicado[]> {
    const tramosDe = (category: string) =>
      factores
        .filter((factor) => factor.category === category)
        .sort((a, b) => a.rangeMin - b.rangeMin);
    // Las tomas sin tabla propia se suman a la iluminación (NEC 220.52)
    const tablaDe = (category: string) =>
      category === CATEGORIA_TOMAS && tramosDe(category).length === 0
        ? CATEGORIA_ILUMINACION
        : category;

    return loads.map((load) => {
      const tabla = tablaDe(load.category);
      const tramos = tramosDe(tabla);

      if (tramos.length === 0) {
        // Si no se encuentra factor, aplicar factor 1.0 (sin diversificación)
        this.logger.warn(
          `No se encontró factor de demanda para categoría '${load.category}'`,
        );

        return {
          category: load.category,
          carga_original: load.carga_va,
          factor: 1.0,
          carga_diversificada: load.carga_va,
          rango: 'Sin factor definido',
          observaciones:
            'Factor por defecto 1.0 aplicado - sin diversificación',
        };
      }

      const cargaDeLaTabla = loads
        .filter((other) => tablaDe(other.category) === tabla)
        .reduce((total, other) => total + other.carga_va, 0);
      const factor = this.factorEfectivo(cargaDeLaTabla, tramos);

      return {
        category: load.category,
        carga_original: load.carga_va,
        factor: Math.round(factor * 10000) / 10000,
        carga_diversificada: Math.round(load.carga_va * factor * 100) / 100,
        rango: this.describirTramos(tramos),
        observaciones: tramos[0].notes || `Factor ${factor} aplicado`,
      };
    });
  }

  /**
   * Factor promedio al cobrar cada parte de la load con el factor de su tramo,
   * como la tabla 220.45 del NEC. El último tramo cubre todo lo que sobre.
   */
  private factorEfectivo(load: number, tramos: DemandFactor[]): number {
    let desde = 0;
    let demanda = 0;

    tramos.forEach((tramo, index) => {
      const hasta =
        index === tramos.length - 1 ? load : Math.min(load, tramo.rangeMax);
      demanda += Math.max(0, hasta - desde) * tramo.factor;
      desde = Math.max(desde, hasta);
    });

    return load > 0 ? demanda / load : tramos[0].factor;
  }

  private describirTramos(tramos: DemandFactor[]): string {
    if (tramos.length === 1) {
      return `${tramos[0].rangeMin}-${tramos[0].rangeMax} VA`;
    }
    return tramos
      .map(
        ({ rangeMin, rangeMax, factor }) =>
          `${rangeMin}-${rangeMax} VA: ${Math.round(factor * 100)}%`,
      )
      .join('; ');
  }

  /**
   * Calcular totales diversificados
   */
  private calculateDiversifiedTotals(
    factoresAplicados: FactorAplicado[],
    totalesOriginales: any,
  ): TotalesDiversificadosDto {
    const cargaTotalOriginal = factoresAplicados.reduce(
      (sum, factor) => sum + factor.carga_original,
      0,
    );

    const cargaTotalDiversificada = factoresAplicados.reduce(
      (sum, factor) => sum + factor.carga_diversificada,
      0,
    );

    const factorDiversificacionEfectivo =
      cargaTotalOriginal > 0
        ? cargaTotalDiversificada / cargaTotalOriginal
        : 1.0;

    const corrienteTotalDiversificada =
      cargaTotalDiversificada / totalesOriginales.voltage_v;
    const ahorroCarga = cargaTotalOriginal - cargaTotalDiversificada;
    const porcentajeAhorro =
      cargaTotalOriginal > 0 ? (ahorroCarga / cargaTotalOriginal) * 100 : 0;

    return {
      carga_total_original_va: Math.round(cargaTotalOriginal * 100) / 100,
      carga_total_diversificada_va:
        Math.round(cargaTotalDiversificada * 100) / 100,
      factor_diversificacion_efectivo:
        Math.round(factorDiversificacionEfectivo * 10000) / 10000,
      corriente_total_diversificada_a:
        Math.round(corrienteTotalDiversificada * 100) / 100,
      ahorro_carga_va: Math.round(ahorroCarga * 100) / 100,
      porcentaje_ahorro: Math.round(porcentajeAhorro * 100) / 100,
      voltage_v: totalesOriginales.voltage_v,
      phases: totalesOriginales.phases,
    };
  }

  /**
   * Generar observaciones generales
   */
  private generateObservations(factoresAplicados: FactorAplicado[]): string[] {
    const observaciones: string[] = [];

    // Resumen de factores aplicados
    const factoresUnicos = [...new Set(factoresAplicados.map((f) => f.factor))];
    observaciones.push(
      `Factores de demanda aplicados: ${factoresUnicos.join(', ')}`,
    );

    // Categorías con mayor diversificación
    const mayorDiversificacion = factoresAplicados
      .filter((f) => f.factor < 0.9)
      .map((f) => f.category);

    if (mayorDiversificacion.length > 0) {
      observaciones.push(
        `Categorías con mayor diversificación: ${mayorDiversificacion.join(', ')}`,
      );
    }

    // Categorías sin diversificación
    const sinDiversificacion = factoresAplicados
      .filter((f) => f.factor >= 1.0)
      .map((f) => f.category);

    if (sinDiversificacion.length > 0) {
      observaciones.push(
        `Categorías sin diversificación: ${sinDiversificacion.join(', ')}`,
      );
    }

    return observaciones;
  }

  /**
   * Registrar métricas Prometheus
   */
  private recordMetrics(
    totales: TotalesDiversificadosDto,
    duration: number,
  ): void {
    // Métrica específica de CE-02
    this.metricsService.incrementCalcRuns('demand', 'success');
    this.metricsService.observeCalcDuration('demand', duration / 1000);

    // Métrica específica calc_demand_va_total
    this.metricsService.incrementCalcRuns('demand_va_total', 'success');

    this.logger.debug(
      `Métricas registradas: carga_diversificada=${totales.carga_total_diversificada_va}VA, duration=${duration}ms`,
    );
  }
}
