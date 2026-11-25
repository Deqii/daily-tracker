import { eachDay } from '../lib/date';
import type { PenaltyNotice, PenaltyNoticeDay, PenaltyNoticeRankDown } from './penalty-notice';
import type { DailyQuestDay, LocalDate, MilestoneEvent, Rank, Stat, Task } from '../lib/types';
import { completionCount, hasRequiredStats, requiredForActiveStats, zeroCounts } from './day';
import { applyRowPenalty, buildRequired } from './evaluation';
import { getQuestStats, selectDailyTasks } from './daily';
import { level } from './level';
import { migratePenaltyState } from './migrate';
import { deriveDayRows, missedDayRows } from './row-penalty';
import { resolveRank } from './rank';
import type { AppState } from './state';
import { closeDayStreak, type StreakState } from './streak';
import { applyTitleUnlocks } from './titles';

export interface RolloverResult {
  readonly state: AppState;
  readonly events: MilestoneEvent[];
  readonly penaltyNotice: PenaltyNotice | null;
}

/**
 * The open-day log entry PRD §7.7 step 3: `selectDailyTasks` and `buildRequired` against the current
 * tasks, zero counts, and empty snapshots.
 */
const openDayEntry = (
  tasks: readonly Task[],
  questStats: readonly Stat[],
  date: LocalDate
): DailyQuestDay => ({
  date,
  selectedTaskIdPerStat: selectDailyTasks(tasks, date),
  requiredCompletions: buildRequired(questStats),
  actualCompletions: zeroCounts(),
  netPointsChange: 0,
  freezeUsed: false,
  closed: false,
  lifetimeXPEnd: null,
  levelEnd: null,
  rankEnd: null,
});

/**
 * Closes every day from `lastRolloverDate` up to the day before `today`, then opens `today`
 * (PRD §7.7, decisions D3, D7, D24, D26). A day without a stored entry is created with all-zero
 * counts. Each day derives its quest rows (anchors plus one rotating pick per quest-active stat,
 * restricted to tasks created before that day), treats every row with no completion that day as a
 * miss, and deducts the row's awarded points from its stat and from Lifetime XP and Wallet with each
 * pool floored separately. The rank held when the day is closed, before that day's own penalties,
 * prices each row. A rank drop emits
 * a `rankDown` event dated that day. Newly unlocked titles are stored through the title helper.
 * Returns `{ state, events, penaltyNotice }` where `events` are the milestone events created by this
 * call and `penaltyNotice` is the pure summary of the days with a real deduction. `today` at or
 * before `lastRolloverDate` changes nothing except ensuring the open day's log entry exists, so a
 * second call with the same `today` returns the same state. The input state is never mutated.
 */
export function runRollover(
  state: AppState,
  today: LocalDate,
  newId: () => string
): RolloverResult {
  const migrated = migratePenaltyState(state);
  const { userState } = migrated;

  if (today < userState.lastRolloverDate) {
    return { state: migrated, events: [], penaltyNotice: null };
  }

  const questStats = getQuestStats(migrated.tasks);
  const daysToClose = eachDay(userState.lastRolloverDate, today);

  const openToday = (): DailyQuestDay => openDayEntry(migrated.tasks, questStats, today);

  if (daysToClose.length === 0) {
    const hasOpenDay = migrated.dailyQuestLog.some(
      (day) => day.date === userState.lastRolloverDate
    );

    if (hasOpenDay) {
      return { state: migrated, events: [], penaltyNotice: null };
    }

    return {
      state: {
        ...migrated,
        dailyQuestLog: [...migrated.dailyQuestLog, openToday()],
      },
      events: [],
      penaltyNotice: null,
    };
  }

  let lifetimeXP = userState.lifetimeXP;
  let wallet = userState.wallet;
  let statXP = { ...userState.statXP };
  let rank: Rank = userState.rank;
  let streakState: StreakState = {
    currentStreak: userState.currentStreak,
    freezesUsedThisWeek: userState.freezesUsedThisWeek,
    lastFreezeWeekReset: userState.lastFreezeWeekReset,
  };

  const balancesBefore = { xp: lifetimeXP, wallet };
  const statXPBefore = { ...statXP };
  const levelBefore = level(lifetimeXP);
  const rankBefore = rank;
  const noticeDays: PenaltyNoticeDay[] = [];
  const rankDowns: PenaltyNoticeRankDown[] = [];

  const closedByDate = new Map(migrated.dailyQuestLog.map((day) => [day.date, day]));
  const events: MilestoneEvent[] = [];

  for (const date of daysToClose) {
    const stored = closedByDate.get(date);
    const required = stored?.requiredCompletions ?? buildRequired(questStats);
    const actualCompletions = stored?.actualCompletions ?? zeroCounts();

    const effectiveRequired = requiredForActiveStats(required, questStats);

    // The field name is fixed by the prototype. Its meaning: the rank held when this day is closed,
    // before this day's own penalties are applied. The Today skip label uses the current rank, which
    // is that same rank at the moment the day closes.
    const rankAtStart = rank;
    const rows = deriveDayRows(
      migrated.tasks,
      stored?.selectedTaskIdPerStat ?? {},
      date,
      rankAtStart
    );
    const missedRows = missedDayRows(rows, migrated.completions, date);

    const penalty = applyRowPenalty({ lifetimeXP, wallet, statXP }, missedRows);
    lifetimeXP = penalty.lifetimeXP;
    wallet = penalty.wallet;
    statXP = penalty.statXP;

    const streak = closeDayStreak(
      streakState,
      {
        date,
        completionCount: completionCount(actualCompletions),
        hasQuestStats: hasRequiredStats(effectiveRequired),
      },
      rank
    );
    streakState = streak.streakState;

    const nextLevel = level(lifetimeXP);
    const resolution = resolveRank(rank, nextLevel, statXP);

    if (resolution.change === 'down') {
      events.push({
        id: newId(),
        type: 'rankDown',
        localDate: date,
        from: rank,
        to: resolution.rank,
        seen: false,
      });
      rankDowns.push({ localDate: date, from: rank, to: resolution.rank });
    }

    const deductedSomething =
      penalty.xpDeducted > 0 || penalty.walletDeducted > 0 || penalty.statXPDeducted.length > 0;

    if (missedRows.length > 0 && deductedSomething) {
      noticeDays.push({
        date,
        rankAtStart,
        missed: missedRows.map((row) => ({
          taskId: row.taskId,
          taskName: row.taskName,
          stat: row.stat,
          points: row.points,
        })),
        statXPDeducted: penalty.statXPDeducted.map((entry) => ({
          stat: entry.stat,
          deducted: entry.deducted,
        })),
        xpDeducted: penalty.xpDeducted,
        walletDeducted: penalty.walletDeducted,
        nominalDeduction: penalty.nominalDeduction,
        freezeUsed: streak.freezeUsed,
      });
    }

    rank = resolution.rank;

    const closedDay: DailyQuestDay = {
      ...(stored ?? {
        date,
        selectedTaskIdPerStat: {},
        requiredCompletions: required,
        actualCompletions,
        netPointsChange: 0,
        freezeUsed: false,
        closed: false,
        lifetimeXPEnd: null,
        levelEnd: null,
        rankEnd: null,
      }),
      netPointsChange: (stored?.netPointsChange ?? 0) - penalty.xpDeducted,
      freezeUsed: streak.freezeUsed,
      closed: true,
      lifetimeXPEnd: lifetimeXP,
      levelEnd: nextLevel,
      rankEnd: resolution.rank,
    };

    closedByDate.set(date, closedDay);
  }

  const afterClose: AppState = {
    ...migrated,
    dailyQuestLog: [...closedByDate.values()],
    userState: {
      ...userState,
      lifetimeXP,
      wallet,
      statXP,
      rank,
      currentStreak: streakState.currentStreak,
      freezesUsedThisWeek: streakState.freezesUsedThisWeek,
      lastFreezeWeekReset: streakState.lastFreezeWeekReset,
      penaltyStats: [],
    },
    milestoneEvents: [...migrated.milestoneEvents, ...events],
  };

  const withToday: AppState = {
    ...afterClose,
    dailyQuestLog: [...afterClose.dailyQuestLog, openToday()],
    userState: { ...afterClose.userState, lastRolloverDate: today },
  };

  const penaltyNotice: PenaltyNotice | null =
    noticeDays.length === 0
      ? null
      : {
          version: 2,
          forDate: today,
          days: noticeDays,
          balancesBefore,
          balancesAfter: { xp: lifetimeXP, wallet },
          statXPBefore,
          statXPAfter: { ...statXP },
          levelBefore,
          levelAfter: level(lifetimeXP),
          rankBefore,
          rankAfter: rank,
          rankDowns,
        };

  return { state: applyTitleUnlocks(withToday), events, penaltyNotice };
}
