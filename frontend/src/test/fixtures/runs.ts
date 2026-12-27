import type { Calculation, DwellingInput } from '@shared/types/dwelling.types';
import runs from './runs.json';

/**
 * Real answers of the backend for two of its reference dwellings
 * (`backend/src/modules/dwelling/engine/reference-dwellings.ts`).
 */
export const { gasHouse, electricHouse } = runs as unknown as Record<
  'gasHouse' | 'electricHouse',
  { input: DwellingInput; calculation: Calculation }
>;
