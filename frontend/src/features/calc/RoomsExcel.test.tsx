import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calcApi } from '@shared/api/calc.api';
import RoomsForm from './RoomsForm';

vi.mock('@shared/api/calc.api', () => ({ calcApi: { rooms: vi.fn() } }));

const PLACE = { level: 2, points: [[0, 0], [3, 0], [3, 3]] as [number, number][] };

function setup() {
  const onComplete = vi.fn();
  vi.mocked(calcApi.rooms).mockResolvedValue({ environments: [] } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RoomsForm
        initial={{ surfaces: [{ name: 'Sala', area_m2: 20, level: 2 }], consumptions: [] }}
        places={{ Sala: PLACE }}
        onComplete={onComplete}
      />
    </QueryClientProvider>,
  );
  return { onComplete, user: userEvent.setup() };
}

async function excel(loads: (string | number)[][]): Promise<File> {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Espacios').addRows([
    ['Nombre', 'Área (m²)', 'Piso'],
    ['Sala', 21.5, 2],
    ['Cocina', 10, 1],
  ]);
  book.addWorksheet('Consumos').addRows([['Nombre', 'Ambiente', 'Tipo', 'Watts'], ...loads]);
  const data = new Uint8Array((await book.xlsx.writeBuffer()) as ArrayBuffer);
  const file = new File([data], 'casa.xlsx');
  // jsdom files cannot be read as a buffer
  file.arrayBuffer = () => Promise.resolve(data.buffer as ArrayBuffer);
  return file;
}

describe('RoomsExcel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads the file into the form after the user reviews it', async () => {
    const { onComplete, user } = setup();
    await user.upload(
      screen.getByLabelText('Archivo de Excel'),
      await excel([
        ['Nevera', 'Cocina', 'Electrodoméstico', 800],
        ['Bomba', 'Azotea', 'Especial', 750],
      ]),
    );

    expect(await screen.findByText(/2 ambientes \(31.50 m²\) y 1 consumo \(800 W\)/)).toBeVisible();
    expect(screen.getByText('Consumos, fila 3:')).toBeVisible();
    // Nothing changes until the user accepts
    expect(calcApi.rooms).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cargar las filas correctas' }));
    expect(screen.getByLabelText('Área ambiente 1')).toHaveValue(21.5);
    await user.click(screen.getByRole('button', { name: /Calcular Habitaciones/ }));

    await vi.waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(vi.mocked(calcApi.rooms).mock.calls[0][0]).toMatchObject({
      surfaces: [
        { name: 'Sala', area_m2: 21.5, level: 2 },
        { name: 'Cocina', area_m2: 10, level: 1 },
      ],
      consumptions: [
        { name: 'Nevera', environment: 'Cocina', type: 'electrodomestico', power_w: 800 },
      ],
    });
    // The room that came from the plan is still placed on it
    expect(Object.keys(onComplete.mock.calls[0][2])).toEqual(['Sala']);
  });

  it('keeps the form when the user cancels', async () => {
    const { user } = setup();
    await user.upload(screen.getByLabelText('Archivo de Excel'), await excel([]));
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(screen.getByLabelText('Área ambiente 1')).toHaveValue(20);
    expect(screen.queryByLabelText('Área ambiente 2')).not.toBeInTheDocument();
  });
});
