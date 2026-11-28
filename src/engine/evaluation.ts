import type { Stat } from '../lib/types';
import { STATS } from '../lib/types';
import type { StatXP } from './balance';
import { zeroCounts } from './day';
import type { DayRow } from './row-penalty';

/**
 * The required completion count per stat for a day: 0 for a stat that is not quest-active, otherwise
 * 1 (PRD §7.4; D26 removed the 2x requirement). Always returns all five stats.
 */
export function buildRequired(questStats: readonly Stat[]): Record<Stat, number> {
  const questActive = new Set(questStats);

  return STATS.reduce<Record<Stat, number>>((required, stat) => {
    required[stat] = questActive.has(stat) ? 1 : 0;

    return required;
  }, zeroCounts());
}

export interface DayEvaluation {
  missed: Stat[];
  satisfied: Stat[];
}

/**
 * Splits the day's quest-active stats into missed and satisfied. Only stats with `required > 0` are
 * considered, and a stat is missed when `actual < required`. Both lists follow the fixed stat order
 * STR, VIT, INT, DISC, SOC. Kept for the stat-level history view; the penalty itself is per row.
 */
export function evaluateDay(
  required: Readonly<Record<Stat, number>>,
  actual: Readonly<Record<Stat, number>>
): DayEvaluation {
  const missed: Stat[] = [];
  const satisfied: Stat[] = [];

  for (const stat of STATS) {
    if (required[stat] <= 0) {
      continue;
    }

    if (actual[stat] >= required[stat]) {
      satisfied.push(stat);
    } else {
      missed.push(stat);
    }
  }

  return { missed, satisfied };
}

export interface PenaltyState {
  readonly lifetimeXP: number;
  readonly wallet: number;
  readonly statXP: Readonly<StatXP>;
}

export interface StatDeduction {
  readonly stat: Stat;
  readonly deducted: number;
}

export interface RowPenaltyResult {
  readonly lifetimeXP: number;
  readonly wallet: number;
  readonly statXP: Record<Stat, number>;
  readonly xpDeducted: number;
  readonly walletDeducted: number;
  readonly statXPDeducted: StatDeduction[];
  readonly nominalDeduction: number;
}

/**
 * Deducts every missed row's points from the row's stat and from Lifetime XP and Wallet, with each
 * pool floored separately at 0 (PRD §7.4; D26). Lifetime XP and Wallet share one total; each stat's
 * `statXP` takes only its own rows. The input is never mutated.
 */
export function applyRowPenalty(
  state: PenaltyState,
  missedRows: readonly DayRow[]
): RowPenaltyResult {
  const nominalDeduction = missedRows.reduce((sum, row) => sum + row.points, 0);
  const xpDeducted = Math.min(state.lifetimeXP, nominalDeduction);
  const walletDeducted = Math.min(state.wallet, nominalDeduction);

  const pointsByStat = zeroCounts();

  for (const row of missedRows) {
    pointsByStat[row.stat] += row.points;
  }

  const statXPDeducted: StatDeduction[] = [];
  const statXP = zeroCounts();

  for (const stat of STATS) {
    const deducted = Math.min(state.statXP[stat], pointsByStat[stat]);
    statXP[stat] = state.statXP[stat] - deducted;

    if (deducted > 0) {
      statXPDeducted.push({ stat, deducted });
    }
  }

  return {
    lifetimeXP: state.lifetimeXP - xpDeducted,
    wallet: state.wallet - walletDeducted,
    statXP,
    xpDeducted,
    walletDeducted,
    statXPDeducted,
    nominalDeduction,
  };
}
