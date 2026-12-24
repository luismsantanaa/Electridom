import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Resistivity } from '../entities/resistivity.entity';
import { NormParamService } from './norm-param.service';
import { CalcFeederRequestDto } from '../dtos/calc-feeder-request.dto';
import {
  CaidaTensionCircuitoDto,
  CalcFeederResponseDto,
  FeederDto,
} from '../dtos/calc-feeder-response.dto';

interface Conductor {
  seccionMm2: number;
  ohmKm: number;
}

type Estado = 'OK' | 'WARNING' | 'ERROR';

const LONGITUD_RAMAL_POR_DEFECTO_M = 20;
/** A partir de esta fracción del límite se avisa aunque todavía se cumpla. */
const FRACCION_DE_AVISO = 0.8;

/** Sección mínima según la corriente: [corriente máxima (A), sección (mm²)]. */
const SECCION_POR_CORRIENTE: ReadonlyArray<readonly [number, number]> = [
  [15, 2.5],
  [20, 4],
  [25, 6],
  [32, 10],
  [40, 16],
  [63, 25],
  [80, 35],
  [100, 50],
  [125, 70],
  [160, 95],
  [200, 120],
  [Infinity, 150],
];

/** Resistividad (Ω·mm²/km) para cuando la tabla normativa no está cargada. */
const RESISTIVIDAD_POR_DEFECTO = { Cu: 18.3, Al: 29 };

const redondear = (valor: number) => Math.round(valor * 100) / 100;

@Injectable()
export class FeederAnalysisService {
  private readonly logger = new Logger(FeederAnalysisService.name);

  constructor(
    @InjectRepository(Resistivity)
    private readonly resistivityRepository: Repository<Resistivity>,
    private readonly normParamService: NormParamService,
  ) {}

  /** Analiza los ramales y elige la sección del alimentador. */
  async analizar(
    request: CalcFeederRequestDto,
  ): Promise<CalcFeederResponseDto> {
    const inicio = Date.now();
    const { system, parameters } = request;
    const material = parameters.material_conductor || 'Cu';

    const [limiteRamal, limiteTotal, conductores] = await Promise.all([
      this.obtenerLimite(
        parameters.max_caida_ramal_pct,
        'vd_branch_limit_pct',
        3,
      ),
      this.obtenerLimite(
        parameters.max_caida_total_pct,
        'vd_total_limit_pct',
        5,
      ),
      this.obtenerConductores(material),
    ]);

    const ramales = request.circuitos_ramales.map((circuit) => {
      const longitud = circuit.length_m || LONGITUD_RAMAL_POR_DEFECTO_M;
      const conductor = circuit.section_mm2
        ? this.conductorPorSeccion(circuit.section_mm2, conductores)
        : this.conductorPorCorriente(circuit.corriente_total_a, conductores);
      const caidaV = this.calcularCaida(
        circuit.corriente_total_a,
        longitud,
        system.phases,
        conductor.ohmKm,
      );
      const caidaPct = (caidaV / system.voltage_v) * 100;
      const estado = this.evaluar(caidaPct, limiteRamal);

      const analisis: CaidaTensionCircuitoDto = {
        id_circuito: circuit.id_circuito,
        name: circuit.name,
        current_a: circuit.corriente_total_a,
        length_m: longitud,
        caida_tension_ramal_v: redondear(caidaV),
        caida_tension_ramal_pct: redondear(caidaPct),
        estado,
        observaciones: this.observar(estado, limiteRamal, 'en ramal'),
      };
      return analisis;
    });

    const feeder = this.analizarAlimentador(
      request,
      material,
      conductores,
      limiteTotal,
      Math.max(0, ...ramales.map((r) => r.caida_tension_ramal_pct)),
    );
    const fueraDeLimite = ramales.filter((r) => r.estado === 'ERROR').length;
    const estadoGeneral = this.peorEstado([
      feeder.estado as Estado,
      ...ramales.map((r) => r.estado as Estado),
    ]);

    return {
      circuitos_analisis: ramales,
      feeder,
      resumen: {
        tension_nominal_v: system.voltage_v,
        phases: system.phases,
        limite_caida_ramal_pct: limiteRamal,
        limite_caida_total_pct: limiteTotal,
        caida_total_maxima_pct: feeder.caida_tension_total_max_pct,
        circuitos_fuera_limite: fueraDeLimite,
        estado_general: estadoGeneral,
        calibre_minimo_recomendado_mm2: feeder.section_mm2,
      },
      observaciones_generales: [
        `Análisis de ${ramales.length} circuits ramales`,
        `feeder: ${feeder.material} ${feeder.section_mm2}mm² para ${feeder.length_m}m`,
        fueraDeLimite > 0
          ? `⚠️ ${fueraDeLimite} circuit(s) exceden límites`
          : '✅ Todos los circuits cumplen límites',
        feeder.estado === 'ERROR'
          ? '⚠️ La caída total excede el límite de caída de tensión'
          : '✅ La caída total cumple el límite de caída de tensión',
        `Longitud crítica máxima: ${feeder.longitud_critica_m}m`,
      ],
      metadata: {
        version: '1.0',
        timestamp: new Date().toISOString(),
        duracion_calculo_ms: Date.now() - inicio,
        algoritmo_usado: 'voltage_drop_analysis_with_feeder_selection',
      },
    };
  }

  /**
   * Elige la menor sección que soporta la corriente y con la que la suma de
   * alimentador y peor ramal no supera el límite total.
   */
  private analizarAlimentador(
    request: CalcFeederRequestDto,
    material: string,
    conductores: Conductor[],
    limiteTotal: number,
    peorRamalPct: number,
  ): FeederDto {
    const { system, parameters } = request;
    const corriente = system.corriente_total_a;
    const longitud = parameters.longitud_alimentador_m;
    const caidaEnVoltios = (conductor: Conductor) =>
      this.calcularCaida(corriente, longitud, system.phases, conductor.ohmKm);
    const caidaEnPct = (conductor: Conductor) =>
      (caidaEnVoltios(conductor) / system.voltage_v) * 100;

    const porCorriente = this.conductorPorCorriente(corriente, conductores);
    const candidatos = conductores.filter(
      (c) => c.seccionMm2 >= porCorriente.seccionMm2,
    );
    // Si un ramal ya agota el límite total, ninguna sección del alimentador lo
    // arregla: se dimensiona por su propia caída y el estado queda en ERROR.
    const disponiblePct =
      peorRamalPct < limiteTotal ? limiteTotal - peorRamalPct : limiteTotal;
    const elegido =
      candidatos.find((c) => caidaEnPct(c) <= disponiblePct) ??
      candidatos[candidatos.length - 1];

    const caidaTotalPct = caidaEnPct(elegido) + peorRamalPct;
    const estado = this.evaluar(caidaTotalPct, limiteTotal);
    const caidaPorMetro = this.calcularCaida(
      corriente,
      1,
      system.phases,
      elegido.ohmKm,
    );
    const caidaMaximaV = (system.voltage_v * limiteTotal) / 100;

    return {
      corriente_total_a: corriente,
      length_m: longitud,
      material,
      section_mm2: elegido.seccionMm2,
      resistencia_ohm_km: elegido.ohmKm,
      caida_tension_alimentador_v: redondear(caidaEnVoltios(elegido)),
      caida_tension_alimentador_pct: redondear(caidaEnPct(elegido)),
      caida_tension_total_max_pct: redondear(caidaTotalPct),
      longitud_critica_m: redondear(caidaMaximaV / caidaPorMetro),
      estado,
      observaciones: this.observar(estado, limiteTotal, 'total'),
    };
  }

  /** ΔV = I · R · L · k, con k = 2 en monofásico (ida y vuelta) y √3 en trifásico. */
  private calcularCaida(
    corriente: number,
    longitudM: number,
    fases: number,
    ohmKm: number,
  ): number {
    const factor = fases === 3 ? Math.sqrt(3) : 2;
    return (corriente * ohmKm * longitudM * factor) / 1000;
  }

  private conductorPorCorriente(
    corriente: number,
    conductores: Conductor[],
  ): Conductor {
    const [, minima] = SECCION_POR_CORRIENTE.find(([max]) => corriente <= max)!;
    return (
      conductores.find((c) => c.seccionMm2 >= minima) ??
      conductores[conductores.length - 1]
    );
  }

  /**
   * Los calibres AWG no coinciden con las secciones de la tabla: se parte de la
   * más cercana, ya que la resistencia es inversamente proporcional a la sección.
   */
  private conductorPorSeccion(
    seccionMm2: number,
    conductores: Conductor[],
  ): Conductor {
    const cercano = conductores.reduce((mejor, c) =>
      Math.abs(c.seccionMm2 - seccionMm2) <
      Math.abs(mejor.seccionMm2 - seccionMm2)
        ? c
        : mejor,
    );
    return {
      seccionMm2,
      ohmKm: (cercano.ohmKm * cercano.seccionMm2) / seccionMm2,
    };
  }

  private evaluar(caidaPct: number, limitePct: number): Estado {
    if (caidaPct > limitePct) return 'ERROR';
    return caidaPct > limitePct * FRACCION_DE_AVISO ? 'WARNING' : 'OK';
  }

  private peorEstado(estados: Estado[]): Estado {
    if (estados.includes('ERROR')) return 'ERROR';
    return estados.includes('WARNING') ? 'WARNING' : 'OK';
  }

  private observar(
    estado: Estado,
    limitePct: number,
    ambito: string,
  ): string[] | undefined {
    if (estado === 'OK') return undefined;
    return [
      estado === 'ERROR'
        ? `Excede límite de ${limitePct}% ${ambito}`
        : `Cerca del límite de ${limitePct}% ${ambito}`,
    ];
  }

  private async obtenerLimite(
    indicado: number | undefined,
    clave: string,
    porDefecto: number,
  ): Promise<number> {
    if (indicado) return indicado;
    try {
      return await this.normParamService.getParamAsNumber(clave);
    } catch {
      return porDefecto;
    }
  }

  private async obtenerConductores(material: string): Promise<Conductor[]> {
    const conductores = await this.resistivityRepository.find({
      where: { material, active: true },
      order: { seccionMm2: 'ASC' },
    });
    if (conductores.length > 0) return conductores;

    this.logger.warn(
      `Sin resistencias cargadas para ${material}; se usan valores por defecto`,
    );
    const resistividad =
      RESISTIVIDAD_POR_DEFECTO[material as 'Cu' | 'Al'] ??
      RESISTIVIDAD_POR_DEFECTO.Cu;
    return SECCION_POR_CORRIENTE.map(([, seccionMm2]) => ({
      seccionMm2,
      ohmKm: Math.round((resistividad / seccionMm2) * 1000) / 1000,
    }));
  }
}
