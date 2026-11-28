import { describe, expect, it } from 'vitest';
import { completeTask } from '../engine/complete-task';
import { deriveDayRows } from '../engine/row-penalty';
import { runRollover } from '../engine/run-rollover';
import type { AppState } from '../engine/state';
import type { DailyQuestDay, Stat, Task, Tier, UserState } from '../lib/types';
import { STATS } from '../lib/types';

/**
 * Issue #184 reference vectors V1, V2, V3 and V7. These are the hand-checked arithmetic vectors
 * from the issue; they are the reference, so a mismatch is a defect in the code, not a test to
 * relax. Rank E (x0.5) unless stated; a 5-point anchor awards ceil(5 x 0.5) = 3.
 */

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

const task = (
  id: string,
  stat: Stat,
  points: number,
  createdAt = '2020-01-01T00:00:00+00:00'
): Task => ({
  id,
  familyName: `Task ${stat}`,
  stat,
  isAnchor: true,
  variants: [{ tier: 'easy', description: 'one', points }],
  createdAt,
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
  statXP: counts({ STR: 20, VIT: 20, INT: 20, DISC: 20, SOC: 20 }),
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

const state = (options: {
  tasks: Task[];
  dailyQuestLog?: DailyQuestDay[];
  userState?: Partial<UserState>;
}): AppState => ({
  tasks: options.tasks,
  completions: [],
  dailyQuestLog: options.dailyQuestLog ?? [openDay('2026-10-10')],
  rewards: [],
  rewardPurchases: [],
  userState: userState(options.userState),
  milestoneEvents: [],
});

const completeAll = (input: AppState, date: string, taskIds: readonly string[]): AppState => {
  let current = input;

  for (const taskId of taskIds) {
    const result = completeTask(
      current,
      { taskId, variantTier: null },
      new Date(`${date}T12:00:00`),
      ids()
    );

    if (!result.ok) throw new Error(`Expected ${taskId} to complete, got ${result.error}`);

    current = result.value.state;
  }

  return current;
};

describe('V1: three days, one miss then two perfect days', () => {
  it('deducts 3 for the missed SOC row and reaches xp 139 with statXP STR..DISC 29 and SOC 23', () => {
    const DAY1 = '2026-10-10';
    const DAY2 = '2026-10-11';
    const DAY3 = '2026-10-12';
    const DAY4 = '2026-10-13';
    const tasks = fiveAnchors(5);

    let current = state({
      tasks,
      dailyQuestLog: [openDay(DAY1)],
      userState: {
        lifetimeXP: 100,
        wallet: 100,
        statXP: counts({ STR: 20, VIT: 20, INT: 20, DISC: 20, SOC: 20 }),
      },
    });

    current = completeAll(current, DAY1, ['aSTR', 'aVIT', 'aINT', 'aDISC']);
    expect(current.userState.lifetimeXP).toBe(112);

    current = runRollover(current, DAY2, ids()).state;
    expect(current.userState.lifetimeXP).toBe(109);
    expect(current.userState.wallet).toBe(109);
    expect(current.userState.statXP.SOC).toBe(17);
    expect(current.userState.rank).toBe('E');

    current = completeAll(current, DAY2, ['aSTR', 'aVIT', 'aINT', 'aDISC', 'aSOC']);
    expect(current.userState.lifetimeXP).toBe(124);
    expect(current.userState.statXP.SOC).toBe(20);

    current = runRollover(current, DAY3, ids()).state;
    expect(current.userState.lifetimeXP).toBe(124);

    current = completeAll(current, DAY3, ['aSTR', 'aVIT', 'aINT', 'aDISC', 'aSOC']);
    expect(current.userState.lifetimeXP).toBe(139);

    const afterClose = runRollover(current, DAY4, ids());

    expect(afterClose.state.userState.lifetimeXP).toBe(139);
    expect(afterClose.state.userState.wallet).toBe(139);
    expect(afterClose.state.userState.statXP).toEqual(
      counts({ STR: 29, VIT: 29, INT: 29, DISC: 29, SOC: 23 })
    );
    expect(afterClose.state.userState.penaltyStats).toEqual([]);
    expect(afterClose.state.userState.rank).toBe('E');
    expect(afterClose.state.milestoneEvents).toContainEqual(
      expect.objectContaining({ type: 'levelUp', localDate: DAY3, from: 3, to: 4 })
    );
  });
});

describe('V2: four missed days opened late, with separate per-pool floors', () => {
  it('floors XP and Wallet while statXP keeps draining: 25, 10, 0, 0 and statXP 8', () => {
    const D0 = '2026-10-10';
    const D1 = '2026-10-11';
    const D2 = '2026-10-12';
    const D3 = '2026-10-13';
    const D4 = '2026-10-14';

    const start = state({
      tasks: fiveAnchors(5),
      dailyQuestLog: [openDay(D0)],
      userState: {
        lifetimeXP: 40,
        wallet: 40,
        statXP: counts({ STR: 20, VIT: 20, INT: 20, DISC: 20, SOC: 20 }),
        lastRolloverDate: D0,
      },
    });

    const { state: next, penaltyNotice } = runRollover(start, D4, ids());
    const closed = next.dailyQuestLog.filter((day) => day.closed);

    expect(closed.map((day) => day.date)).toEqual([D0, D1, D2, D3]);
    expect(closed.map((day) => day.lifetimeXPEnd)).toEqual([25, 10, 0, 0]);
    expect(closed.map((day) => day.levelEnd)).toEqual([2, 1, 1, 1]);
    expect(closed.map((day) => day.netPointsChange)).toEqual([-15, -15, -10, 0]);

    expect(next.userState.lifetimeXP).toBe(0);
    expect(next.userState.wallet).toBe(0);
    expect(next.userState.statXP).toEqual(counts({ STR: 8, VIT: 8, INT: 8, DISC: 8, SOC: 8 }));
    expect(next.userState.rank).toBe('E');

    // statXP can still be deducted after both balances hit 0, so all four days are in the notice.
    expect(penaltyNotice?.days.map((day) => day.date)).toEqual([D0, D1, D2, D3]);
    expect(penaltyNotice?.days[2]).toMatchObject({ xpDeducted: 10, walletDeducted: 10 });
    expect(penaltyNotice?.days[3]).toMatchObject({ xpDeducted: 0, walletDeducted: 0 });
    expect(penaltyNotice?.days[3]?.statXPDeducted).toEqual([
      { stat: 'STR', deducted: 3 },
      { stat: 'VIT', deducted: 3 },
      { stat: 'INT', deducted: 3 },
      { stat: 'DISC', deducted: 3 },
      { stat: 'SOC', deducted: 3 },
    ]);
  });
});

describe('V3: Rank D, all five missed, rank drop', () => {
  it('deducts 7 per row (35 per pool), drops D to E, and emits one rankDown', () => {
    const DAY1 = '2026-10-10';
    const DAY2 = '2026-10-11';

    const start = state({
      tasks: fiveAnchors(10),
      dailyQuestLog: [openDay(DAY1)],
      userState: {
        lifetimeXP: 360,
        wallet: 360,
        statXP: counts({ STR: 72, VIT: 72, INT: 72, DISC: 72, SOC: 72 }),
        rank: 'D',
      },
    });

    const { state: next, events } = runRollover(start, DAY2, ids());

    expect(next.userState.lifetimeXP).toBe(325);
    expect(next.userState.wallet).toBe(325);
    expect(next.userState.statXP).toEqual(counts({ STR: 65, VIT: 65, INT: 65, DISC: 65, SOC: 65 }));
    expect(next.userState.rank).toBe('E');
    expect(events).toEqual([
      { id: 'id1', type: 'rankDown', localDate: DAY1, from: 'D', to: 'E', seen: false },
    ]);
  });
});

describe('V7: lowest variant, per-pool floors, and the created-that-day exemption', () => {
  const DAY1 = '2026-10-10';
  const DAY2 = '2026-10-11';

  const anchorWith = (
    id: string,
    stat: Stat,
    points: readonly number[],
    createdAt?: string
  ): Task => ({
    id,
    familyName: `Task ${id}`,
    stat,
    isAnchor: true,
    variants: points.map((value, index): { tier: Tier; description: string; points: number } => ({
      tier: index === 0 ? 'easy' : 'hard',
      description: `Variant ${index}`,
      points: value,
    })),
    createdAt: createdAt ?? '2020-01-01T00:00:00+00:00',
  });

  const tasks = [
    anchorWith('A', 'STR', [3, 10]),
    anchorWith('B', 'STR', [5]),
    anchorWith('C', 'VIT', [5], `${DAY1}T08:00:00+07:00`),
  ];

  it('prices A at its lowest variant (2), floors Wallet and STR statXP, and exempts C on its own day', () => {
    const start = state({
      tasks,
      dailyQuestLog: [openDay(DAY1)],
      userState: {
        lifetimeXP: 20,
        wallet: 1,
        statXP: counts({ STR: 4, VIT: 5 }),
      },
    });

    const { state: next, penaltyNotice } = runRollover(start, DAY2, ids());

    // A (lowest 3 at E) = 2, B (5 at E) = 3, C is exempt because it was created that day.
    expect(penaltyNotice?.days[0]?.missed.map((miss) => [miss.taskId, miss.points])).toEqual([
      ['A', 2],
      ['B', 3],
    ]);
    expect(penaltyNotice?.days[0]?.nominalDeduction).toBe(5);
    expect(next.userState.lifetimeXP).toBe(15);
    expect(next.userState.wallet).toBe(0);
    expect(next.userState.statXP).toEqual(counts({ STR: 0, VIT: 5 }));
  });

  it('makes C a row on the next day', () => {
    const dayOne = deriveDayRows(tasks, {}, DAY1, 'E');
    const dayTwo = deriveDayRows(tasks, {}, DAY2, 'E');

    expect(dayOne.some((row) => row.taskId === 'C')).toBe(false);
    expect(dayTwo.some((row) => row.taskId === 'C')).toBe(true);
  });
});
