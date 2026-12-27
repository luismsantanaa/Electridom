import type { VersionDetail } from '@shared/types/project.types';
import { conductorLabel, SERVICE_LABELS, wholeNumber } from '@shared/utils/dwelling-labels';

export interface Difference {
  concept: string;
  before: string;
  after: string;
}

type Complete = VersionDetail & {
  input: NonNullable<VersionDetail['input']>;
  result: NonNullable<VersionDetail['result']>;
  materials: NonNullable<VersionDetail['materials']>;
};

export const isComplete = (version: VersionDetail): version is Complete =>
  !!version.input && !!version.result && !!version.materials;

/** What changed between two runs, in the terms the user knows. */
export function compareVersions(before: Complete, after: Complete): Difference[] {
  const differences: Difference[] = [];
  const add = (concept: string, read: (version: Complete) => string) => {
    const [a, b] = [read(before), read(after)];
    if (a !== b) differences.push({ concept, before: a, after: b });
  };

  add('Servicio', (v) => SERVICE_LABELS[v.input.service]);
  add('Área total', (v) => `${v.input.rooms.reduce((t, r) => t + r.areaM2, 0).toFixed(2)} m²`);
  add('Ambientes', (v) => String(v.input.rooms.length));
  add('Demanda', (v) => `${wholeNumber(v.result.demand.demandVA)} VA`);
  add('Corriente', (v) => `${v.result.demand.amps} A`);
  add('Breaker principal', (v) => `${v.result.feeder.mainBreaker} A`);
  add(
    'Alimentador',
    (v) => `${conductorLabel(v.result.feeder.conductor.size)} ${v.result.feeder.conductor.material}`,
  );
  add('Circuitos', (v) => String(v.result.circuits.length));
  add('Caída total', (v) => `${v.result.feeder.totalDropPct} %`);
  add('Energía al mes', (v) =>
    v.result.energyKWhMonth === null ? '—' : `${wholeNumber(v.result.energyKWhMonth)} kWh`,
  );
  add('Por corregir', (v) => String(v.result.issues.filter((i) => i.severity === 'error').length));

  // Equipment, told apart by its name and room
  const list = (version: Complete) => {
    const items = new Map<string, string>();
    for (const e of version.input.equipment) {
      const key = `${e.name}, ${e.room}`;
      const text = `${e.quantity ?? 1} × ${wholeNumber(e.watts)} W`;
      items.set(key, items.has(key) ? `${items.get(key)} + ${text}` : text);
    }
    return items;
  };
  const [old, current] = [list(before), list(after)];
  for (const key of new Set([...old.keys(), ...current.keys()])) {
    const [a, b] = [old.get(key) ?? '—', current.get(key) ?? '—'];
    if (a !== b) differences.push({ concept: key, before: a, after: b });
  }
  return differences;
}
