import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PhotoSettings } from '@shared/types/plan.types';
import PhotoReader from './PhotoReader';

const EMPTY: PhotoSettings = { quarter_turns: 0, reference: null, areas: [], dividers: [] };

function setup(settings = EMPTY) {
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
