import type { Circuit, Issue } from '../dwelling/engine/types';

/** What the AI suggested for a version. Never replaces the calculation. */
export interface AiProposal {
  createdAt: string;
  model: string;
  summary: string;
  changes: AiChange[];
}

export interface AiChange {
  id: string;
  /** Equipment to move, by its name and room. */
  equipment: string;
  room: string;
  /** Circuit label it should share, or its own. */
  circuit: string;
  reason: string;
  /** Problems the change would cause, found by the validator. */
  issues: Issue[];
  /** Circuit that would result. */
  result: Pick<Circuit, 'name' | 'breaker' | 'va'> | null;
}
