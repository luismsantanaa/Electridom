import type {
  CategoryLoad,
  Consumption,
  DiversifiedLoad,
  DiversifiedLoadInput,
  EnvironmentResult,
} from '@shared/types/calc.types';

/** Categories of the backend demand factor table. */
export const DEMAND_CATEGORIES = [
  { value: 'lighting_general', label: 'Iluminación' },
  { value: 'tomas_generales', label: 'Tomacorrientes' },
  { value: 'electrodomesticos', label: 'Electrodomésticos' },
  { value: 'climatizacion', label: 'Climatización' },
  { value: 'especiales', label: 'Especiales' },
];

export const CONSUMPTION_TYPES: {
  value: NonNullable<Consumption['type']>;
  label: string;
}[] = [
  { value: 'electrodomestico', label: 'Electrodoméstico' },
  { value: 'toma_general', label: 'Tomacorriente' },
  { value: 'iluminacion', label: 'Iluminación' },
  { value: 'climatizacion', label: 'Climatización' },
  { value: 'especial', label: 'Especial' },
];

const round = (value: number) => Math.round(value * 100) / 100;

export function categoryLabel(category: string): string {
  return DEMAND_CATEGORIES.find((c) => c.value === category)?.label ?? category;
}

/** Adds up the load of every room by demand category. */
export function loadsByCategory(environments: EnvironmentResult[]): CategoryLoad[] {
  return DEMAND_CATEGORIES.map(({ value }) => ({
    category: value,
    carga_va: round(
      environments
        .flatMap((e) => e.cargas_por_categoria)
        .filter((c) => c.category === value)
        .reduce((sum, c) => sum + c.carga_va, 0),
    ),
  })).filter((c) => c.carga_va > 0);
}

/**
 * Splits each load among the rooms it comes from, in proportion to what each one
 * uses, so a circuit never has to take a whole category at once. Branch circuits
 * carry the whole load; the demand factor only applies to the feeder.
 */
export function splitByRoom(
  loads: DiversifiedLoad[],
  environments: EnvironmentResult[],
): DiversifiedLoadInput[] {
  return loads.flatMap(({ category, carga_original_va }) => {
    const rooms = environments
      .map((e) => ({
        environment: e.name,
        level: e.level,
        carga_va: e.cargas_por_categoria
          .filter((c) => c.category === category)
          .reduce((sum, c) => sum + c.carga_va, 0),
      }))
      .filter((room) => room.carga_va > 0);
    const total = rooms.reduce((sum, room) => sum + room.carga_va, 0);

    if (total === 0) {
      return [{ category, carga_diversificada_va: carga_original_va, demand_factor: 1 }];
    }
    return rooms.map((room) => ({
      category,
      carga_diversificada_va: round((carga_original_va * room.carga_va) / total),
      demand_factor: 1,
      environment: room.environment,
      level: room.level,
    }));
  });
}
