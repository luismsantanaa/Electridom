import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import ScreenBoundary from './ScreenBoundary';

function Broken(): never {
  throw new Error('boom');
}

afterEach(() => vi.restoreAllMocks());

it('tells that a screen failed, and lets the user go to another one', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(
    <MemoryRouter initialEntries={['/a']}>
      <Link to="/b">Otra</Link>
      <ScreenBoundary>
        <Routes>
          <Route path="/a" element={<Broken />} />
          <Route path="/b" element={<p>Bien</p>} />
        </Routes>
      </ScreenBoundary>
    </MemoryRouter>,
  );
  expect(screen.getByText('Esta pantalla falló')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('link', { name: 'Otra' }));
  expect(screen.getByText('Bien')).toBeInTheDocument();
});
