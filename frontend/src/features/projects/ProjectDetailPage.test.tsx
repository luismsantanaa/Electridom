import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from '@shared/api/projects.api';
import type { ProjectExport, ProjectVersionDetail } from '@shared/types/project.types';
import ProjectDetailPage from './ProjectDetailPage';

vi.mock('@shared/api/projects.api', () => ({ projectsApi: { export: vi.fn() } }));

const mockExport = vi.mocked(projectsApi.export);
const DEFAULT_RULE = 'rule LUZ_VA_POR_M2 usa value por defecto (100). TODO validar con RIE RD.';

function version(versionNumber: number, totalVA: number, note?: string): ProjectVersionDetail {
  return {
    versionId: `version-${versionNumber}`,
    versionNumber,
    createdAt: '2026-12-26T12:00:00.000Z',
    note,
    input: {
      surfaces: [
        { environment: 'Cocina', areaM2: 10.5 },
        { environment: 'Sala', areaM2: 20 },
      ],
      consumptions: [
        { name: 'Nevera', environment: 'Cocina', watts: 600 },
        { name: 'TV', environment: 'Sala', watts: 120 },
      ],
      opciones: { tensionV: 120, monofasico: true },
    },
    output: {
      cargasPorAmbiente: [
        { environment: 'Cocina', iluminacionVA: 1050.0000000000002, tomasVA: 600, cargasFijasVA: 0, totalVA: 1650 },
        { environment: 'Sala', iluminacionVA: 2000, tomasVA: 120, cargasFijasVA: 0, totalVA: 2120 },
      ],
      totales: { totalConectadaVA: totalVA, demandaEstimadaVA: totalVA - 70 },
      warnings: [DEFAULT_RULE, DEFAULT_RULE],
    },
  };
}

function project(versions: ProjectVersionDetail[]): ProjectExport {
  return {
    project: {
      projectId: 'p1',
      projectName: 'Casa de prueba',
      status: 'ACTIVE',
      createdAt: '2026-12-26T12:00:00.000Z',
      updatedAt: '2026-12-26T12:00:00.000Z',
    },
    versions,
  };
}

function renderPage(url = '/projects/p1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProjectDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the latest version with its totals and loads by space', async () => {
    mockExport.mockResolvedValueOnce(project([version(1, 3000), version(2, 3770, 'Corregidos')]));
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Casa de prueba' })).toBeInTheDocument();
    expect(mockExport).toHaveBeenCalledWith('p1');
    expect(screen.getByText('Corregidos')).toBeInTheDocument();
    expect(screen.getByText('3,770 VA')).toBeInTheDocument();
    expect(screen.getByText('3,700 VA')).toBeInTheDocument();
    expect(screen.getByText('30.50 m²')).toBeInTheDocument();

    const kitchen = screen.getByRole('row', { name: /Cocina/ });
    expect(within(kitchen).getByText('10.50')).toBeInTheDocument();
    expect(within(kitchen).getByText('1,050')).toBeInTheDocument();
    expect(within(kitchen).getByText('1,650')).toBeInTheDocument();
  });

  it('opens the version named in the address', async () => {
    mockExport.mockResolvedValueOnce(project([version(1, 3000), version(2, 3770)]));
    renderPage('/projects/p1?version=1');

    expect(await screen.findByText('3,000 VA')).toBeInTheDocument();
    expect(screen.queryByText('3,770 VA')).not.toBeInTheDocument();
  });

  it('lists the appliances saved with the version', async () => {
    mockExport.mockResolvedValueOnce(project([version(1, 3770)]));
    renderPage();

    await userEvent.click(await screen.findByRole('tab', { name: /Aparatos/ }));

    const fridge = screen.getByRole('row', { name: /Nevera/ });
    expect(within(fridge).getByText('Cocina')).toBeInTheDocument();
    expect(within(fridge).getByText('600')).toBeInTheDocument();
  });

  it('shows a repeated warning once, in plain words', async () => {
    mockExport.mockResolvedValueOnce(project([version(1, 3770)]));
    renderPage();

    expect(await screen.findAllByText(/LUZ_VA_POR_M2/)).toHaveLength(1);
    expect(screen.queryByText(/TODO/)).not.toBeInTheDocument();
  });

  it('marks only the versions saved with the old formula', async () => {
    const current = version(2, 3770);
    current.output.warnings = [];
    mockExport.mockResolvedValue(project([version(1, 3000), current]));

    renderPage('/projects/p1?version=1');
    expect(await screen.findByText(/fórmula anterior/)).toBeInTheDocument();
    cleanup();

    renderPage();
    expect(await screen.findByText('3,770 VA')).toBeInTheDocument();
    expect(screen.queryByText(/fórmula anterior/)).not.toBeInTheDocument();
  });

  it('says so when the project has no calculations', async () => {
    mockExport.mockResolvedValueOnce(project([]));
    renderPage();

    expect(await screen.findByText('Este proyecto no tiene cálculos guardados')).toBeInTheDocument();
  });

  it('says so when the project cannot be loaded', async () => {
    mockExport.mockRejectedValueOnce(new Error('404'));
    renderPage();

    expect(await screen.findByText('No se pudo cargar el proyecto.')).toBeInTheDocument();
  });
});
