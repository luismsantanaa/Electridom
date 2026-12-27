import type { DwellingInput, Room } from '@shared/types/dwelling.types';
import type { RoomPlaces } from '@shared/utils/plan-rooms';

/** What the user is working on. It survives closing the page. */
export interface Draft {
  input: DwellingInput;
  /** Where the rooms are, when they come from a plan. */
  places: RoomPlaces;
  panelRoom: string;
  excluded: Room[];
  planId?: string;
  /** Project it was opened from, to offer saving another version there. */
  project?: { id: string; name: string; version: number };
  /** Nothing changed since it was opened or saved. */
  saved?: boolean;
  /** It comes from the previous engine, which did not ask for everything. */
  completing?: boolean;
}

export const DRAFT_KEY = 'dwelling-draft';

export const emptyDraft = (): Draft => ({
  input: {
    dwelling: 'house',
    service: '120/240',
    rooms: [],
    equipment: [],
    feeder: { lengthM: 20, material: 'Cu' },
  },
  places: {},
  panelRoom: '',
  excluded: [],
});

export const hasWork = (draft: Draft | null): draft is Draft =>
  !!draft && (draft.input.rooms.length > 0 || draft.input.equipment.length > 0);

/** Work that would be lost if something else were opened. */
export const hasUnsavedWork = (draft: Draft) => hasWork(draft) && !draft.saved;

export function readDraft(): Draft | null {
  try {
    const stored = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null;
    // Anything else is a draft of another version of the page
    return stored?.input?.rooms && stored.input.equipment
      ? { ...emptyDraft(), ...stored }
      : null;
  } catch {
    return null;
  }
}

export function storeDraft(draft: Draft): void {
  try {
    if (hasWork(draft)) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Without space to store it, the page works the same until it is closed
  }
}
