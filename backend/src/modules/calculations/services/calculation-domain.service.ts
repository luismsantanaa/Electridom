import { BadRequestException, Injectable } from '@nestjs/common';
import { RuleProviderService } from '../../rules/rule-provider.service';
import { PreviewRequestDto } from '../dtos/preview.request.dto';
import { PreviewResponseDto } from '../dtos/preview.response.dto';
import { CalcRoomsRequestDto } from '../dtos/calc-rooms-request.dto';
import { CalcRoomsResponseDto } from '../dtos/calc-rooms-response.dto';
import { CalcEngineService, CATEGORIA_ILUMINACION } from './calc-engine.service';
import { DemandService } from './demand.service';

interface AmbienteNormalizado {
  /** Nombre tal como lo escribió el usuario. */
  name: string;
  areaM2: number;
}

interface CargaCalculada {
  environment: string;
  iluminacionVA: number;
  tomasVA: number;
  cargasFijasVA: number;
  totalVA: number;
}

interface CircuitoPropuesto {
  type: 'ILU' | 'TOM';
  cargaAsignadaVA: number;
  ambientesIncluidos: string[];
  breakerSugerido: string;
  calibreSugerido: string;
}

interface RuleSetOptions {
  ruleSetId?: string;
  effectiveDate?: string;
}

const redondear = (value: number) => Math.round(value * 100) / 100;

/**
 * Cálculo de los projects. Usa los mismos servicios que la Calculadora, para que
 * ambos den el mismo total; una rule configurada reemplaza al parámetro normativo.
 */
@Injectable()
export class CalculationDomainService {
  constructor(
    private readonly ruleProvider: RuleProviderService,
    private readonly calcEngineService: CalcEngineService,
    private readonly demandService: DemandService,
  ) {}

  async calcularPreview(
    request: PreviewRequestDto,
    warnings: string[],
  ): Promise<PreviewResponseDto> {
    const ruleSetOptions = {
      ruleSetId: request.opciones?.ruleSetId,
      effectiveDate: request.opciones?.effectiveDate,
    };

    // Normalizar y validar datos de entrada
    const ambientesNormalizados = this.normalizarAmbientes(request.surfaces);
    this.validarConsumos(request.consumptions, ambientesNormalizados);

    // Calcular loads por environment
    const rooms = await this.calcEngineService.calcByRoom(
      this.aSolicitudDeCalculadora(request, ambientesNormalizados),
      await this.ruleProvider.findNumber('LUZ_VA_POR_M2', ruleSetOptions),
    );
    const cargasPorAmbiente = this.mapearCargas(rooms);

    // Calcular totales
    const totales = {
      totalConectadaVA: rooms.totales.carga_total_va,
      demandaEstimadaVA: await this.calcularDemandaEstimada(
        rooms,
        ruleSetOptions,
      ),
    };

    // Generar propuesta de circuits
    const propuestaCircuitos = await this.generarPropuestaCircuitos(
      cargasPorAmbiente,
      warnings,
      ruleSetOptions,
    );

    return {
      cargasPorAmbiente,
      totales,
      propuestaCircuitos,
      warnings,
      traceId: '', // Se llenará en el interceptor
    };
  }

  // Métodos de validación y normalización
  private normalizarAmbientes(surfaces: Array<{ environment: string; areaM2: number }>): Map<string, AmbienteNormalizado> {
    const environments = new Map<string, AmbienteNormalizado>();

    for (const surface of surfaces) {
      const nombreNormalizado = surface.environment.trim().toLowerCase();

      if (environments.has(nombreNormalizado)) {
        throw new BadRequestException(
          `El environment '${surface.environment}' está duplicado`,
        );
      }

      environments.set(nombreNormalizado, {
        name: surface.environment.trim(),
        areaM2: surface.areaM2,
      });
    }

    return environments;
  }

  private validarConsumos(
    consumptions: any[],
    environments: Map<string, AmbienteNormalizado>,
  ): void {
    for (const consumption of consumptions) {
      const ambienteNormalizado = consumption.environment.trim().toLowerCase();
      if (!environments.has(ambienteNormalizado)) {
        throw new BadRequestException(
          `El consumption '${consumption.name}' referencia un environment inexistente: '${consumption.environment}'`,
        );
      }
    }
  }

  private aSolicitudDeCalculadora(
    request: PreviewRequestDto,
    environments: Map<string, AmbienteNormalizado>,
  ): CalcRoomsRequestDto {
    return {
      system: {
        voltage: request.opciones?.tensionV ?? 120,
        phases: 1,
        frequency: 60,
      },
      surfaces: [...environments.values()].map(({ name, areaM2 }) => ({
        name,
        area_m2: areaM2,
      })),
      consumptions: request.consumptions.map((c) => ({
        name: c.name,
        environment: environments.get(c.environment.trim().toLowerCase())!.name,
        power_w: c.watts * (c.factorUso ?? 1),
        type: c.type,
        fp: c.fp,
      })),
    };
  }

  private mapearCargas(rooms: CalcRoomsResponseDto): CargaCalculada[] {
    return rooms.environments.map((room) => {
      const iluminacionVA =
        room.cargas_por_categoria.find(
          (c) => c.category === CATEGORIA_ILUMINACION,
        )?.carga_va ?? 0;

      return {
        environment: room.name,
        iluminacionVA: redondear(iluminacionVA),
        tomasVA: redondear(room.carga_va - iluminacionVA),
        cargasFijasVA: 0, // Por ahora no implementado
        totalVA: redondear(room.carga_va),
      };
    });
  }

  private async calcularDemandaEstimada(
    rooms: CalcRoomsResponseDto,
    ruleSetOptions: RuleSetOptions,
  ): Promise<number> {
    const porCategoria = new Map<string, number>();
    for (const { category, carga_va } of rooms.environments.flatMap(
      (room) => room.cargas_por_categoria,
    )) {
      porCategoria.set(category, (porCategoria.get(category) ?? 0) + carga_va);
    }

    const { cargas_diversificadas } = await this.demandService.apply({
      cargas_por_categoria: [...porCategoria].map(([category, carga_va]) => ({
        category,
        carga_va: redondear(carga_va),
      })),
      totales: rooms.totales,
    });
    const factorLuz = await this.ruleProvider.findNumber(
      'FACTOR_DEMANDA_LUZ',
      ruleSetOptions,
    );
    const factorToma = await this.ruleProvider.findNumber(
      'FACTOR_DEMANDA_TOMA',
      ruleSetOptions,
    );

    return redondear(
      cargas_diversificadas.reduce((total, load) => {
        const factor =
          load.category === CATEGORIA_ILUMINACION ? factorLuz : factorToma;
        return (
          total +
          (factor === undefined
            ? load.carga_diversificada_va
            : load.carga_original_va * factor)
        );
      }, 0),
    );
  }

  // Métodos de generación de circuits
  private async generarPropuestaCircuitos(
    cargasPorAmbiente: CargaCalculada[],
    warnings: string[],
    ruleSetOptions: RuleSetOptions,
  ): Promise<CircuitoPropuesto[]> {
    const iluVAMaxPorCircuito = await this.ruleProvider.getNumber(
      'ILU_VA_MAX_POR_CIRCUITO',
      { fallback: 1440, warnings, ...ruleSetOptions },
    );

    const tomaVAMaxPorCircuito = await this.ruleProvider.getNumber(
      'TOMA_VA_MAX_POR_CIRCUITO',
      { fallback: 1800, warnings, ...ruleSetOptions },
    );

    const circuits: CircuitoPropuesto[] = [];

    // circuit de iluminación
    const totalIluminacion = cargasPorAmbiente.reduce(
      (total, load) => total + load.iluminacionVA,
      0,
    );

    if (totalIluminacion > 0) {
      circuits.push({
        type: 'ILU',
        cargaAsignadaVA: totalIluminacion,
        ambientesIncluidos: cargasPorAmbiente.map((c) => c.environment),
        breakerSugerido: '15A // TODO validar RIE RD',
        calibreSugerido: 'AWG 14 // TODO validar RIE RD',
      });
    }

    // circuit de tomacorrientes
    const totalTomas = cargasPorAmbiente.reduce(
      (total, load) => total + load.tomasVA,
      0,
    );

    if (totalTomas > 0) {
      circuits.push({
        type: 'TOM',
        cargaAsignadaVA: totalTomas,
        ambientesIncluidos: cargasPorAmbiente.map((c) => c.environment),
        breakerSugerido: '20A // TODO validar RIE RD',
        calibreSugerido: 'AWG 12 // TODO validar RIE RD',
      });
    }

    return circuits;
  }
}
