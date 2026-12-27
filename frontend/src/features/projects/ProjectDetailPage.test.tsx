import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from '@shared/api/projects.api';
import type { ProjectDetail, VersionDetail, VersionSummary } from '@shared/types/project.types';
import { electricHouse, gasHouse } from '@/test/fixtures/runs';
import { compareVersions, isComplete } from './compare';
import ProjectDetailPage from './ProjectDetailPage';

vi.mock('@shared/api/projects.api', () => ({
  projectsApi: {
    get: vi.fn(),
    getVersion: vi.fn(),
    update: vi.fn(),
    versionReport: vi.fn(),
    aiStatus: vi.fn(),
    askAi: vi.fn(),
  },
}));

const summary = (versionNumber: number, extra: Partial<VersionSummary> = {}): VersionSummary => ({
  versionId: `id-${versionNumber}`,
  versionNumber,
  createdAt: '2026-12-26T12:00:00.000Z',
  note: null,
  demandVA: 1000,
  legacy: false,
  ...extra,
});

const detail = (number: number, run: typeof gasHouse): VersionDetail => ({
  ...summary(number),
  projectId: 'p1',
  projectName: 'Casa',
  planId: null,
  input: run.input,
  result: run.calculation.result,
  diagram: run.calculation.diagram,
  materials: run.calculation.materials,
  aiProposal: null,
  previous: null,
});

const old: VersionDetail = {
  ...summary(1, { legacy: true }),
  projectId: 'p1',
  projectName: 'Casa',
  planId: null,
  input: null,
  result: null,
  diagram: null,
  materials: null,
  aiProposal: null,
  previous: {
    surfaces: [{ environment: 'Sala', areaM2: 20 }],
    consumptions: [{ name: 'TV', environment: 'Sala', watts: 120 }],
    connectedVA: 2120,
    demandVA: 2050,
  },
};

const VERSIONS: Record<string, VersionDetail> = {
  'id-3': detail(3, electricHouse),
  'id-2': detail(2, gasHouse),
  'id-1': old,
};

const project: ProjectDetail = {
  projectId: 'p1',
  projectName: 'Casa',
  description: 'Dos niveles',
  status: 'ACTIVE',
  createdAt: '2026-12-26T12:00:00.000Z',
  updatedAt: '2026-12-26T12:00:00.000Z',
  versions: [summary(3, { note: 'Con estufa' }), summary(2), summary(1, { legacy: true })],
};

const open = (url = '/projects/p1') => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
};

describe('ProjectDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(projectsApi.aiStatus).mockResolvedValue({ available: true, external: true, left: 9, limit: 10 });
    vi.mocked(projectsApi.get).mockResolvedValue(project);
    vi.mocked(projectsApi.getVersion).mockImplementation(async (_, id) => VERSIONS[id]);
  });

  it('opens the latest version, ready to go on in the calculator', async () => {
    open();
    expect(await screen.findByText('32,708 VA')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir en la Calculadora' })).toHaveAttribute(
      'href',
      '/calculator?projectId=p1&versionId=id-3',
    );
  });

  it('opens the version named in the address', async () => {
    open('/projects/p1?version=2');
    expect(await screen.findByText('7,221 VA')).toBeInTheDocument();
  });

  it('compares two versions', async () => {
    const user = open();
    await user.click(await screen.findByLabelText('Versión para comparar'));
    // The one of the previous engine cannot be compared
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.click(screen.getByRole('option', { name: 'v2' }));

    expect(await screen.findByRole('row', { name: /^Demanda/ })).toHaveTextContent(
      'Demanda7,221 VA32,708 VA',
    );
    expect(screen.getByRole('row', { name: /^Estufa, Cocina/ })).toHaveTextContent('1 × 12,000 W');
  });

  it('says that a version of the previous engine is incomplete, and how to complete it', async () => {
    open('/projects/p1?version=1');
    expect(await screen.findByText('2,120 VA')).toBeInTheDocument();
    expect(screen.getByText(/no guardó circuitos ni protecciones/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Completar el cálculo' })).toHaveAttribute(
      'href',
      '/calculator?projectId=p1&versionId=id-1',
    );
    // There is a complete one: the page points to it
    expect(screen.getByRole('link', { name: 'Ver la versión 3, completa' })).toHaveAttribute(
      'href',
      '/projects/p1?version=3',
    );
    expect(screen.queryByRole('button', { name: 'Reporte PDF' })).not.toBeInTheDocument();
  });

  it('lets the user take the ideas of the AI that keep the rules, one by one', async () => {
    const change = { room: 'Cocina', reason: 'Más cómodo', issues: [] };
    vi.mocked(projectsApi.askAi).mockResolvedValue({
      createdAt: '',
      model: 'recorded',
      summary: 'Dos ideas',
      changes: [
        { ...change, index: 3, equipment: 'Lavaplatos', circuit: 'Fregadero', result: { name: 'Fregadero', breaker: 20, va: 1200 } },
        {
          ...change, index: 5, equipment: 'Microondas empotrado', circuit: 'Todo junto', result: null,
          issues: [{ severity: 'error', code: 'X', message: 'Demasiada carga.' }],
        },
      ],
    });
    const user = open();
    expect(await screen.findByText(/Se envían a OpenAI/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pedir sugerencias' }));

    expect(await screen.findByText('Fregadero, 20 A (1,200 VA)')).toBeInTheDocument();
    expect(screen.getByText('Demasiada carga.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Microondas/ })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Lavaplatos/ }));
    await user.click(screen.getByRole('button', { name: 'Probar 1 en la Calculadora' }));

    const draft = JSON.parse(localStorage.getItem('dwelling-draft')!);
    expect(draft.input.equipment[3].circuit).toBe('Fregadero');
    expect(draft.input.equipment[5].circuit).toBeUndefined();
    expect(draft.project).toEqual({ id: 'p1', name: 'Casa', version: 3 });
  });

  it('says so when there is no AI', async () => {
    vi.mocked(projectsApi.aiStatus).mockResolvedValue({ available: false, external: false, left: 0, limit: 10 });
    open();
    expect(await screen.findByText(/No hay un servicio de IA/)).toBeInTheDocument();
  });

  it('renames and archives', async () => {
    vi.mocked(projectsApi.update).mockResolvedValue(project);
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.clear(screen.getByLabelText('Nombre'));
    await user.type(screen.getByLabelText('Nombre'), 'Casa azul');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(projectsApi.update).toHaveBeenCalledWith('p1', {
        projectName: 'Casa azul',
        description: 'Dos niveles',
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Archivar' }));
    await waitFor(() =>
      expect(projectsApi.update).toHaveBeenLastCalledWith('p1', { status: 'ARCHIVED' }),
    );
  });

  it('explains an empty project and one that cannot be loaded', async () => {
    vi.mocked(projectsApi.get).mockResolvedValueOnce({ ...project, versions: [] });
    open();
    expect(
      await screen.findByText('Este proyecto no tiene cálculos guardados'),
    ).toBeInTheDocument();

    vi.mocked(projectsApi.get).mockRejectedValueOnce(new Error('404'));
    open();
    expect(await screen.findByText('No se pudo cargar el proyecto.')).toBeInTheDocument();
  });
});

describe('compareVersions', () => {
  it('finds nothing between equal runs', () => {
    const version = VERSIONS['id-2'];
    expect(isComplete(version) && compareVersions(version, version)).toEqual([]);
  });
});
