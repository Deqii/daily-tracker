import type { Stat } from '../lib/types';
import { STATS } from '../lib/types';
import type { AppState } from './state';

/**
 * The non-destructive penalty transition (issue #184; D26). Legacy data keeps its shape: the
 * `penaltyStats` flags become an empty list and the open day's requirement drops from the legacy
 * 2 back to 1 per stat without losing completions or adding requirements for stats that had none.
 * Closed days are history and are left untouched. Deterministic and idempotent, so it is safe on
 * load, on rollover, and on import.
 */
export function migratePenaltyState(state: AppState): AppState {
  let changed = false;

  const dailyQuestLog = state.dailyQuestLog.map((day) => {
    if (day.closed || day.date !== state.userState.lastRolloverDate) {
      return day;
    }

    const requiredCompletions = { ...day.requiredCompletions };
    let dayChanged = false;

    for (const stat of STATS as readonly Stat[]) {
      if (requiredCompletions[stat] > 1) {
        requiredCompletions[stat] = 1;
        dayChanged = true;
      }
    }

    if (!dayChanged) {
      return day;
    }

    changed = true;

    return { ...day, requiredCompletions };
  });

  const userState =
    state.userState.penaltyStats.length === 0
      ? state.userState
      : { ...state.userState, penaltyStats: [] };

  if (userState !== state.userState) {
    changed = true;
  }

  return changed ? { ...state, dailyQuestLog, userState } : state;
}
