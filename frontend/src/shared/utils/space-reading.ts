import type { DetectedSpace, SpaceMeasurements } from '@shared/types/plan.types';

const METHOD_LABELS: Record<string, string> = {
  room_label: 'rótulo del plano',
  text_match: 'rótulo cercano',
  text_match_fuzzy: 'rótulo cercano',
  furniture: 'muebles o escalones',
  doors: 'puertas que conecta',
  heuristic_size: 'tamaño',
  heuristic_ratio: 'forma',
  fallback: 'sin rótulo',
};

export const percent = (value: number) => `${(value * 100).toFixed(0)}%`;

export function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? method;
}

export function sizeLabel({ width_m, length_m }: SpaceMeasurements): string {
  return `${width_m.toFixed(2)} × ${length_m.toFixed(2)} m`;
}

export function measureSourceLabel(measures: SpaceMeasurements): string {
  const confirmed = [measures.width_source, measures.length_source].filter(
    (source) => source === 'dimension',
  ).length;
  if (confirmed === 2) return 'cotas del plano';
  return confirmed === 1 ? 'una cota y los muros' : 'muros dibujados';
}

/** Average confidence of the sizes, or null when no space has one. */
export function averageMeasureConfidence(spaces: DetectedSpace[]): number | null {
  const values = spaces.flatMap((s) => (s.measurements ? [s.measurements.confidence] : []));
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

export function averageNameConfidence(spaces: DetectedSpace[]): number {
  return spaces.length ? spaces.reduce((sum, s) => sum + s.confidence, 0) / spaces.length : 0;
}
