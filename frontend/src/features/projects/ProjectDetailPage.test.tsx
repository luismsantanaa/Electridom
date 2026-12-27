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
  projectsApi: { get: vi.fn(), getVersion: vi.fn(), update: vi.fn(), versionReport: vi.fn() },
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

  it('shows what the previous engine saved, without offering to reopen it', async () => {
    open('/projects/p1?version=1');
    expect(await screen.findByText('2,120 VA')).toBeInTheDocument();
    expect(screen.getByText(/motor anterior/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Abrir en la Calculadora' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reporte PDF' })).not.toBeInTheDocument();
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
