import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calcApi } from '@shared/api/calc.api';
import type {
  CircuitsResponse,
  DemandResponse,
  FeederResponse,
  GroundingResponse,
  RoomsResponse,
} from '@shared/types/calc.types';
import { plansApi } from '@shared/api/plans.api';
import type { PlanResultResponse } from '@shared/types/plan.types';
import CalculatorPage from './CalculatorPage';

vi.mock('@shared/api/calc.api', () => ({
  calcApi: {
    rooms: vi.fn(),
    demand: vi.fn(),
    circuits: vi.fn(),
    feeder: vi.fn(),
    grounding: vi.fn(),
    report: vi.fn(),
  },
}));

vi.mock('@shared/api/plans.api', () => ({ plansApi: { getResult: vi.fn() } }));

// Values returned by the real API
const rooms: RoomsResponse = {
  environments: [
    {
      name: 'Sala',
      area_m2: 10,
      carga_va: 323,
      fp: 0.1,
      cargas_por_categoria: [{ category: 'lighting_general', carga_va: 323 }],
    },
    {
      name: 'Cocina',
      area_m2: 10,
      carga_va: 1323.3333,
      fp: 0.8,
      cargas_por_categoria: [
        { category: 'lighting_general', carga_va: 323 },
        { category: 'electrodomesticos', carga_va: 1000.3333 },
      ],
    },
  ],
  totales: {
    carga_total_va: 1500,
    carga_diversificada_va: 1500,
    corriente_total_a: 12.5,
    voltage_v: 120,
    phases: 1,
  },
};

const demand: DemandResponse = {
  cargas_diversificadas: [
    {
      category: 'lighting_general',
      carga_original_va: 646,
      demand_factor: 1,
      carga_diversificada_va: 646,
    },
    {
      category: 'electrodomesticos',
      carga_original_va: 1000.33,
      demand_factor: 0.85,
      carga_diversificada_va: 850.28,
    },
  ],
  totales_diversificados: {
    carga_total_original_va: 1500,
    carga_total_diversificada_va: 1200,
    factor_diversificacion_efectivo: 1,
    corriente_total_diversificada_a: 10,
    ahorro_carga_va: 0,
    porcentaje_ahorro: 0,
    voltage_v: 120,
    phases: 1,
  },
};

const circuits: CircuitsResponse = {
  circuitos_ramales: [
    {
      id_circuito: 'C001',
      name: 'circuit 1 - electrodomesticos',
      loads: [{ category: 'electrodomesticos', environment: 'Cocina' }],
      carga_total_va: 1500,
      corriente_total_a: 12.5,
      breaker: { amp: 20, poles: 1, curve: 'C' },
      conductor: { calibre_awg: 12, section_mm2: 3.31, material: 'Cu', ampacity: 20 },
      utilizacion_pct: 62.5,
      observaciones: ['1 load(s) agrupada(s)', '⚠️ Utilización superior al 80%'],
      voltage_v: 120,
      phases: 1,
    },
  ],
  resumen: {
    total_circuitos: 1,
    carga_total_va: 1500,
    corriente_total_a: 12.5,
    utilizacion_promedio_pct: 62.5,
  },
};

const feeder: FeederResponse = {
  circuitos_analisis: [
    {
      id_circuito: 'C001',
      name: 'circuit 1 - Cocina',
      current_a: 12.5,
      length_m: 20,
      caida_tension_ramal_v: 3.71,
      caida_tension_ramal_pct: 3.09,
      estado: 'ERROR',
    },
  ],
  feeder: {
    length_m: 30,
    material: 'Cu',
    section_mm2: 10,
    caida_tension_alimentador_pct: 1.68,
    caida_tension_total_max_pct: 4.77,
    estado: 'WARNING',
  },
  resumen: {
    limite_caida_ramal_pct: 3,
    limite_caida_total_pct: 5,
    circuitos_fuera_limite: 1,
    estado_general: 'ERROR',
  },
};

const grounding: GroundingResponse = {
  conductor_proteccion: { section_mm2: 10, calibre_awg: '8', material: 'Cu' },
  conductor_tierra: { section_mm2: 16, calibre_awg: '6', material: 'Cu' },
  sistema_tierra: {
    tipo_sistema: 'TN-S',
    resistencia_maxima_ohm: 25,
    numero_electrodos: 1,
    tipo_electrodo: 'Varilla de cobre',
    longitud_electrodo_m: 2.4,
    separacion_electrodos_m: 0,
  },
};

describe('CalculatorPage', () => {
  beforeEach(() => {
    vi.mocked(calcApi.rooms).mockResolvedValue(rooms);
    vi.mocked(calcApi.demand).mockResolvedValue(demand);
    vi.mocked(calcApi.circuits).mockResolvedValue(circuits);
    vi.mocked(calcApi.feeder).mockResolvedValue(feeder);
    vi.mocked(calcApi.grounding).mockResolvedValue(grounding);
    vi.mocked(calcApi.report).mockResolvedValue({ pdfBase64: btoa('%PDF'), excelBase64: btoa('PK') });
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('carries each result to the next step and shows them all at the end', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <CalculatorPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    for (const code of ['CE-01', 'CE-02', 'CE-03', 'CE-04', 'CE-05']) {
      if (code === 'CE-04') {
        expect(await screen.findByText('20 A / 1P')).toBeInTheDocument();
        expect(screen.getByText('12 AWG')).toBeInTheDocument();
        await user.clear(screen.getByLabelText('Longitud C001'));
        await user.type(screen.getByLabelText('Longitud C001'), '12.5');
        expect(screen.getByText('C001: Utilización superior al 80%')).toBeInTheDocument();
      }
      await user.click(
        await screen.findByRole('button', { name: new RegExp(`Calcular .*\\(${code}\\)`) }),
      );
    }

    expect(await screen.findByText('Total circuitos')).toBeInTheDocument();
    expect(screen.getByText('10 mm²')).toBeInTheDocument();
    expect(screen.getByText('4.77%')).toBeInTheDocument();
    expect(screen.getByText(/1 circuito\(s\) superan el 3%/)).toBeInTheDocument();
    expect(screen.getByText('Varilla de cobre')).toBeInTheDocument();
    expect(screen.getByText('16 mm² (6 AWG) Cu')).toBeInTheDocument();
    expect(screen.getByText('10 mm² (8 AWG) Cu')).toBeInTheDocument();

    // The load goes to the demand step rounded to two decimals
    expect(vi.mocked(calcApi.demand).mock.calls[0][0].cargas_por_categoria).toEqual([
      { category: 'lighting_general', carga_va: 646 },
      { category: 'electrodomesticos', carga_va: 1000.33 },
    ]);
    // Branch circuits carry the whole load: demand factors are for the feeder
    expect(vi.mocked(calcApi.circuits).mock.calls[0][0].cargas_diversificadas).toEqual([
      {
        category: 'lighting_general',
        carga_diversificada_va: 323,
        demand_factor: 1,
        environment: 'Sala',
      },
      {
        category: 'lighting_general',
        carga_diversificada_va: 323,
        demand_factor: 1,
        environment: 'Cocina',
      },
      {
        category: 'electrodomesticos',
        carga_diversificada_va: 1000.33,
        demand_factor: 1,
        environment: 'Cocina',
      },
    ]);
    expect(vi.mocked(calcApi.feeder).mock.calls[0][0]).toMatchObject({
      circuitos_ramales: [{ id_circuito: 'C001', section_mm2: 3.31, length_m: 12.5 }],
      system: { corriente_total_a: 10, carga_total_va: 1200 },
    });
    expect(vi.mocked(calcApi.grounding).mock.calls[0][0]).toMatchObject({
      feeder: { section_mm2: 10, material: 'Cu', length_m: 30 },
    });

    // Both files come from one request, built from what each step sent
    await user.click(screen.getByRole('button', { name: 'Descargar PDF' }));
    await user.click(await screen.findByRole('button', { name: 'Descargar Excel' }));
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(2);
    expect(calcApi.report).toHaveBeenCalledTimes(1);
    expect(vi.mocked(calcApi.report).mock.calls[0][0]).toEqual({
      roomsData: vi.mocked(calcApi.rooms).mock.calls[0][0],
      demandData: vi.mocked(calcApi.demand).mock.calls[0][0],
      circuitsData: vi.mocked(calcApi.circuits).mock.calls[0][0],
      feederData: vi.mocked(calcApi.feeder).mock.calls[0][0],
      groundingData: vi.mocked(calcApi.grounding).mock.calls[0][0],
      installationType: 'residencial',
      electricalSystem: 'Monofásico 120 V',
    });

    // Recalculating the first step discards everything built on it
    await user.click(screen.getByRole('button', { name: /CE-01/ }));
    await user.click(screen.getByRole('button', { name: /Calcular .*\(CE-01\)/ }));
    await user.click(await screen.findByRole('button', { name: /Fin/ }));
    expect(screen.queryByText('Total circuitos')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Descargar PDF' })).not.toBeInTheDocument();
  });

  it('starts with the rooms of a plan and keeps them when going back', async () => {
    const user = userEvent.setup();
    const space = (name: string, space_type: string, area_m2: number) => ({
      id: name,
      name,
      space_type,
      area_m2,
    });
    vi.mocked(plansApi.getResult).mockResolvedValue({
      spaces: [
        space('Cocina', 'cocina', 10.22),
        space('Sala', 'sala', 14.44),
        space('Terraza', 'balcon', 16.31),
      ],
    } as unknown as PlanResultResponse);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/calculator?planId=plan-1']}>
          <CalculatorPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/2 ambientes cargados del plano/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Terraza/ }));
    expect(screen.queryByRole('button', { name: /Terraza/ })).not.toBeInTheDocument();
    // A renamed room keeps its area
    await user.clear(screen.getByLabelText('Nombre ambiente 1'));
    await user.type(screen.getByLabelText('Nombre ambiente 1'), 'Cocina nueva');
    await user.click(screen.getByRole('button', { name: /Calcular .*\(CE-01\)/ }));

    const surfaces = [
      { name: 'Cocina nueva', area_m2: 10.22 },
      { name: 'Sala', area_m2: 14.44 },
      { name: 'Terraza', area_m2: 16.31 },
    ];
    expect(vi.mocked(calcApi.rooms).mock.calls.at(-1)![0].surfaces).toEqual(surfaces);

    await user.click(await screen.findByRole('button', { name: 'Anterior' }));
    expect(screen.getByLabelText('Nombre ambiente 1')).toHaveValue('Cocina nueva');
    expect(screen.getByLabelText('Área ambiente 3')).toHaveValue(16.31);
  });

  it('estimates the circuits from the room of the panel', async () => {
    const user = userEvent.setup();
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
    const space = (name: string, x: number, level: number, origin_x: number) => ({
      id: name,
      name,
      space_type: 'sala',
      area_m2: 12,
      vertices: [
        { x: origin_x + x, y: 0 },
        { x: origin_x + x + 4, y: 3 },
      ],
      location: { level, origin_x, origin_y: 0 },
    });
    vi.mocked(plansApi.getResult).mockResolvedValue({
      spaces: [space('Entrada', 0, 1, 68), space('Cocina', 13, 2, 96)],
    } as unknown as PlanResultResponse);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/calculator?planId=plan-1']}>
          <CalculatorPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText(/2 ambientes cargados/);
    for (const code of ['CE-01', 'CE-02', 'CE-03']) {
      await user.click(
        await screen.findByRole('button', { name: new RegExp(`Calcular .*\\(${code}\\)`) }),
      );
    }
    expect(vi.mocked(calcApi.rooms).mock.calls.at(-1)![0].surfaces).toEqual([
      { name: 'Entrada', area_m2: 12, level: 1 },
      { name: 'Cocina', area_m2: 12, level: 2 },
    ]);

    expect(await screen.findByLabelText('Longitud C001')).toHaveValue(20);
    await user.click(screen.getByLabelText('¿Dónde está el panel?'));
    await user.click(await screen.findByRole('option', { name: /Entrada/ }));
    // 1.2 up + 15 + 1.5 along the walls + one floor (2.85) + 2.4 down
    expect(screen.getByLabelText('Longitud C001')).toHaveValue(23);
  });
});
