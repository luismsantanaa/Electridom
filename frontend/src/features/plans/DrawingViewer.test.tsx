import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plansApi } from '@shared/api/plans.api';
import type { CadDrawing, DetectedSpace } from '@shared/types/plan.types';
import DrawingViewer from './DrawingViewer';
import { drawCad, drawSpaces, fitView } from './cadCanvas';

vi.mock('@shared/api/plans.api', () => ({ plansApi: { getCadDrawing: vi.fn() } }));
vi.mock('./cadCanvas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cadCanvas')>()),
  drawCad: vi.fn(),
  drawSpaces: vi.fn(),
}));

const SIZE = { width: 800, height: 600 };

const drawing: CadDrawing = {
  items: [[0, 0, 0, 'M0 0L10 0', 0, 0, 10, 0]],
  colors: ['#ffffff'],
  layers: [
    { name: 'muros', color: '#ffffff', visible: true },
    { name: 'cotas', color: '#ff0000', visible: false },
  ],
  sheets: [
    { name: 'NIVEL 1', box: [0, 0, 1e6, 1e6] },
    { name: 'NIVEL 2', box: [2e6, 0, 3e6, 1e6] },
  ],
  box: [0, 0, 3e6, 1e6],
  origin: [0, 0],
  unit: 1,
  units: 'meters',
  dxf_version: 'AC1024',
  entity_count: 1,
};

const spaces = [{ id: '1', name: 'Sala', vertices: [] }] as unknown as DetectedSpace[];

/** Arguments of the last drawing pass. */
function lastDraw() {
  const [, , , hidden, view] = vi.mocked(drawCad).mock.lastCall!;
  return { hidden: [...hidden], view };
}

describe('DrawingViewer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('Path2D', class {
      addPath() {}
    });
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(SIZE.width);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(SIZE.height);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    vi.mocked(plansApi.getCadDrawing).mockResolvedValue(drawing);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function open() {
    render(<DrawingViewer planId="p1" spaces={spaces} />);
    await screen.findByLabelText('Hoja del plano');
    await waitFor(() => expect(drawCad).toHaveBeenCalled());
  }

  it('opens the first sheet centered, with the detected spaces off', async () => {
    await open();

    expect(lastDraw().view).toEqual(fitView([0, 0, 1e6, 1e6], SIZE));
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(drawSpaces).not.toHaveBeenCalled();
  });

  it('changes sheet and shows all of them', async () => {
    const user = userEvent.setup();
    await open();

    await user.selectOptions(screen.getByLabelText('Hoja del plano'), 'NIVEL 2');
    await waitFor(() => expect(lastDraw().view).toEqual(fitView([2e6, 0, 3e6, 1e6], SIZE)));
    await user.selectOptions(screen.getByLabelText('Hoja del plano'), 'Todas las hojas');
    await waitFor(() => expect(lastDraw().view).toEqual(fitView([0, 0, 3e6, 1e6], SIZE)));
  });

  it('hides and shows layers without asking the server again', async () => {
    const user = userEvent.setup();
    await open();
    expect(lastDraw().hidden).toEqual(['cotas']); // off in the DXF itself

    await user.click(screen.getByTitle('Capas'));
    await user.click(screen.getByRole('button', { name: 'muros' }));
    await waitFor(() => expect(lastDraw().hidden.sort()).toEqual(['cotas', 'muros']));
    await user.click(screen.getByRole('button', { name: 'cotas' }));
    await waitFor(() => expect(lastDraw().hidden).toEqual(['muros']));

    expect(plansApi.getCadDrawing).toHaveBeenCalledTimes(1);
  });

  it('zooms and goes back to the fitted view', async () => {
    const user = userEvent.setup();
    await open();
    const fitted = lastDraw().view;

    await user.click(screen.getByTitle('Acercar'));
    expect(await screen.findByText('130%')).toBeInTheDocument();
    await user.click(screen.getByTitle('Ajustar vista'));
    await waitFor(() => expect(lastDraw().view).toEqual(fitted));
  });

  it('shows the detected spaces on demand', async () => {
    const user = userEvent.setup();
    await open();

    await user.click(screen.getByTitle('Espacios detectados'));

    await waitFor(() => expect(drawSpaces).toHaveBeenCalled());
  });

  it('fills the window even when the browser ignores the full screen request', async () => {
    const user = userEvent.setup();
    await open();

    await user.click(screen.getByTitle('Pantalla completa'));
    const exit = await screen.findByTitle('Salir de pantalla completa');
    expect(exit.closest('.fixed.inset-0')).not.toBeNull();

    await user.keyboard('{Escape}');
    expect(await screen.findByTitle('Pantalla completa')).toBeInTheDocument();
  });

  it('reports a failed load', async () => {
    vi.mocked(plansApi.getCadDrawing).mockRejectedValue(new Error('sin conexión'));
    render(<DrawingViewer planId="p1" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('sin conexión');
  });
});
