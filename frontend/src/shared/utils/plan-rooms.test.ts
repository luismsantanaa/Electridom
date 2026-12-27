import { describe, expect, it } from 'vitest';
import type { DetectedSpace } from '@shared/types/plan.types';
import { planRooms, withDistances } from './plan-rooms';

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

const at = (name: string, level: number, origin_x: number, x = 2): DetectedSpace => ({
  ...space(name, 'sala'),
  vertices: [{ x: origin_x + x, y: 3 }],
  location: { level, origin_x, origin_y: 0 },
});

describe('planRooms', () => {
  it('takes every room with its kind and leaves only the unknown ones out', () => {
    const { rooms, excluded } = planRooms([
      space('Cocina', 'cocina', 10.2249),
      space('Marquesina', 'garaje', 30),
      space('Área de Lavado', 'otro', 6),
      space('Vestíbulo', null, 5),
      space('Espacio 1', 'otro', 46),
      space('Espacio 2', 'dormitorio', 12),
    ]);

    expect(rooms.map((r) => [r.name, r.areaM2, r.kind])).toEqual([
      ['Cocina', 10.22, 'cocina'],
      ['Marquesina', 30, 'garaje'],
      ['Área de Lavado', 6, 'lavanderia'],
      ['Vestíbulo', 5, 'pasillo'],
      ['Espacio 2', 12, 'dormitorio'],
    ]);
    expect(excluded.map((r) => r.name)).toEqual(['Espacio 1']);
  });

  it('trusts an unidentified space once the user verified it', () => {
    expect(planRooms([space('Taller', 'otro', 12, true)]).rooms).toHaveLength(1);
  });

  it('never repeats a name, because the calculation would reject it', () => {
    const { rooms } = planRooms([space('Baño', 'bano'), space('Baño', 'bano')]);
    expect(rooms.map((r) => r.name)).toEqual(['Baño', 'Baño (2)']);
  });

  it('places the rooms of every floor on the same origin', () => {
    const { rooms, places } = planRooms([at('Sala', 1, 68), at('Estar', 2, 96)]);

    expect(rooms.map((r) => r.level)).toEqual([1, 2]);
    expect(places).toEqual({
      Sala: { level: 1, points: [[2, 3]] },
      Estar: { level: 2, points: [[2, 3]] },
    });
  });

  it('measures the distance from the panel only to the rooms it can place', () => {
    const { rooms, places } = planRooms([at('Sala', 1, 0), at('Oficina', 1, 0, 12)]);
    const measured = withDistances([...rooms, { name: 'Patio', areaM2: 4 }], places, 'Sala');

    expect(measured[1].distanceM).toBeGreaterThan(measured[0].distanceM! + 9);
    expect(measured[2].distanceM).toBeUndefined();
    expect(withDistances(rooms, places, 'Otra')).toBe(rooms);
  });

  it('drops pieces too small to calculate', () => {
    expect(planRooms([space('Nicho', 'deposito', 0.05)]).rooms).toEqual([]);
  });
});
