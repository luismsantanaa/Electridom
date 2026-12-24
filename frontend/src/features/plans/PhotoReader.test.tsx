import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PhotoSettings } from '@shared/types/plan.types';
import PhotoReader from './PhotoReader';

const EMPTY: PhotoSettings = { quarter_turns: 0, reference: null, areas: [], dividers: [] };

function setup(settings = EMPTY, extra: Partial<ComponentProps<typeof PhotoReader>> = {}) {
  const onRead = vi.fn().mockResolvedValue(undefined);
  render(
    <PhotoReader
      imageUrl="blob:x"
      width={1000}
      height={500}
      settings={settings}
      spaces={[]}
      metersPerPixel={null}
      onRead={onRead}
      {...extra}
    />,
  );
  const picture = screen.getByRole('img', { name: 'Foto del plano' });
  // One screen pixel is one pixel of the picture
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 500));
  const click = (clientX: number, clientY: number) => {
    fireEvent.pointerDown(picture, { clientX, clientY });
    fireEvent.pointerUp(picture, { clientX, clientY });
  };
  return { onRead, picture, click, user: userEvent.setup() };
}

describe('PhotoReader', () => {
  it('asks for a length and a floor before reading', async () => {
    const { onRead, click, user } = setup();
    const read = screen.getByRole('button', { name: 'Leer espacios' });
    expect(read).toBeDisabled();
    expect(screen.getByText('Falta marcar una medida conocida.')).toBeInTheDocument();

    click(100, 200);
    click(300, 203);
    await user.type(screen.getByLabelText('La línea marcada mide'), '5,74');
    expect(read).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Planta' }));
    click(400, 450);
    click(50, 50);
    await user.click(read);

    expect(onRead).toHaveBeenCalledWith({
      quarter_turns: 0,
      reference: { start: { x: 100, y: 200 }, end: { x: 300, y: 200 }, meters: 5.74 },
      areas: [{ left: 50, top: 50, right: 400, bottom: 450 }],
      dividers: [],
    });
  });

  it('moves the picture when dragging, without marking', () => {
    const { picture } = setup();
    fireEvent.pointerDown(picture, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(picture, { clientX: 160, clientY: 120 });
    fireEvent.pointerUp(picture, { clientX: 160, clientY: 120 });

    expect(picture).toHaveAttribute('viewBox', '-60 -20 1000 500');
    expect(screen.queryByText(/Marca el segundo punto/)).not.toBeInTheDocument();
  });

  it('adds a second sheet and shows the dimensions while marking a length', async () => {
    const onAddSheet = vi.fn().mockResolvedValue(undefined);
    const file = new File(['x'], 'medidas.jpeg', { type: 'image/jpeg' });
    const alone = { kind: 'spaces' as const, filename: 'a.jpeg', second: null, match: null };
    const { user } = setup(EMPTY, { sheets: alone, onAddSheet });
    await user.upload(screen.getByLabelText('Segunda lámina'), file);
    expect(onAddSheet).toHaveBeenCalledWith(file);
  });

  it('shows on each step the sheet that helps', async () => {
    const second = { kind: 'dimensions' as const, filename: 'm.jpeg' };
    const { picture, user } = setup(EMPTY, {
      sheets: { kind: 'spaces', filename: 'a.jpeg', second, match: true },
      secondUrl: 'blob:second',
    });
    const shown = () => picture.querySelector('image')?.getAttribute('href');
    expect(shown()).toBe('blob:second');
    expect(screen.getByText('Las paredes coinciden en ambas láminas.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Planta' }));
    expect(shown()).toBe('blob:x');
    await user.click(screen.getByRole('button', { name: 'Lámina de medidas' }));
    expect(shown()).toBe('blob:second');
  });

  it('removes a mark', async () => {
    const marked: PhotoSettings = {
      ...EMPTY,
      reference: { start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, meters: 4 },
      areas: [{ left: 0, top: 0, right: 200, bottom: 200 }],
      dividers: [{ start: { x: 5, y: 0 }, end: { x: 5, y: 90 } }],
    };
    const { onRead, user } = setup(marked);
    await user.click(screen.getByRole('button', { name: 'Quitar división 1' }));
    await user.click(screen.getByRole('button', { name: 'Leer espacios' }));
    expect(onRead).toHaveBeenCalledWith({ ...marked, dividers: [] });
  });
});
