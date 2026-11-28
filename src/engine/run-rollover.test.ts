import { describe, expect, it } from 'vitest';
import type { Completion, DailyQuestDay, LocalDate, Stat, Task, UserState } from '../lib/types';
import { STATS } from '../lib/types';
import { selectDailyTasks } from './daily';
import { completeTask } from './complete-task';
import { runRollover } from './run-rollover';
import type { AppState } from './state';

const ids = (): (() => string) => {
  let next = 0;

  return () => `id${++next}`;
};

const anchor = (id: string, stat: Stat): Task => ({
  id,
  familyName: `Task ${stat}`,
  stat,
  isAnchor: true,
  variants: [{ tier: 'easy', description: '10 reps', points: 10 }],
  createdAt: '2020-01-01T00:00:00+00:00',
});

const fiveAnchors = (): Task[] => STATS.map((stat) => anchor(`a${stat}`, stat));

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
  lastRolloverDate: '2026-10-10',
  ...overrides,
});

const zeroCounts = (): Record<Stat, number> => ({ STR: 0, VIT: 0, INT: 0, DISC: 0, SOC: 0 });

const requiredAll = (value = 1): Record<Stat, number> => ({
  STR: value,
  VIT: value,
  INT: value,
  DISC: value,
  SOC: value,
});

const openDay = (date: LocalDate, overrides: Partial<DailyQuestDay> = {}): DailyQuestDay => ({
  date,
  selectedTaskIdPerStat: {},
  requiredCompletions: requiredAll(),
  actualCompletions: zeroCounts(),
  netPointsChange: 0,
  freezeUsed: false,
  closed: false,
  lifetimeXPEnd: null,
  levelEnd: null,
  rankEnd: null,
  ...overrides,
});

const makeState = (
  options: {
    tasks?: Task[];
    completions?: Completion[];
    dailyQuestLog?: DailyQuestDay[];
    userState?: Partial<UserState>;
  } = {}
): AppState => ({
  tasks: options.tasks ?? fiveAnchors(),
  completions: options.completions ?? [],
  dailyQuestLog: options.dailyQuestLog ?? [openDay('2026-10-10')],
  rewards: [],
  rewardPurchases: [],
  userState: userState(options.userState),
  milestoneEvents: [],
});

const completion = (taskId: string, localDate: LocalDate): Completion => {
  const stat = taskId.slice(1) as Stat;

  return {
    id: `c-${taskId}-${localDate}`,
    taskId,
    taskName: `Task ${stat}`,
    stat,
    variantTier: null,
    pointsAwarded: 5,
    completedAt: `${localDate}T09:00:00+07:00`,
    localDate,
  };
};

const completedAll = (date: LocalDate): Completion[] =>
  fiveAnchors().map((task) => completion(task.id, date));

const completeTasks = (state: AppState, now: Date, taskIds: string[]): AppState => {
  let next = state;

  for (const taskId of taskIds) {
    const result = completeTask(next, { taskId, variantTier: null }, now, ids());

    if (!result.ok) {
      throw new Error(`Expected a successful completion of ${taskId}`);
    }

    next = result.value.state;
  }

  return next;
};

describe('runRollover', () => {
  it('returns the state unchanged when today is before lastRolloverDate', () => {
    const state = makeState();
    const result = runRollover(state, '2026-10-09', ids());

    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });

  it('changes nothing when today equals lastRolloverDate and the open day exists', () => {
    const state = makeState();
    const result = runRollover(state, '2026-10-10', ids());

    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });

  it('ensures the open day entry exists when today equals lastRolloverDate', () => {
    const state = makeState({ dailyQuestLog: [] });
    const result = runRollover(state, '2026-10-10', ids());

    expect(result.state.dailyQuestLog).toHaveLength(1);
    expect(result.state.dailyQuestLog[0]).toMatchObject({ date: '2026-10-10', closed: false });
    expect(result.state.userState.lastRolloverDate).toBe('2026-10-10');
    expect(result.events).toEqual([]);
  });

  it('reproduces Appendix A scenario 2: four days away, including created days', () => {
    const state = makeState({
      userState: { lifetimeXP: 60, wallet: 60 },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { state: next, events } = runRollover(state, '2026-10-14', ids());

    expect(events).toEqual([]);
    expect(next.userState.lifetimeXP).toBe(0);
    expect(next.userState.wallet).toBe(0);
    expect(next.userState.rank).toBe('E');
    expect(next.userState.penaltyStats).toEqual([]);
    expect(next.userState.freezesUsedThisWeek).toBe(1);
    expect(next.userState.currentStreak).toBe(0);

    const closedDays = next.dailyQuestLog.filter((day) => day.closed);
    expect(closedDays.map((day) => day.date)).toEqual([
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
    ]);
    expect(closedDays.map((day) => day.netPointsChange)).toEqual([-25, -25, -10, 0]);
    expect(closedDays.map((day) => day.lifetimeXPEnd)).toEqual([35, 10, 0, 0]);
    expect(closedDays.map((day) => day.levelEnd)).toEqual([2, 1, 1, 1]);
    expect(closedDays.map((day) => day.rankEnd)).toEqual(['E', 'E', 'E', 'E']);
    expect(closedDays.map((day) => day.freezeUsed)).toEqual([true, false, true, false]);

    const today = next.dailyQuestLog.find((day) => day.date === '2026-10-14');
    expect(today).toMatchObject({
      closed: false,
      requiredCompletions: requiredAll(),
      actualCompletions: zeroCounts(),
      netPointsChange: 0,
    });
    expect(next.userState.lastRolloverDate).toBe('2026-10-14');
  });

  it('penalizes all five missed stats and emits a rankDown on the drop (Appendix A scenario 3)', () => {
    const state = makeState({
      userState: {
        lifetimeXP: 360,
        wallet: 360,
        statXP: { STR: 72, VIT: 72, INT: 72, DISC: 72, SOC: 72 },
        rank: 'D',
      },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { state: next, events } = runRollover(state, '2026-10-11', ids());

    expect(next.userState.lifetimeXP).toBe(325);
    expect(next.userState.wallet).toBe(325);
    expect(next.userState.rank).toBe('E');
    expect(events).toEqual([
      { id: 'id1', type: 'rankDown', localDate: '2026-10-10', from: 'D', to: 'E', seen: false },
    ]);
    expect(next.milestoneEvents).toEqual(events);

    const closed = next.dailyQuestLog.find((day) => day.date === '2026-10-10');
    expect(closed).toMatchObject({
      closed: true,
      netPointsChange: -35,
      lifetimeXPEnd: 325,
      levelEnd: 5,
      rankEnd: 'E',
    });
  });

  it('uses the rank held at the start of each day for the penalty', () => {
    const state = makeState({
      userState: {
        lifetimeXP: 360,
        wallet: 360,
        statXP: { STR: 72, VIT: 72, INT: 72, DISC: 72, SOC: 72 },
        rank: 'D',
      },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const afterDrop = runRollover(state, '2026-10-11', ids());

    expect(afterDrop.state.userState.rank).toBe('E');

    const second = runRollover(afterDrop.state, '2026-10-12', ids());
    const day = second.state.dailyQuestLog.find((candidate) => candidate.date === '2026-10-11');

    expect(second.state.userState.lifetimeXP).toBe(300);
    expect(second.state.userState.wallet).toBe(300);
    expect(day?.netPointsChange).toBe(-25);
  });

  it('floors XP and Wallet at 0 separately', () => {
    const state = makeState({
      userState: { lifetimeXP: 5, wallet: 100 },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { state: next } = runRollover(state, '2026-10-11', ids());

    expect(next.userState.lifetimeXP).toBe(0);
    expect(next.userState.wallet).toBe(75);

    const closed = next.dailyQuestLog.find((day) => day.date === '2026-10-10');
    expect(closed?.netPointsChange).toBe(-5);
  });

  it('does not require a stat that has no task when the day is closed', () => {
    const day = openDay('2026-10-10', { requiredCompletions: requiredAll() });
    const state = makeState({ tasks: [anchor('aSTR', 'STR')], dailyQuestLog: [day] });
    const { state: next } = runRollover(state, '2026-10-11', ids());

    expect(next.userState.lifetimeXP).toBe(95);
    expect(next.userState.wallet).toBe(95);
    expect(next.userState.penaltyStats).toEqual([]);
  });

  it('extends the streak when a day counts and uses freezes when it does not (PRD 2.1)', () => {
    const day = openDay('2026-10-09', {
      actualCompletions: { STR: 1, VIT: 0, INT: 0, DISC: 0, SOC: 0 },
    });
    const state = makeState({
      userState: { rank: 'C', lifetimeXP: 2000, currentStreak: 3, lastRolloverDate: '2026-10-09' },
      dailyQuestLog: [day],
    });

    const afterCount = runRollover(state, '2026-10-10', ids());
    expect(afterCount.state.userState.currentStreak).toBe(4);
    expect(
      afterCount.state.dailyQuestLog.find((candidate) => candidate.date === '2026-10-09')
        ?.freezeUsed
    ).toBe(false);

    const afterFirstFreeze = runRollover(afterCount.state, '2026-10-11', ids());
    expect(afterFirstFreeze.state.userState.currentStreak).toBe(4);
    expect(afterFirstFreeze.state.userState.freezesUsedThisWeek).toBe(1);
    expect(
      afterFirstFreeze.state.dailyQuestLog.find((candidate) => candidate.date === '2026-10-10')
        ?.freezeUsed
    ).toBe(true);

    const afterSecondFreeze = runRollover(afterFirstFreeze.state, '2026-10-12', ids());
    expect(afterSecondFreeze.state.userState.currentStreak).toBe(4);
    expect(afterSecondFreeze.state.userState.freezesUsedThisWeek).toBe(2);
    expect(
      afterSecondFreeze.state.dailyQuestLog.find((candidate) => candidate.date === '2026-10-11')
        ?.freezeUsed
    ).toBe(true);
  });

  it('stores a newly unlocked title through the helper using the closed-days streak', () => {
    const day = openDay('2026-10-10', {
      actualCompletions: { STR: 1, VIT: 0, INT: 0, DISC: 0, SOC: 0 },
    });
    const state = makeState({ userState: { currentStreak: 6 }, dailyQuestLog: [day] });
    const { state: next } = runRollover(state, '2026-10-11', ids());

    expect(next.userState.currentStreak).toBe(7);
    expect(next.userState.unlockedTitles).toContain('streak-7');
  });

  it('opens today with selectDailyTasks, buildRequired, and zero counts', () => {
    const rotatingVIT = { ...anchor('rVIT', 'VIT'), isAnchor: false };
    const tasks = [...fiveAnchors(), rotatingVIT];
    const state = makeState({
      tasks,
      dailyQuestLog: [
        openDay('2026-10-10', {
          actualCompletions: requiredAll(),
          netPointsChange: 15,
        }),
      ],
    });
    const { state: next } = runRollover(state, '2026-10-11', ids());

    const today = next.dailyQuestLog.find((day) => day.date === '2026-10-11');
    expect(today).toMatchObject({
      selectedTaskIdPerStat: selectDailyTasks(tasks, '2026-10-11'),
      requiredCompletions: requiredAll(),
      actualCompletions: zeroCounts(),
      netPointsChange: 0,
      freezeUsed: false,
      closed: false,
      lifetimeXPEnd: null,
      levelEnd: null,
      rankEnd: null,
    });
    expect(next.userState.lastRolloverDate).toBe('2026-10-11');
  });

  it('returns the same state when called twice with the same today', () => {
    const state = makeState({
      userState: { lifetimeXP: 60, wallet: 60 },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const first = runRollover(state, '2026-10-14', ids());
    const second = runRollover(first.state, '2026-10-14', ids());

    expect(second.state).toBe(first.state);
    expect(second.events).toEqual([]);
  });

  it('does not mutate the input state', () => {
    const state = makeState({ userState: { lifetimeXP: 60, wallet: 60 } });
    const snapshot = structuredClone(state);

    runRollover(state, '2026-10-12', ids());

    expect(state).toEqual(snapshot);
  });

  it('reproduces Appendix A scenario 1 through completeTask and runRollover under the row rule', () => {
    let state = makeState({ dailyQuestLog: [openDay('2026-10-10')] });

    state = completeTasks(state, new Date('2026-10-10T12:00:00'), [
      'aSTR',
      'aVIT',
      'aINT',
      'aDISC',
    ]);
    expect(state.userState.lifetimeXP).toBe(120);

    state = runRollover(state, '2026-10-11', ids()).state;
    expect(state.userState.lifetimeXP).toBe(115);
    expect(state.userState.wallet).toBe(115);
    expect(state.userState.penaltyStats).toEqual([]);

    state = completeTasks(state, new Date('2026-10-11T12:00:00'), [
      'aSTR',
      'aVIT',
      'aINT',
      'aDISC',
      'aSOC',
    ]);
    expect(state.userState.lifetimeXP).toBe(140);
    expect(state.milestoneEvents).toHaveLength(1);
    expect(state.milestoneEvents[0]).toMatchObject({
      type: 'levelUp',
      localDate: '2026-10-11',
      from: 3,
      to: 4,
      seen: false,
    });

    state = runRollover(state, '2026-10-12', ids()).state;
    expect(state.userState.lifetimeXP).toBe(140);
    expect(state.userState.wallet).toBe(140);

    state = completeTasks(state, new Date('2026-10-12T12:00:00'), [
      'aSTR',
      'aVIT',
      'aINT',
      'aDISC',
      'aSOC',
    ]);
    expect(state.userState.lifetimeXP).toBe(165);

    state = runRollover(state, '2026-10-13', ids()).state;
    expect(state.userState.wallet).toBe(165);
    expect(state.userState.penaltyStats).toEqual([]);
    expect(state.userState.statXP).toEqual({
      STR: 35,
      VIT: 35,
      INT: 35,
      DISC: 35,
      SOC: 25,
    });
  });
});

describe('runRollover penaltyNotice', () => {
  it('returns null when no day closes', () => {
    const state = makeState();
    const result = runRollover(state, '2026-10-10', ids());

    expect(result.penaltyNotice).toBeNull();
  });

  it('returns null when every row of the closed day was completed', () => {
    const state = makeState({ completions: completedAll('2026-10-10') });
    const result = runRollover(state, '2026-10-11', ids());

    expect(result.penaltyNotice).toBeNull();
    expect(result.state.userState.lifetimeXP).toBe(100);
    expect(result.state.userState.wallet).toBe(100);
  });

  it('describes one missed row with its task, stat and points', () => {
    const state = makeState({
      completions: fiveAnchors()
        .filter((task) => task.id !== 'aSOC')
        .map((task) => completion(task.id, '2026-10-10')),
    });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice).toEqual({
      version: 2,
      forDate: '2026-10-11',
      days: [
        {
          date: '2026-10-10',
          rankAtStart: 'E',
          missed: [{ taskId: 'aSOC', taskName: 'Task SOC', stat: 'SOC', points: 5 }],
          statXPDeducted: [{ stat: 'SOC', deducted: 5 }],
          nominalDeduction: 5,
          xpDeducted: 5,
          walletDeducted: 5,
          freezeUsed: true,
        },
      ],
      balancesBefore: { xp: 100, wallet: 100 },
      balancesAfter: { xp: 95, wallet: 95 },
      statXPBefore: { STR: 20, VIT: 20, INT: 20, DISC: 20, SOC: 20 },
      statXPAfter: { STR: 20, VIT: 20, INT: 20, DISC: 20, SOC: 15 },
      levelBefore: 3,
      levelAfter: 3,
      rankBefore: 'E',
      rankAfter: 'E',
      rankDowns: [],
    });
  });

  it('lists missed rows in fixed stat order', () => {
    const state = makeState({
      completions: fiveAnchors()
        .filter((task) => task.id !== 'aDISC' && task.id !== 'aSOC')
        .map((task) => completion(task.id, '2026-10-10')),
    });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice?.days[0]?.missed.map((miss) => miss.stat)).toEqual(['DISC', 'SOC']);
    expect(penaltyNotice?.days[0]?.nominalDeduction).toBe(10);
    expect(penaltyNotice?.balancesAfter).toEqual({ xp: 90, wallet: 90 });
  });

  it('never requires a second completion, even with a legacy required=2 day', () => {
    const state = makeState({
      completions: completedAll('2026-10-10'),
      dailyQuestLog: [openDay('2026-10-10', { closed: true, requiredCompletions: requiredAll(2) })],
    });
    const { state: next, penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice).toBeNull();
    expect(next.userState.lifetimeXP).toBe(100);
    expect(
      next.dailyQuestLog.find((day) => day.date === '2026-10-11')?.requiredCompletions
    ).toEqual(requiredAll());
  });

  it('migrates the open day before closing it on rollover', () => {
    const state = makeState({
      completions: completedAll('2026-10-10'),
      dailyQuestLog: [
        openDay('2026-10-10', {
          requiredCompletions: requiredAll(2),
          actualCompletions: requiredAll(1),
        }),
      ],
      userState: { penaltyStats: ['STR'] },
    });
    const { state: next, penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice).toBeNull();
    expect(next.userState.penaltyStats).toEqual([]);
    expect(
      next.dailyQuestLog.find((day) => day.date === '2026-10-10')?.requiredCompletions
    ).toEqual(requiredAll(1));
    expect(
      next.dailyQuestLog.find((day) => day.date === '2026-10-11')?.requiredCompletions
    ).toEqual(requiredAll(1));
  });

  it('records the actual deduction after each pool floor', () => {
    const state = makeState({
      userState: { lifetimeXP: 3, wallet: 10 },
      completions: fiveAnchors()
        .filter((task) => task.id !== 'aSOC')
        .map((task) => completion(task.id, '2026-10-10')),
    });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice?.days[0]).toMatchObject({
      nominalDeduction: 5,
      xpDeducted: 3,
      walletDeducted: 5,
    });
    expect(penaltyNotice?.balancesAfter).toEqual({ xp: 0, wallet: 5 });
  });

  it('records a day that deducts only stat XP when both balances are already 0', () => {
    const state = makeState({ userState: { lifetimeXP: 0, wallet: 0 } });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice?.days[0]).toMatchObject({
      nominalDeduction: 25,
      xpDeducted: 0,
      walletDeducted: 0,
      statXPDeducted: [
        { stat: 'STR', deducted: 5 },
        { stat: 'VIT', deducted: 5 },
        { stat: 'INT', deducted: 5 },
        { stat: 'DISC', deducted: 5 },
        { stat: 'SOC', deducted: 5 },
      ],
    });
    expect(penaltyNotice?.balancesAfter).toEqual({ xp: 0, wallet: 0 });
  });

  it('returns no notice when every pool is already at zero', () => {
    const state = makeState({
      userState: { lifetimeXP: 0, wallet: 0, statXP: zeroCounts() },
    });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice).toBeNull();
  });

  it('summarizes four closed days in one notice', () => {
    const state = makeState({
      userState: { lifetimeXP: 60, wallet: 60 },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { penaltyNotice } = runRollover(state, '2026-10-14', ids());

    expect(penaltyNotice?.days.map((day) => day.date)).toEqual([
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
    ]);
    expect(penaltyNotice?.forDate).toBe('2026-10-14');
    expect(penaltyNotice?.balancesBefore).toEqual({ xp: 60, wallet: 60 });
    expect(penaltyNotice?.balancesAfter).toEqual({ xp: 0, wallet: 0 });
  });

  it('records rank-down descriptors and the rank before and after', () => {
    const state = makeState({
      userState: {
        lifetimeXP: 360,
        wallet: 360,
        statXP: { STR: 72, VIT: 72, INT: 72, DISC: 72, SOC: 72 },
        rank: 'D',
      },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice?.rankBefore).toBe('D');
    expect(penaltyNotice?.rankAfter).toBe('E');
    expect(penaltyNotice?.levelBefore).toBe(6);
    expect(penaltyNotice?.levelAfter).toBe(5);
    expect(penaltyNotice?.rankDowns).toEqual([{ localDate: '2026-10-10', from: 'D', to: 'E' }]);
    expect(penaltyNotice?.days[0]).toMatchObject({
      rankAtStart: 'D',
      nominalDeduction: 35,
      xpDeducted: 35,
      walletDeducted: 35,
    });
  });

  it('records the freeze and still applies the full penalty', () => {
    const state = makeState({
      userState: {
        lifetimeXP: 2000,
        wallet: 2000,
        rank: 'C',
        currentStreak: 3,
        freezesUsedThisWeek: 0,
      },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { penaltyNotice } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice?.days[0]).toMatchObject({
      freezeUsed: true,
      nominalDeduction: 45,
      xpDeducted: 45,
      walletDeducted: 45,
    });
    expect(penaltyNotice?.balancesAfter).toEqual({ xp: 1955, wallet: 1955 });
  });

  it('returns null on the second call with the same today and keeps the state', () => {
    const state = makeState({
      userState: { lifetimeXP: 60, wallet: 60 },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const first = runRollover(state, '2026-10-14', ids());
    const second = runRollover(first.state, '2026-10-14', ids());

    expect(first.penaltyNotice).not.toBeNull();
    expect(second.penaltyNotice).toBeNull();
    expect(second.state).toBe(first.state);
  });

  it('does not mutate the input while building the notice', () => {
    const state = makeState({ userState: { lifetimeXP: 60, wallet: 60 } });
    const snapshot = structuredClone(state);

    runRollover(state, '2026-10-14', ids());

    expect(state).toEqual(snapshot);
  });
});

/**
 * Day-boundary coverage for `runRollover`. The engine only ever sees `LocalDate` strings and does
 * UTC calendar arithmetic (`lib/date`), so every assertion here is a plain date sequence and holds
 * under any process timezone, including the three CI timezones.
 */
describe('runRollover day-boundary edge cases', () => {
  const closedDates = (state: AppState): LocalDate[] =>
    state.dailyQuestLog.filter((day) => day.closed).map((day) => day.date);

  const closedXPEnds = (state: AppState): (number | null)[] =>
    state.dailyQuestLog.filter((day) => day.closed).map((day) => day.lifetimeXPEnd);

  const rollover = (
    from: LocalDate,
    to: LocalDate,
    overrides: Partial<UserState> = {},
    log: DailyQuestDay[] = [openDay(from)]
  ) => {
    const state = makeState({
      userState: { lifetimeXP: 100, wallet: 100, lastRolloverDate: from, ...overrides },
      dailyQuestLog: log,
    });

    return runRollover(state, to, ids());
  };

  it('closes days across a month boundary', () => {
    const { state: next, events } = rollover('2026-01-30', '2026-02-02');

    expect(closedDates(next)).toEqual(['2026-01-30', '2026-01-31', '2026-02-01']);
    expect(closedXPEnds(next)).toEqual([75, 50, 25]);
    expect(next.dailyQuestLog.find((day) => day.date === '2026-02-02')).toMatchObject({
      closed: false,
    });
    expect(next.userState.lastRolloverDate).toBe('2026-02-02');
    expect(events).toEqual([]);
  });

  it('closes days across a year boundary', () => {
    const { state: next, events } = rollover('2025-12-30', '2026-01-02');

    expect(closedDates(next)).toEqual(['2025-12-30', '2025-12-31', '2026-01-01']);
    expect(closedXPEnds(next)).toEqual([75, 50, 25]);
    expect(next.userState.lastRolloverDate).toBe('2026-01-02');
    expect(events).toEqual([]);
  });

  it('closes the leap day 2028-02-29', () => {
    const { state: next, events } = rollover('2028-02-28', '2028-03-02');

    expect(closedDates(next)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
    expect(closedXPEnds(next)).toEqual([75, 50, 25]);
    expect(next.userState.lastRolloverDate).toBe('2028-03-02');
    expect(events).toEqual([]);
  });

  it('resets freezesUsedThisWeek to 0 on the first day of a new week', () => {
    const { state: next } = rollover(
      '2026-10-11',
      '2026-10-13',
      {
        currentStreak: 5,
        freezesUsedThisWeek: 1,
        lastFreezeWeekReset: '2026-10-05',
      },
      [
        openDay('2026-10-11', { actualCompletions: requiredAll() }),
        openDay('2026-10-12', { actualCompletions: requiredAll() }),
      ]
    );

    expect(closedDates(next)).toEqual(['2026-10-11', '2026-10-12']);
    expect(next.userState.currentStreak).toBe(7);
    expect(next.userState.freezesUsedThisWeek).toBe(0);
    expect(next.userState.lastFreezeWeekReset).toBe('2026-10-12');
  });

  it('grants a fresh freeze on Monday after the previous week used its only one', () => {
    const { state: next } = rollover('2026-10-11', '2026-10-13', {
      currentStreak: 5,
      freezesUsedThisWeek: 1,
      lastFreezeWeekReset: '2026-10-05',
    });

    const sunday = next.dailyQuestLog.find((day) => day.date === '2026-10-11');
    const monday = next.dailyQuestLog.find((day) => day.date === '2026-10-12');

    expect(sunday).toMatchObject({ closed: true, freezeUsed: false });
    expect(monday).toMatchObject({ closed: true, freezeUsed: true });
    expect(next.userState).toMatchObject({
      currentStreak: 0,
      freezesUsedThisWeek: 1,
      lastFreezeWeekReset: '2026-10-12',
    });
  });

  it.each([
    {
      name: 'US spring-forward',
      from: '2026-03-06',
      to: '2026-03-10',
      expected: ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09'],
    },
    {
      name: 'US fall-back',
      from: '2026-10-30',
      to: '2026-11-03',
      expected: ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02'],
    },
    {
      name: 'EU fall-back',
      from: '2026-10-23',
      to: '2026-10-27',
      expected: ['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26'],
    },
  ])('closes every calendar day across the $name DST transition', ({ from, to, expected }) => {
    const { state: next, events } = rollover(from, to);

    expect(closedDates(next)).toEqual(expected);
    expect(closedXPEnds(next)).toEqual([75, 50, 25, 0]);
    expect(next.userState.lastRolloverDate).toBe(to);
    expect(next.dailyQuestLog.find((day) => day.date === to)).toMatchObject({ closed: false });
    expect(events).toEqual([]);
  });

  it('returns the state unchanged when the clock moved back across a month boundary', () => {
    const state = makeState({
      userState: { lastRolloverDate: '2026-11-02' },
      dailyQuestLog: [openDay('2026-11-02')],
    });
    const result = runRollover(state, '2026-10-30', ids());

    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });
});

/**
 * Orchestration-level coverage for the per-row deduction (PRD §2.1, §7.4; D26). The per-rank
 * amounts and the requirement arithmetic are unit-tested in `evaluation.test.ts` and
 * `row-penalty.test.ts`; these tests pin how they surface through `runRollover`: rows, balances,
 * requirements, and events.
 */
describe('per-row deduction through runRollover', () => {
  const closedByDate = (state: AppState, date: LocalDate): DailyQuestDay | undefined =>
    state.dailyQuestLog.find((day) => day.date === date);

  it('deducts one row per day and never raises the requirement above 1', () => {
    const state = makeState({
      tasks: [anchor('aSTR', 'STR')],
      userState: { lifetimeXP: 100, wallet: 100, rank: 'E', lastRolloverDate: '2026-10-10' },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { state: next, events } = runRollover(state, '2026-10-15', ids());

    const closedDays = next.dailyQuestLog.filter((day) => day.closed);

    expect(closedDays.map((day) => day.date)).toEqual([
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
    ]);
    expect(closedDays.map((day) => day.requiredCompletions.STR)).toEqual([1, 1, 1, 1, 1]);
    expect(closedDays.map((day) => day.netPointsChange)).toEqual([-5, -5, -5, -5, -5]);
    expect(closedDays.map((day) => day.lifetimeXPEnd)).toEqual([95, 90, 85, 80, 75]);

    expect(next.userState.lifetimeXP).toBe(75);
    expect(next.userState.wallet).toBe(75);
    expect(next.userState.penaltyStats).toEqual([]);
    expect(closedByDate(next, '2026-10-15')?.requiredCompletions.STR).toBe(1);
    expect(events).toEqual([]);
  });

  it('charges each missed row separately, including two rows of the same stat', () => {
    const rotating = { ...anchor('rSTR', 'STR'), isAnchor: false };
    const tasks = [...fiveAnchors(), rotating];
    const oneMiss = makeState({
      tasks,
      completions: ['aSTR', 'aVIT', 'aINT', 'aDISC', 'aSOC'].map((id) =>
        completion(id, '2026-10-10')
      ),
      dailyQuestLog: [openDay('2026-10-10', { selectedTaskIdPerStat: { STR: 'rSTR' } })],
    });
    const first = runRollover(oneMiss, '2026-10-11', ids());

    expect(first.penaltyNotice?.days[0]?.missed.map((miss) => miss.taskId)).toEqual(['rSTR']);
    expect(first.state.userState.lifetimeXP).toBe(95);

    const twoMisses = makeState({
      tasks,
      completions: ['aVIT', 'aINT', 'aDISC', 'aSOC'].map((id) => completion(id, '2026-10-10')),
      dailyQuestLog: [openDay('2026-10-10', { selectedTaskIdPerStat: { STR: 'rSTR' } })],
    });
    const second = runRollover(twoMisses, '2026-10-11', ids());

    expect(second.penaltyNotice?.days[0]?.missed.map((miss) => miss.taskId)).toEqual([
      'aSTR',
      'rSTR',
    ]);
    expect(second.penaltyNotice?.days[0]?.nominalDeduction).toBe(10);
    expect(second.state.userState.lifetimeXP).toBe(90);
  });

  it('clears a row as soon as it has one completion, regardless of a stored legacy requirement', () => {
    const state = makeState({
      completions: completedAll('2026-10-10'),
      dailyQuestLog: [openDay('2026-10-10', { closed: true, requiredCompletions: requiredAll(2) })],
    });
    const { state: next, events } = runRollover(state, '2026-10-11', ids());

    expect(closedByDate(next, '2026-10-10')).toMatchObject({
      closed: true,
      netPointsChange: 0,
      lifetimeXPEnd: 100,
    });
    expect(next.userState.lifetimeXP).toBe(100);
    expect(next.userState.wallet).toBe(100);
    expect(events).toEqual([]);
  });
});

/**
 * Appendix A scenario 4 through `runRollover`: a rank drop is immediate and ungated, so even a stat
 * with zero completions cannot hold the rank up (PRD §2.1, §7.6; D5).
 */
describe('runRollover balance gate (Appendix A scenario 4)', () => {
  it('drops an effective rank above the level rank even when a stat has zero completions', () => {
    const state = makeState({
      userState: {
        lifetimeXP: 200,
        wallet: 200,
        rank: 'D',
        statXP: { STR: 100, VIT: 100, INT: 100, DISC: 100, SOC: 0 },
        lastRolloverDate: '2026-10-10',
      },
      dailyQuestLog: [openDay('2026-10-10')],
    });
    const { state: next, events } = runRollover(state, '2026-10-11', ids());

    expect(next.userState.lifetimeXP).toBe(165);
    expect(next.userState.rank).toBe('E');
    expect(events).toEqual([
      { id: 'id1', type: 'rankDown', localDate: '2026-10-10', from: 'D', to: 'E', seen: false },
    ]);

    const closed = next.dailyQuestLog.find((day) => day.date === '2026-10-10');
    expect(closed).toMatchObject({ levelEnd: 4, rankEnd: 'E', netPointsChange: -35 });
  });
});

describe('per-row deduction edge cases', () => {
  it("closes a skipped day against the task list that existed then, not today's list", () => {
    const early = anchor('aEarly', 'STR');
    const late = {
      ...anchor('aLate', 'STR'),
      createdAt: '2026-10-12T08:00:00+07:00',
    };
    const state = makeState({
      tasks: [early, late],
      userState: { lifetimeXP: 100, wallet: 100, lastRolloverDate: '2026-10-10' },
      dailyQuestLog: [openDay('2026-10-10')],
    });

    const { state: next } = runRollover(state, '2026-10-13', ids());
    const closed = next.dailyQuestLog.filter((day) => day.closed);

    // aLate was created on 2026-10-12, so it is not a row on any of the three closed days.
    expect(closed.map((day) => day.netPointsChange)).toEqual([-5, -5, -5]);
    expect(next.userState.lifetimeXP).toBe(85);
  });

  it('loads a legacy day with two completions of one row without error and without a penalty', () => {
    const state = makeState({
      tasks: [anchor('aSTR', 'STR')],
      userState: { lifetimeXP: 100, wallet: 100, lastRolloverDate: '2026-10-10' },
      completions: [completion('aSTR', '2026-10-10')],
      dailyQuestLog: [
        openDay('2026-10-10', {
          requiredCompletions: requiredAll(2),
          actualCompletions: { ...zeroCounts(), STR: 2 },
        }),
      ],
    });

    const { state: next, penaltyNotice, events } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice).toBeNull();
    expect(events).toEqual([]);
    expect(next.userState.lifetimeXP).toBe(100);
  });

  it('produces no notice and no event when every pool is already zero', () => {
    const state = makeState({
      userState: {
        lifetimeXP: 0,
        wallet: 0,
        statXP: zeroCounts(),
        rank: 'E',
        lastRolloverDate: '2026-10-10',
      },
      dailyQuestLog: [openDay('2026-10-10')],
    });

    const { state: next, penaltyNotice, events } = runRollover(state, '2026-10-11', ids());

    expect(penaltyNotice).toBeNull();
    expect(events).toEqual([]);
    expect(next.milestoneEvents).toEqual([]);
    expect(next.userState.rank).toBe('E');
  });
});
