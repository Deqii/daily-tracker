import { describe, expect, it } from 'vitest';
import { completeTask } from '../engine/complete-task';
import { deriveDayRows } from '../engine/row-penalty';
import { runRollover } from '../engine/run-rollover';
import type { AppState } from '../engine/state';
import type { DailyQuestDay, Stat, Task, UserState } from '../lib/types';
import { STATS } from '../lib/types';
import { derivations } from './app-derivations';

/**
 * Issue #184, rank-decision pins. The rank that prices a closed day is the rank held when the day
 * is closed, before that day's own penalties; the Today skip label uses the current rank, so it
 * shows exactly the number the close will deduct. These tests live next to the store because the
 * Today label is a store derivation.
 */

const DAY1 = '2026-10-10';
const DAY2 = '2026-10-11';
const DAY3 = '2026-10-12';

const ids = (): (() => string) => {
  let next = 0;

  return () => `id${++next}`;
};

const counts = (overrides: Partial<Record<Stat, number>> = {}): Record<Stat, number> => ({
  STR: 0,
  VIT: 0,
  INT: 0,
  DISC: 0,
  SOC: 0,
  ...overrides,
});

const requiredAll = (): Record<Stat, number> => counts({ STR: 1, VIT: 1, INT: 1, DISC: 1, SOC: 1 });

const task = (id: string, stat: Stat, points: number): Task => ({
  id,
  familyName: `Task ${stat}`,
  stat,
  isAnchor: true,
  variants: [{ tier: 'easy', description: 'one', points }],
  createdAt: '2020-01-01T00:00:00+00:00',
});

const fiveAnchors = (points: number): Task[] => STATS.map((stat) => task(`a${stat}`, stat, points));

const openDay = (date: string, overrides: Partial<DailyQuestDay> = {}): DailyQuestDay => ({
  date,
  selectedTaskIdPerStat: {},
  requiredCompletions: requiredAll(),
  actualCompletions: counts(),
  netPointsChange: 0,
  freezeUsed: false,
  closed: false,
  lifetimeXPEnd: null,
  levelEnd: null,
  rankEnd: null,
  ...overrides,
});

const userState = (overrides: Partial<UserState> = {}): UserState => ({
  lifetimeXP: 100,
  wallet: 100,
  statXP: { STR: 20, VIT: 20, INT: 20, DISC: 20, SOC: 20 },
  rank: 'E',
  currentStreak: 0,
  freezesUsedThisWeek: 0,
  lastFreezeWeekReset: '2026-10-05',
  penaltyStats: [],
  equippedTitle: null,
  unlockedTitles: [],
  totalCompletions: 0,
  totalPurchases: 0,
  lastRolloverDate: DAY1,
  ...overrides,
});

const makeState = (options: {
  tasks: Task[];
  dailyQuestLog?: DailyQuestDay[];
  userState?: Partial<UserState>;
}): AppState => ({
  tasks: options.tasks,
  completions: [],
  dailyQuestLog: options.dailyQuestLog ?? [openDay(DAY1)],
  rewards: [],
  rewardPurchases: [],
  userState: userState(options.userState),
  milestoneEvents: [],
});

describe('rank used to price a closed day', () => {
  it('prices the close at a rank gained mid-day, and the Today label already shows it', () => {
    // STR awards 15 at rank E (8), enough to cross into level 6 and rank D.
    const tasks = [
      task('aSTR', 'STR', 15),
      task('aVIT', 'VIT', 5),
      task('aINT', 'INT', 5),
      task('aDISC', 'DISC', 5),
      task('aSOC', 'SOC', 5),
    ];
    const started = makeState({
      tasks,
      userState: {
        lifetimeXP: 349,
        wallet: 349,
        statXP: counts({ STR: 100, VIT: 100, INT: 100, DISC: 100, SOC: 100 }),
        rank: 'E',
      },
    });

    const completed = completeTask(
      started,
      { taskId: 'aSTR', variantTier: null },
      new Date(`${DAY1}T12:00:00`),
      ids()
    );

    if (!completed.ok) throw new Error(`Expected STR to complete, got ${completed.error}`);

    const afterCompletion = completed.value.state;

    // The rank rose mid-day, before the day is closed.
    expect(afterCompletion.userState.rank).toBe('D');

    // The Today skip label for a remaining row is priced at the new rank: ceil(5 x 0.7) = 4.
    const vitRow = derivations
      .questRows(afterCompletion)
      .flatMap((group) => group.rows)
      .find((row) => row.task.id === 'aVIT');

    expect(vitRow?.points.min).toBe(4);

    const closed = runRollover(afterCompletion, DAY2, ids());
    const noticeDay = closed.penaltyNotice?.days[0];

    // The close uses the same rank: every remaining row deducts 4, four rows = 16.
    expect(afterCompletion.userState.lifetimeXP).toBe(357);
    expect(closed.state.userState.lifetimeXP).toBe(341);
    expect(noticeDay?.rankAtStart).toBe('D');
    expect(noticeDay?.missed.map((miss) => miss.points)).toEqual([4, 4, 4, 4]);
    expect(noticeDay?.missed.find((miss) => miss.taskId === 'aVIT')?.points).toBe(
      vitRow?.points.min
    );
  });

  it('uses the lower rank left by the first day when two days close in one rollover', () => {
    const state = makeState({
      tasks: fiveAnchors(10),
      userState: {
        lifetimeXP: 360,
        wallet: 360,
        statXP: counts({ STR: 72, VIT: 72, INT: 72, DISC: 72, SOC: 72 }),
        rank: 'D',
        lastRolloverDate: DAY1,
      },
    });

    const { state: next, penaltyNotice } = runRollover(state, DAY3, ids());

    expect(next.userState.lifetimeXP).toBe(300);
    expect(next.userState.wallet).toBe(300);
    expect(next.userState.rank).toBe('E');

    // Day 1 is priced at D: ceil(10 x 0.7) = 7 per row, 35 total, which drops the rank to E.
    // Day 2 is then priced at E: ceil(10 x 0.5) = 5 per row, 25 total.
    expect(penaltyNotice?.days.map((day) => day.rankAtStart)).toEqual(['D', 'E']);
    expect(penaltyNotice?.days[0]?.missed.map((miss) => miss.points)).toEqual([7, 7, 7, 7, 7]);
    expect(penaltyNotice?.days[1]?.missed.map((miss) => miss.points)).toEqual([5, 5, 5, 5, 5]);
    expect(penaltyNotice?.rankDowns).toEqual([{ localDate: DAY1, from: 'D', to: 'E' }]);

    const closedDayOne = next.dailyQuestLog.find((day) => day.date === DAY1);
    expect(closedDayOne?.rankEnd).toBe('E');
  });

  it('records in the notice the exact rank that priced the rows', () => {
    const state = makeState({
      tasks: fiveAnchors(10),
      userState: {
        lifetimeXP: 360,
        wallet: 360,
        statXP: counts({ STR: 72, VIT: 72, INT: 72, DISC: 72, SOC: 72 }),
        rank: 'D',
      },
    });

    const rankBeforeClose = state.userState.rank;
    const { penaltyNotice } = runRollover(state, DAY2, ids());
    const rows = deriveDayRows(state.tasks, {}, DAY1, rankBeforeClose);

    expect(penaltyNotice?.days[0]?.rankAtStart).toBe(rankBeforeClose);
    expect(penaltyNotice?.days[0]?.missed.map((miss) => miss.points)).toEqual(
      rows.map((row) => row.points)
    );
  });
});
