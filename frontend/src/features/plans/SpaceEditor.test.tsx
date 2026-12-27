import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { plansApi } from '@shared/api/plans.api';
import type { DetectedSpace } from '@shared/types/plan.types';
import SpaceEditor from './SpaceEditor';

vi.mock('@shared/api/plans.api', () => ({ plansApi: { updateSpace: vi.fn(), mergeSpaces: vi.fn(), splitSpace: vi.fn() } }));

function space(id: string, name: string, space_type: string | null): DetectedSpace {
  return {
    id,
    name,
    space_type,
    area_m2: 10,
    perimeter_m: 13,
    vertices: [],
    confidence: 0.9,
    classification_method: 'room_label',
    is_verified: false,
  };
}

function Harness({ initial }: { initial: DetectedSpace[] }) {
  const [spaces, setSpaces] = useState(initial);
  return <SpaceEditor planId="plan-1" spaces={spaces} onSpacesChange={setSpaces} />;
}

describe('SpaceEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the name of each space, not its type', () => {
    render(
      <Harness
        initial={[
          space('1', 'Dormitorio 1', 'dormitorio'),
          space('2', 'Dormitorio 2', 'dormitorio'),
          space('3', 'Espacio 1', 'otro'),
        ]}
      />,
    );

    for (const name of ['Dormitorio 1', 'Dormitorio 2', 'Espacio 1']) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.queryByText('Otro')).not.toBeInTheDocument();
  });

  it('falls back to the type when the space has no name', () => {
    render(<Harness initial={[space('1', '', 'bano'), space('2', '  ', null)]} />);

    expect(screen.getByText('Baño')).toBeInTheDocument();
    expect(screen.getByText('Sin clasificar')).toBeInTheDocument();
  });

  it('shows the new name after renaming a space', async () => {
    const user = userEvent.setup();
    const original = space('1', 'Espacio 1', 'otro');
    vi.mocked(plansApi.updateSpace).mockResolvedValue({ ...original, name: 'Taller' });
    render(<Harness initial={[original]} />);

    await user.click(screen.getByText('Espacio 1'));
    const input = screen.getByLabelText('Nombre del espacio');
    await user.clear(input);
    await user.type(input, 'Taller');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Taller')).toBeInTheDocument();
    expect(plansApi.updateSpace).toHaveBeenCalledWith('plan-1', '1', { name: 'Taller' });
  });

  it('names the space it is about to delete', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[space('1', 'Dormitorio 2', 'dormitorio')]} />);

    await user.click(screen.getByRole('button', { name: 'Eliminar Dormitorio 2' }));

    expect(within(screen.getByRole('dialog')).getByText(/Dormitorio 2/)).toBeInTheDocument();
  });

  it('tells how sure the size is apart from the name', () => {
    const measured = {
      ...space('1', 'Espacio 1', 'otro'),
      confidence: 0.3,
      classification_method: 'fallback',
      measurements: {
        width_m: 3.8,
        length_m: 3.4,
        width_source: 'dimension' as const,
        length_source: 'geometry' as const,
        confidence: 0.95,
      },
    };
    render(<Harness initial={[measured]} />);

    expect(screen.getByText('3.80 × 3.40 m').parentElement).toHaveTextContent(
      '3.80 × 3.40 m · 95% · una cota y los muros',
    );
    expect(screen.getByText(/Nombre: 30% · sin rótulo/)).toBeInTheDocument();
  });

  const square = (x: number) =>
    [[x, 0], [x + 4, 0], [x + 4, 3], [x, 3]].map(([a, b]) => ({ x: a, y: b }));

  it('joins the chosen spaces in place of the first one', async () => {
    const user = userEvent.setup();
    const joined = { ...space('9', 'Sala', 'sala'), area_m2: 21 };
    vi.mocked(plansApi.mergeSpaces).mockResolvedValue(joined);
    render(
      <Harness initial={[space('1', 'Sala', 'sala'), space('2', 'Comedor', 'comedor'), space('3', 'Baño', 'bano')]} />,
    );
    await user.click(screen.getByLabelText('Elegir Sala para unir'));
    expect(screen.getByRole('button', { name: 'Unir' })).toBeDisabled();
    await user.click(screen.getByLabelText('Elegir Comedor para unir'));
    await user.click(screen.getByRole('button', { name: 'Unir 2' }));

    expect(plansApi.mergeSpaces).toHaveBeenCalledWith('plan-1', ['1', '2']);
    expect(await screen.findByText('21.0 m²')).toBeInTheDocument();
    expect(screen.queryByText('Comedor')).not.toBeInTheDocument();
    expect(screen.getByText('Baño')).toBeInTheDocument();
  });

  it('divides a space where the line is, naming each side', async () => {
    const user = userEvent.setup();
    const room = { ...space('1', 'Dormitorio', 'dormitorio'), vertices: square(2), area_m2: 12 };
    vi.mocked(plansApi.splitSpace).mockResolvedValue([
      space('8', 'Closet', 'closet'),
      space('9', 'Dormitorio', 'dormitorio'),
    ]);
    render(<Harness initial={[room]} />);
    await user.click(screen.getByLabelText('Dividir Dormitorio'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Izquierda: 6.00 m²')).toHaveValue('Dormitorio A');

    await user.click(within(dialog).getByRole('tab', { name: 'Arriba y abajo' }));
    const top = within(dialog).getByLabelText('Arriba: 6.00 m²');
    await user.clear(top);
    await user.type(top, 'Closet');
    await user.click(within(dialog).getByRole('button', { name: 'Dividir' }));

    // On a drawing the server names first what is below the line
    expect(plansApi.splitSpace).toHaveBeenCalledWith('plan-1', '1', {
      start: [2, 1.5],
      end: [6, 1.5],
      names: ['Dormitorio B', 'Closet'],
    });
    expect(await screen.findByText('Closet')).toBeInTheDocument();
  });
});
