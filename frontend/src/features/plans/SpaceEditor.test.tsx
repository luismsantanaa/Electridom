import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { plansApi } from '@shared/api/plans.api';
import type { DetectedSpace } from '@shared/types/plan.types';
import SpaceEditor from './SpaceEditor';

vi.mock('@shared/api/plans.api', () => ({ plansApi: { updateSpace: vi.fn() } }));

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
});
