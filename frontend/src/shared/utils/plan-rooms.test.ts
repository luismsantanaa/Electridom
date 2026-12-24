import { describe, expect, it } from 'vitest';
import type { DetectedSpace } from '@shared/types/plan.types';
import { planRooms } from './plan-rooms';

function space(name: string, type: string | null, area = 10, verified = false): DetectedSpace {
  return {
    id: name,
    name,
    space_type: type,
    area_m2: area,
    perimeter_m: 12,
    vertices: [],
    confidence: 0.9,
    classification_method: 'room_label',
    is_verified: verified,
  };
}

describe('planRooms', () => {
  it('keeps indoor rooms and leaves outdoor and unknown spaces out', () => {
    const { surfaces, excluded } = planRooms([
      space('Cocina', 'cocina', 10.2249),
      space('Marquesina', 'garaje', 30),
      space('Terraza', 'balcon', 16),
      space('Espacio 1', 'otro', 46),
    ]);

    expect(surfaces).toEqual([{ name: 'Cocina', area_m2: 10.22 }]);
    expect(excluded.map((e) => `${e.surface.name}: ${e.reason}`)).toEqual([
      'Marquesina: exterior o garaje',
      'Terraza: exterior o garaje',
      'Espacio 1: sin identificar',
    ]);
  });

  it('trusts an unidentified space once the user verified it', () => {
    expect(planRooms([space('Taller', 'otro', 12, true)]).surfaces).toHaveLength(1);
  });

  it('never repeats a name, because the calculation would lose that area', () => {
    const { surfaces } = planRooms([space('Baño', 'bano'), space('Baño', 'bano')]);
    expect(surfaces.map((s) => s.name)).toEqual(['Baño', 'Baño (2)']);
  });

  it('drops pieces too small to calculate', () => {
    expect(planRooms([space('Nicho', 'deposito', 0.05)]).surfaces).toEqual([]);
  });
});
