import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dwellingApi } from '@shared/api/dwelling.api';
import { plansApi } from '@shared/api/plans.api';
import { projectsApi } from '@shared/api/projects.api';
import type { DwellingInput } from '@shared/types/dwelling.types';
import * as files from '@shared/utils/download';
import { electricHouse, gasHouse } from '@/test/fixtures/runs';
import CalculatorPage from './CalculatorPage';
import { DRAFT_KEY, emptyDraft } from './draft';

vi.mock('@shared/api/dwelling.api', () => ({
  dwellingApi: { calculate: vi.fn(), report: vi.fn(), catalog: vi.fn(), addToCatalog: vi.fn(), setMaterialPrice: vi.fn() },
}));
vi.mock('@shared/api/plans.api', () => ({ plansApi: { getResult: vi.fn() } }));
vi.mock('@shared/api/projects.api', () => ({
  projectsApi: { list: vi.fn(), create: vi.fn(), addVersion: vi.fn(), getVersion: vi.fn() },
}));

/** `resume`: another page of the application left the work ready to go on. */
const open = (url = '/calculator', resume = false) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter
        initialEntries={[resume ? { pathname: url, state: { resume } } : url]}
      >
        <CalculatorPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
};

const keep = (input: DwellingInput) =>
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...emptyDraft(), input }));

const plan = {
  spaces: [
    {
      id: '1', name: 'Cocina', space_type: 'cocina', area_m2: 12, perimeter_m: 14, confidence: 0.9,
      classification_method: 'room_label', is_verified: false,
      vertices: [{ x: 0, y: 0 }, { x: 4, y: 3 }],
      location: { level: 1, origin_x: 0, origin_y: 0 },
    },
    {
      id: '2', name: 'Baño', space_type: 'bano', area_m2: 4, perimeter_m: 8, confidence: 0.9,
      classification_method: 'room_label', is_verified: false,
      vertices: [{ x: 10, y: 0 }, { x: 12, y: 2 }],
      location: { level: 1, origin_x: 0, origin_y: 0 },
    },
    {
      id: '3', name: 'Espacio 1', space_type: 'otro', area_m2: 7, perimeter_m: 8, confidence: 0.4,
      classification_method: 'none', is_verified: false, vertices: [],
    },
  ],
};

describe('CalculatorPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(dwellingApi.catalog).mockResolvedValue([
      { name: 'Estufa eléctrica', kind: 'cooking', watts: 12000, connection: '240' },
    ]);
    vi.mocked(dwellingApi.calculate).mockResolvedValue(gasHouse.calculation);
    vi.mocked(projectsApi.list).mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 100, totalPages: 0 });
  });

  it('asks for the room of an item when there are several', async () => {
    const user = open(undefined, true);
    for (const [n, name] of ['Sala', 'Cocina'].entries()) {
      await user.click(screen.getByRole('button', { name: 'Agregar ambiente' }));
      await user.type(screen.getByLabelText(`Nombre ambiente ${n + 1}`), name);
      await user.type(screen.getByLabelText(`Área ambiente ${n + 1}`), '12');
    }
    await user.click(screen.getByRole('button', { name: 'Agregar equipo' }));
    await user.type(screen.getByLabelText('Equipo 1'), 'Estufa eléctrica');
    expect(screen.getByText('Elige el ambiente de: Estufa eléctrica.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Calcular' })).toBeDisabled();

    await user.click(screen.getByLabelText('Ambiente del equipo 1'));
    await user.click(await screen.findByRole('option', { name: 'Cocina' }));
    expect(screen.getByRole('button', { name: 'Calcular' })).toBeEnabled();
  });

  it('goes from an empty page to the results, and saves them as a project', async () => {
    const user = open(undefined, true);
    expect(screen.getByRole('button', { name: 'Calcular' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Agregar ambiente' }));
    await user.type(screen.getByLabelText('Nombre ambiente 1'), 'Cocina ');
    await user.type(screen.getByLabelText('Área ambiente 1'), '12.5');
    await user.click(screen.getByRole('button', { name: 'Agregar equipo' }));
    await user.type(screen.getByLabelText('Equipo 1'), 'Estufa eléctrica');
    // Its typical data comes from the catalog
    expect(screen.getByLabelText('Watts del equipo 1')).toHaveValue(12000);
    expect(screen.getByLabelText('Conexión del equipo 1')).toHaveTextContent('240 V');
    // There is only one room it can be in
    expect(screen.getByLabelText('Ambiente del equipo 1')).toHaveTextContent('Cocina');
    await user.click(screen.getByRole('button', { name: 'Calcular' }));

    expect(await screen.findByText('7,221 VA')).toBeInTheDocument();
    const sent = vi.mocked(dwellingApi.calculate).mock.calls[0][0];
    expect(sent).toMatchObject({
      service: '120/240',
      rooms: [{ name: 'Cocina', areaM2: 12.5 }],
      equipment: [{ name: 'Estufa eléctrica', kind: 'cooking', watts: 12000, connection: '240' }],
    });

    vi.mocked(projectsApi.create).mockResolvedValue({
      projectId: 'p1', projectName: 'Casa García', description: null, status: 'ACTIVE',
      createdAt: '', updatedAt: '', versions: [],
    });
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await user.type(screen.getByLabelText('Nombre del proyecto'), 'Casa García');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByRole('link', { name: 'Casa García, versión 1' })).toHaveAttribute(
      'href',
      '/projects/p1?version=1',
    );
    expect(vi.mocked(projectsApi.create).mock.calls[0][0]).toMatchObject({
      projectName: 'Casa García',
      version: { input: sent },
    });
  });

  it('shows every part of the results from the same calculation', async () => {
    keep(electricHouse.input);
    vi.mocked(dwellingApi.calculate).mockResolvedValue(electricHouse.calculation);
    const user = open(undefined, true);
    await user.click(await screen.findByRole('button', { name: 'Calcular' }));

    expect(await screen.findByText('32,708 VA')).toBeInTheDocument();
    expect(screen.getByText('No hay errores que corregir', { exact: false })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Demanda' }));
    expect(screen.getByRole('row', { name: /Cocina eléctrica/ })).toHaveTextContent('8,000');

    const { circuits } = electricHouse.calculation.result;
    await user.click(screen.getByRole('tab', { name: `Circuitos (${circuits.length})` }));
    expect(screen.getAllByRole('row')).toHaveLength(circuits.length + 2);

    await user.click(screen.getByRole('tab', { name: 'Protecciones' }));
    expect(screen.getByRole('row', { name: /Baños/ })).toHaveTextContent('Sí, 210.8(A)');

    await user.click(screen.getByRole('tab', { name: 'Unifilar' }));
    expect(screen.getByRole('img', { name: /Diagrama unifilar/ })).toHaveAttribute(
      'src',
      expect.stringContaining('data:image/svg+xml'),
    );

    const download = vi.spyOn(files, 'downloadBlob').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Descargar datos (JSON)' }));
    expect(download).toHaveBeenCalledWith(expect.any(Blob), 'unifilar-vivienda.json');
    download.mockRestore();
  });

  it('points to the circuit of each problem', async () => {
    keep(gasHouse.input);
    const [first] = gasHouse.calculation.result.circuits;
    vi.mocked(dwellingApi.calculate).mockResolvedValue({
      ...gasHouse.calculation,
      result: {
        ...gasHouse.calculation.result,
        issues: [{ severity: 'error', code: 'X', message: 'Muy cargado.', circuit: first.id }],
      },
    });
    const user = open(undefined, true);
    await user.click(await screen.findByRole('button', { name: 'Calcular' }));
    await user.click(await screen.findByRole('button', { name: `Ver ${first.id}` }));

    expect(document.getElementById(`circuit-${first.id}`)).toHaveClass('bg-primary/10');
  });

  it('starts with the rooms of a plan and measures the distance from the panel', async () => {
    vi.mocked(plansApi.getResult).mockResolvedValue(plan as never);
    const user = open('/calculator?planId=plan-1');

    expect(await screen.findByLabelText('Nombre ambiente 1')).toHaveValue('Cocina');
    expect(screen.getByLabelText('Tipo ambiente 2')).toHaveTextContent('Baño');
    await user.click(screen.getByRole('button', { name: /Espacio 1 · 7.0 m²/ }));
    expect(screen.getByLabelText('Nombre ambiente 3')).toHaveValue('Espacio 1');

    await user.click(screen.getByLabelText('¿Dónde está el panel?'));
    await user.click(await screen.findByRole('option', { name: 'Cocina · piso 1' }));
    const distance = (n: number) =>
      Number((screen.getByLabelText(`Distancia al panel del ambiente ${n}`) as HTMLInputElement).value);
    expect(distance(2)).toBeGreaterThan(distance(1));
    // Not on the plan: nothing is made up
    expect(distance(3)).toBe(0);
  });

  it('shows no rooms until the user goes on with what was left', async () => {
    keep(gasHouse.input);
    const user = open();
    expect(await screen.findByText('Dejaste un cálculo sin guardar')).toBeInTheDocument();
    expect(screen.queryByLabelText('Nombre ambiente 1')).not.toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continuarlo' }));
    expect(screen.getByLabelText('Nombre ambiente 1')).toHaveValue('Sala');
    cleanup();

    const again = open();
    await again.click(
      await screen.findByRole('button', { name: 'Descartarlo y empezar de nuevo' }),
    );
    expect(screen.queryByLabelText('Nombre ambiente 1')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agregar ambiente' })).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('starts empty when what was open is already saved in its project', () => {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ ...emptyDraft(), input: gasHouse.input, saved: true }),
    );
    open();
    expect(screen.queryByText('Dejaste un cálculo sin guardar')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Nombre ambiente 1')).not.toBeInTheDocument();
  });

  it('asks before replacing the work with a plan', async () => {
    keep(gasHouse.input);
    vi.mocked(plansApi.getResult).mockResolvedValue(plan as never);
    const user = open('/calculator?planId=plan-1');
    expect(await screen.findByText('Tienes un cálculo sin guardar')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Seguir con lo que tenía' }));
    expect(screen.getByLabelText('Nombre ambiente 1')).toHaveValue('Sala');
  });

  it('estimates the materials, and takes the price of the user', async () => {
    keep(electricHouse.input);
    vi.mocked(dwellingApi.calculate).mockResolvedValue(electricHouse.calculation);
    vi.mocked(dwellingApi.setMaterialPrice).mockResolvedValue();
    const user = open(undefined, true);
    await user.click(await screen.findByRole('button', { name: 'Calcular' }));
    await user.click(await screen.findByRole('tab', { name: 'Materiales' }));

    const rod = () => screen.getByRole('row', { name: /Varilla de tierra/ });
    expect(rod()).toHaveTextContent('2 unidades');
    expect(rod()).toHaveTextContent('Sin precio');
    const { lines } = electricHouse.calculation.materials;
    const missing = lines.filter((l) => !l.reference).length;
    expect(screen.getByText(new RegExp(`Faltan ${missing} materiales`))).toBeInTheDocument();

    const price = within(rod()).getByRole('spinbutton');
    await user.type(price, '1200');
    await user.click(within(rod()).getByRole('button', { name: /Guardar el precio/ }));
    await waitFor(() => expect(rod()).toHaveTextContent('2,400'));
    expect(dwellingApi.setMaterialPrice).toHaveBeenCalledTimes(1);
    expect(dwellingApi.setMaterialPrice).toHaveBeenCalledWith('ground-rod', 1200);
    expect(rod()).toHaveTextContent('Guardado');
    expect(screen.getByText(new RegExp(`Faltan ${missing - 1} materiales`))).toBeInTheDocument();

    // The other tabs do not lose it
    await user.click(screen.getByRole('tab', { name: 'Demanda' }));
    await user.click(screen.getByRole('tab', { name: 'Materiales' }));
    expect(within(rod()).getByRole('spinbutton')).toHaveValue(1200);
    await user.clear(within(rod()).getByRole('spinbutton'));
    await user.tab();
    await waitFor(() => expect(rod()).toHaveTextContent('—'));
    expect(dwellingApi.setMaterialPrice).toHaveBeenLastCalledWith('ground-rod', null);
  });

  it('reopens a saved version and saves the change as another one', async () => {
    vi.mocked(projectsApi.getVersion).mockResolvedValue({
      versionId: 'v1', versionNumber: 3, createdAt: '', note: null, demandVA: 1, legacy: false,
      projectId: 'p1', projectName: 'Casa azul', planId: null, input: gasHouse.input,
      result: gasHouse.calculation.result, diagram: '', materials: gasHouse.calculation.materials, aiProposal: null, previous: null,
    });
    vi.mocked(projectsApi.addVersion).mockResolvedValue({ projectName: 'Casa azul', versionNumber: 4 } as never);
    const user = open('/calculator?projectId=p1&versionId=v1');

    expect(await screen.findByRole('link', { name: 'Casa azul, versión 3' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Calcular' }));
    await user.click(await screen.findByRole('button', { name: 'Guardar' }));
    await user.type(screen.getByLabelText('Nota (opcional)'), 'Otra bomba');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Guardar' }));

    await waitFor(() =>
      expect(projectsApi.addVersion).toHaveBeenCalledWith('p1', {
        input: gasHouse.input,
        note: 'Otra bomba',
        planId: undefined,
      }),
    );
    expect(await screen.findByRole('link', { name: 'Casa azul, versión 4' })).toBeInTheDocument();
  });

  it('says when the data belongs to no project, and lets the user open one', async () => {
    keep(gasHouse.input);
    vi.mocked(projectsApi.list).mockResolvedValue({
      data: [{
        projectId: 'p1', projectName: 'Casa azul', description: null, status: 'ACTIVE',
        createdAt: '', updatedAt: '',
        latestVersion: { versionId: 'v1', versionNumber: 3, createdAt: '', note: null, demandVA: 1, legacy: false },
      }],
      total: 1, page: 1, pageSize: 100, totalPages: 1,
    });
    vi.mocked(projectsApi.getVersion).mockResolvedValue({
      versionId: 'v1', versionNumber: 3, createdAt: '', note: null, demandVA: 1, legacy: false,
      projectId: 'p1', projectName: 'Casa azul', planId: null, input: electricHouse.input,
      result: electricHouse.calculation.result, diagram: '', materials: gasHouse.calculation.materials, aiProposal: null, previous: null,
    });
    const user = open(undefined, true);
    expect(screen.getByText('Sin proyecto')).toBeInTheDocument();

    await user.click(await screen.findByLabelText('Abrir un proyecto'));
    await user.click(await screen.findByRole('option', { name: 'Casa azul (v3)' }));
    await user.click(await screen.findByRole('button', { name: 'Abrir el proyecto guardado' }));

    expect(await screen.findByRole('link', { name: 'Casa azul, versión 3' })).toBeInTheDocument();
    expect(screen.queryByText('Sin proyecto')).not.toBeInTheDocument();
    expect(screen.getByText('Sin cambios')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver sus cálculos' })).toHaveAttribute(
      'href',
      '/projects/p1?version=3',
    );
    await user.type(screen.getByLabelText('Área ambiente 1'), '1');
    expect(screen.getByText('Con cambios sin guardar')).toBeInTheDocument();
  });

  it('completes a version of the previous engine with the current one', async () => {
    vi.mocked(projectsApi.getVersion).mockResolvedValue({
      versionId: 'v1', versionNumber: 1, createdAt: '', note: null, demandVA: 1, legacy: true,
      projectId: 'p1', projectName: 'Casa azul', planId: null, input: null,
      result: null, diagram: null, materials: null, aiProposal: null,
      previous: {
        surfaces: [{ environment: 'Sala', areaM2: 20 }, { environment: 'Cocina', areaM2: 9 }],
        consumptions: [
          { name: 'Aire 12,000 Btu', environment: 'Sala', watts: 1450, type: 'climatizacion' },
          { name: 'Luces', environment: 'Sala', watts: 50, type: 'iluminacion' },
          { name: 'Extractor de Grasa', environment: 'Cocina', watts: 250, type: 'electrodomestico' },
        ],
        connectedVA: 1, demandVA: 1,
      },
    });
    const user = open('/calculator?projectId=p1&versionId=v1');
    expect(await screen.findByText(/versión anterior no guardaba/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Calcular' }));
    await waitFor(() => expect(dwellingApi.calculate).toHaveBeenCalled());
    expect(vi.mocked(dwellingApi.calculate).mock.calls[0][0]).toMatchObject({
      service: '120/240',
      rooms: [{ name: 'Sala', areaM2: 20 }, { name: 'Cocina', areaM2: 9 }],
      equipment: [
        { name: 'Aire 12,000 Btu', room: 'Sala', kind: 'cooling', watts: 1450, connection: '240' },
        { name: 'Luces', room: 'Sala', kind: 'lighting', watts: 50 },
        // It may not share the circuits of the kitchen outlets
        { name: 'Extractor de Grasa', room: 'Cocina', kind: 'fixed', watts: 250 },
      ],
    });
  });

  it('moves the equipment with its room when it is renamed', async () => {
    keep(gasHouse.input);
    const user = open(undefined, true);
    const name = await screen.findByLabelText('Nombre ambiente 10');
    expect(name).toHaveValue('Marquesina');
    await user.clear(name);
    await user.type(name, 'Garaje');
    expect(screen.getByLabelText('Ambiente del equipo 2')).toHaveTextContent('Garaje');
  });

  it('tells what the server found wrong', async () => {
    keep(gasHouse.input);
    vi.mocked(dwellingApi.calculate).mockRejectedValue({
      response: { data: { message: 'El espacio "Sala" está repetido' } },
    });
    const user = open(undefined, true);
    await user.click(await screen.findByRole('button', { name: 'Calcular' }));
    expect(await screen.findByText('El espacio "Sala" está repetido')).toBeInTheDocument();
  });
});
