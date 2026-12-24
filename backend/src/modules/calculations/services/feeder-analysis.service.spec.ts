import { FeederAnalysisService } from './feeder-analysis.service';
import { CalcFeederRequestDto } from '../dtos/calc-feeder-request.dto';

const COBRE = [
  { seccionMm2: 2.5, ohmKm: 7.41 },
  { seccionMm2: 4, ohmKm: 4.61 },
  { seccionMm2: 6, ohmKm: 3.08 },
  { seccionMm2: 10, ohmKm: 1.83 },
  { seccionMm2: 16, ohmKm: 1.15 },
  { seccionMm2: 25, ohmKm: 0.727 },
];

const solicitud = (cambios: {
  corriente?: number;
  longitudRamal?: number;
  longitudAlimentador?: number;
  phases?: number;
  material?: string;
}): CalcFeederRequestDto => ({
  circuitos_ramales: [
    {
      id_circuito: 'C1',
      name: 'Ramal',
      corriente_total_a: 10,
      carga_total_va: 1200,
      length_m: cambios.longitudRamal,
    },
  ],
  system: {
    voltage_v: 120,
    phases: cambios.phases ?? 1,
    corriente_total_a: cambios.corriente ?? 10,
    carga_total_va: 1200,
  },
  parameters: {
    longitud_alimentador_m: cambios.longitudAlimentador ?? 5,
    material_conductor: cambios.material,
  },
});

describe('FeederAnalysisService', () => {
  const find = jest.fn();
  const getParamAsNumber = jest.fn();
  const service = new FeederAnalysisService(
    { find } as never,
    { getParamAsNumber } as never,
  );

  beforeEach(() => {
    find.mockResolvedValue(COBRE);
    getParamAsNumber.mockImplementation((clave: string) =>
      Promise.resolve(clave === 'vd_branch_limit_pct' ? 3 : 5),
    );
  });

  it('counts both conductors in single-phase and √3 in three-phase', async () => {
    const mono = await service.analizar(solicitud({ longitudRamal: 10 }));
    const tri = await service.analizar(
      solicitud({ longitudRamal: 10, phases: 3 }),
    );

    expect(mono.circuitos_analisis[0].caida_tension_ramal_v).toBeCloseTo(
      1.48,
      2,
    );
    expect(tri.circuitos_analisis[0].caida_tension_ramal_v).toBeCloseTo(
      1.28,
      2,
    );
  });

  it('uses the section of the branch conductor when it is given', async () => {
    const peticion = solicitud({ longitudRamal: 10 });
    peticion.circuitos_ramales[0].section_mm2 = 3.31; // 12 AWG

    const { circuitos_analisis } = await service.analizar(peticion);

    // 4 mm² es la sección más cercana de la tabla: 4.61 × 4 / 3.31 = 5.57 Ω/km
    expect(circuitos_analisis[0].caida_tension_ramal_v).toBeCloseTo(1.11, 2);
  });

  it('assumes 20 m when the branch length is missing', async () => {
    const { circuitos_analisis } = await service.analizar(solicitud({}));
    expect(circuitos_analisis[0].length_m).toBe(20);
  });

  it('increases the feeder section until the total drop fits', async () => {
    const corto = await service.analizar(solicitud({ longitudRamal: 5 }));
    const largo = await service.analizar(
      solicitud({ longitudRamal: 5, longitudAlimentador: 60 }),
    );

    expect(corto.feeder.section_mm2).toBe(2.5);
    expect(largo.feeder.section_mm2).toBeGreaterThan(2.5);
    expect(largo.resumen.caida_total_maxima_pct).toBeLessThanOrEqual(5);
  });

  it('never picks a section too small for the current', async () => {
    const { feeder } = await service.analizar(
      solicitud({ corriente: 60, longitudRamal: 1, longitudAlimentador: 1 }),
    );
    expect(feeder.section_mm2).toBe(25);
  });

  it('reports an error when the branch exceeds its limit', async () => {
    const { circuitos_analisis, resumen } = await service.analizar(
      solicitud({ longitudRamal: 100 }),
    );
    expect(circuitos_analisis[0].estado).toBe('ERROR');
    expect(resumen.circuitos_fuera_limite).toBe(1);
    expect(resumen.estado_general).toBe('ERROR');
  });

  it('uses default limits and resistances when the tables are empty', async () => {
    find.mockResolvedValue([]);
    getParamAsNumber.mockRejectedValue(new Error('no encontrado'));

    const cobre = await service.analizar(solicitud({ longitudRamal: 10 }));
    const aluminio = await service.analizar(
      solicitud({ longitudRamal: 10, material: 'Al' }),
    );

    expect(cobre.resumen.limite_caida_ramal_pct).toBe(3);
    expect(cobre.resumen.limite_caida_total_pct).toBe(5);
    expect(
      aluminio.circuitos_analisis[0].caida_tension_ramal_v,
    ).toBeGreaterThan(cobre.circuitos_analisis[0].caida_tension_ramal_v);
  });
});
