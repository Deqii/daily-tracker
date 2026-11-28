import type { Completion, LocalDate, Rank, Stat, Task } from '../lib/types';
import { STATS } from '../lib/types';
import { getQuestStats, selectDailyTasks } from './daily';
import { pointsAwarded } from './points';

/**
 * The legacy fields the row rule redefines without a schema change (D26):
 * - `DailyQuestDay.requiredCompletions` is `0` for a stat that is not quest-active that day and `1`
 *   for a required row; legacy rows may still hold `2`, but it is never read as a requirement.
 * - `UserState.statXP` decreases only through this per-row penalty and never below `0`.
 * - `UserState.penaltyStats` is the old 2x flag list; it stays in the shape and is always inert.
 */

/** One row of a day's Daily Quest, as the penalty sees it. */
export interface DayRow {
  readonly taskId: string;
  readonly taskName: string;
  readonly stat: Stat;
  /**
   * Awarded points of the task's lowest-points variant, priced at the rank held when the day is
   * closed, before that day's own penalties. This is also the rank the Today skip label shows.
   */
  readonly points: number;
  readonly isAnchor: boolean;
}

/**
 * Whether a task existed before `date`. A timestamp stores its own local calendar day as the first
 * ten characters (`lib/date.toTimestamp`), so this comparison never depends on the process timezone.
 * A malformed timestamp is treated as existing, which avoids inventing a penalty for old data.
 */
export function createdBeforeDay(task: Task, date: LocalDate): boolean {
  const created = task.createdAt.slice(0, 10);

  return !/^\d{4}-\d{2}-\d{2}$/.test(created) || created < date;
}

function lowestVariantPoints(task: Task): number {
  return task.variants.reduce(
    (lowest, variant) => Math.min(lowest, variant.points),
    Number.POSITIVE_INFINITY
  );
}

/**
 * The rows of one day: every anchor of a quest-active stat plus one rotating pick per quest-active
 * stat, all among tasks created before the day (PRD §7.4; D26). A stored pick is kept while it still
 * names a rotating task of its stat; otherwise the deterministic pick for that date is used, so an
 * edited, deleted or newly-anchored pick is handled without guessing. Rows follow the fixed stat
 * order, anchors first in task order, then the rotating pick.
 */
export function deriveDayRows(
  tasks: readonly Task[],
  picks: Readonly<Partial<Record<Stat, string>>>,
  date: LocalDate,
  rank: Rank
): DayRow[] {
  const eligible = tasks.filter((task) => createdBeforeDay(task, date));
  const questStats = getQuestStats(eligible);
  const refreshed = selectDailyTasks(eligible, date);
  const eligibleById = new Map(eligible.map((task) => [task.id, task]));
  const rows: DayRow[] = [];

  for (const stat of STATS) {
    if (!questStats.includes(stat)) {
      continue;
    }

    for (const task of eligible) {
      if (task.stat !== stat || !task.isAnchor) {
        continue;
      }

      rows.push(toRow(task, rank));
    }

    const stored = picks[stat];
    const storedTask = stored === undefined ? undefined : eligibleById.get(stored);
    const pickId =
      storedTask !== undefined && !storedTask.isAnchor && storedTask.stat === stat
        ? storedTask.id
        : refreshed[stat];
    const pick = pickId === undefined ? undefined : eligibleById.get(pickId);

    if (pick !== undefined && !pick.isAnchor && pick.stat === stat) {
      rows.push(toRow(pick, rank));
    }
  }

  return rows;
}

function toRow(task: Task, rank: Rank): DayRow {
  return {
    taskId: task.id,
    taskName: task.familyName,
    stat: task.stat,
    points: pointsAwarded(lowestVariantPoints(task), rank),
    isAnchor: task.isAnchor,
  };
}

/** The ids of the tasks completed on `date`, from the completion log. */
export function completedTaskIds(completions: readonly Completion[], date: LocalDate): Set<string> {
  return new Set(
    completions.filter((completion) => completion.localDate === date).map((c) => c.taskId)
  );
}

/** The rows of `date` that have no completion in the log, in row order. */
export function missedDayRows(
  rows: readonly DayRow[],
  completions: readonly Completion[],
  date: LocalDate
): DayRow[] {
  const completed = completedTaskIds(completions, date);

  return rows.filter((row) => !completed.has(row.taskId));
}
