import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MetricsService } from '../../metrics/metrics.service';
import { RuleProviderService } from '../../rules/rule-provider.service';
import { PreviewRequestDto } from '../dtos/preview.request.dto';
import { DemandFactor } from '../entities/demand-factor.entity';
import { CalcEngineService } from './calc-engine.service';
import { CalculationDomainService } from './calculation-domain.service';
import { DemandService } from './demand.service';
import { NormParamService } from './norm-param.service';

const factor = (category: string, value: number) => ({
  category,
  rangeMin: 0,
  rangeMax: 999999,
  factor: value,
  notes: '',
  active: true,
});

describe('CalculationDomainService', () => {
  let service: CalculationDomainService;
  let calcEngine: CalcEngineService;
  let demandService: DemandService;
  let rules: Record<string, number>;

  const request: PreviewRequestDto = {
    surfaces: [
      { environment: 'Sala', areaM2: 20 },
      { environment: 'Cocina', areaM2: 10 },
    ],
    consumptions: [
      { name: 'Televisor', environment: 'Sala', watts: 90 },
      {
        name: 'Aire',
        environment: 'Sala',
        watts: 900,
        type: 'climatizacion',
      },
      {
        name: 'Nevera',
        environment: 'Cocina',
        watts: 190,
        type: 'electrodomestico',
        fp: 0.95,
      },
    ],
    opciones: { tensionV: 120, monofasico: true },
  };

  beforeEach(async () => {
    rules = {};
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CalculationDomainService,
        CalcEngineService,
        DemandService,
        {
          provide: RuleProviderService,
          useValue: {
            findNumber: jest.fn((code: string) => Promise.resolve(rules[code])),
            getNumber: jest.fn((code: string, opts) =>
              Promise.resolve(rules[code] ?? opts.fallback),
            ),
          },
        },
        {
          provide: NormParamService,
          useValue: { getParamAsNumber: jest.fn().mockResolvedValue(32.3) },
        },
        {
          provide: MetricsService,
          useValue: {
            incrementCalcRuns: jest.fn(),
            observeCalcDuration: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(DemandFactor),
          useValue: {
            find: jest
              .fn()
              .mockResolvedValue([
                factor('lighting_general', 1),
                factor('climatizacion', 1),
                factor('electrodomesticos', 0.85),
              ]),
          },
        },
      ],
    }).compile();

    service = module.get(CalculationDomainService);
    calcEngine = module.get(CalcEngineService);
    demandService = module.get(DemandService);
  });

  it('da los mismos totales que la Calculadora', async () => {
    const result = await service.calcularPreview(request, []);

    const rooms = await calcEngine.calcByRoom({
      surfaces: request.surfaces.map((s) => ({
        name: s.environment,
        area_m2: s.areaM2,
      })),
      consumptions: request.consumptions.map((c) => ({
        name: c.name,
        environment: c.environment,
        power_w: c.watts,
        type: c.type,
        fp: c.fp,
      })),
    });
    const demand = await demandService.apply({
      cargas_por_categoria: [
        { category: 'lighting_general', carga_va: 969 },
        { category: 'climatizacion', carga_va: 1000 },
        { category: 'electrodomesticos', carga_va: 300 },
      ],
      totales: rooms.totales,
    });

    expect(rooms.totales.carga_total_va).toBe(2269);
    expect(result.totales).toEqual({
      totalConectadaVA: rooms.totales.carga_total_va,
      demandaEstimadaVA:
        demand.totales_diversificados.carga_total_diversificada_va,
    });
    expect(result.totales.demandaEstimadaVA).toBe(2224);
  });

  it('separa por ambiente la iluminación y los aparatos', async () => {
    const { cargasPorAmbiente } = await service.calcularPreview(request, []);

    expect(cargasPorAmbiente).toEqual([
      {
        environment: 'Sala',
        iluminacionVA: 646,
        tomasVA: 1100,
        cargasFijasVA: 0,
        totalVA: 1746,
      },
      {
        environment: 'Cocina',
        iluminacionVA: 323,
        tomasVA: 200,
        cargasFijasVA: 0,
        totalVA: 523,
      },
    ]);
  });

  it('no avisa de valores por defecto que ya no usa', async () => {
    const warnings: string[] = [];
    await service.calcularPreview(request, warnings);

    expect(warnings.join()).not.toMatch(/LUZ_VA_POR_M2|FACTOR_DEMANDA/);
  });

  it('respeta las reglas configuradas', async () => {
    rules = {
      LUZ_VA_POR_M2: 100,
      FACTOR_DEMANDA_LUZ: 0.5,
      FACTOR_DEMANDA_TOMA: 0.8,
    };
    const result = await service.calcularPreview(request, []);

    expect(result.cargasPorAmbiente[0].iluminacionVA).toBe(2000);
    expect(result.totales.totalConectadaVA).toBe(4300);
    expect(result.totales.demandaEstimadaVA).toBe(2540); // 3000 * 0.5 + 1300 * 0.8
  });

  it('aplica el factor de uso', async () => {
    const result = await service.calcularPreview(
      {
        ...request,
        consumptions: [
          {
            name: 'Televisor',
            environment: ' sala ',
            watts: 90,
            factorUso: 0.5,
          },
        ],
      },
      [],
    );

    expect(result.cargasPorAmbiente[0].tomasVA).toBe(50); // 90 * 0.5 / 0.9
  });

  it('rechaza ambientes duplicados', async () => {
    await expect(
      service.calcularPreview(
        {
          ...request,
          surfaces: [...request.surfaces, { environment: 'sala', areaM2: 5 }],
        },
        [],
      ),
    ).rejects.toThrow("El environment 'sala' está duplicado");
  });

  it('rechaza consumos de un ambiente inexistente', async () => {
    await expect(
      service.calcularPreview(
        {
          ...request,
          consumptions: [{ name: 'Horno', environment: 'Patio', watts: 10 }],
        },
        [],
      ),
    ).rejects.toThrow('environment inexistente');
  });
});
