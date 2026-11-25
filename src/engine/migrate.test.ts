import { describe, expect, it } from 'vitest';
import type { DailyQuestDay, Stat, Task, UserState } from '../lib/types';
import { migratePenaltyState } from './migrate';
import type { AppState } from './state';

const counts = (overrides: Partial<Record<Stat, number>> = {}): Record<Stat, number> => ({
  STR: 0,
  VIT: 0,
  INT: 0,
  DISC: 0,
  SOC: 0,
  ...overrides,
});

const task = (id: string, stat: Stat, isAnchor = true): Task => ({
  id,
  familyName: `Task ${id}`,
  stat,
  isAnchor,
  variants: [{ tier: 'easy', description: 'one', points: 5 }],
  createdAt: '2026-10-01T08:00:00+07:00',
});

const openDay = (date: string, overrides: Partial<DailyQuestDay> = {}): DailyQuestDay => ({
  date,
  selectedTaskIdPerStat: {},
  requiredCompletions: counts(),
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
  statXP: counts({ STR: 10, VIT: 10, INT: 10, DISC: 10, SOC: 10 }),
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
  tasks?: Task[];
  dailyQuestLog?: DailyQuestDay[];
  userState?: Partial<UserState>;
}): AppState => ({
  tasks: options.tasks ?? [task('aSTR', 'STR'), task('rVIT', 'VIT', false)],
  completions: [],
  dailyQuestLog: options.dailyQuestLog ?? [openDay('2026-10-10')],
  rewards: [],
  rewardPurchases: [],
  userState: userState(options.userState),
  milestoneEvents: [],
});

describe('migratePenaltyState', () => {
  it('returns the same state when there is nothing to change', () => {
    const input = state({
      dailyQuestLog: [openDay('2026-10-10', { requiredCompletions: counts({ STR: 1, VIT: 1 }) })],
    });

    expect(migratePenaltyState(input)).toBe(input);
  });

  it('clears the legacy penalty flags', () => {
    const input = state({ userState: { penaltyStats: ['STR', 'VIT'] } });
    const next = migratePenaltyState(input);

    expect(next.userState.penaltyStats).toEqual([]);
    expect(input.userState.penaltyStats).toEqual(['STR', 'VIT']);
  });

  it('resets a legacy 2 to one required completion without adding requirements', () => {
    const input = state({
      dailyQuestLog: [openDay('2026-10-10', { requiredCompletions: counts({ STR: 2, VIT: 2 }) })],
    });
    const next = migratePenaltyState(input);

    expect(next.dailyQuestLog[0]?.requiredCompletions).toEqual(counts({ STR: 1, VIT: 1 }));
  });

  it('migrates a mixed legacy open day and its flags in one pass', () => {
    const input = state({
      userState: { penaltyStats: ['STR'] },
      dailyQuestLog: [
        openDay('2026-10-10', {
          requiredCompletions: counts({ STR: 2, VIT: 1 }),
          actualCompletions: counts({ STR: 1, VIT: 1 }),
        }),
      ],
    });
    const next = migratePenaltyState(input);

    expect(next.dailyQuestLog[0]?.requiredCompletions).toEqual(counts({ STR: 1, VIT: 1 }));
    expect(next.dailyQuestLog[0]?.actualCompletions).toEqual(counts({ STR: 1, VIT: 1 }));
    expect(next.userState.penaltyStats).toEqual([]);
  });

  it('leaves a first-run open day with all-zero requirements unchanged', () => {
    const input = state({
      tasks: [],
      dailyQuestLog: [openDay('2026-10-10')],
    });

    expect(migratePenaltyState(input)).toBe(input);
  });

  it('clamps a legacy 2 even when that stat no longer has tasks', () => {
    // The requirement only matters for the stat-level history split; at close the engine derives
    // rows from the task library and neutralises non-quest-active stats (requiredForActiveStats),
    // so recomputing from today's tasks would be a behaviour change with no effect on the penalty.
    // Keep the non-destructive 2→1 clamp instead.
    const input = state({
      tasks: [],
      dailyQuestLog: [openDay('2026-10-10', { requiredCompletions: counts({ STR: 2 }) })],
    });
    const next = migratePenaltyState(input);

    expect(next.dailyQuestLog[0]?.requiredCompletions).toEqual(counts({ STR: 1 }));
  });

  it('keeps the open day completions and other counters', () => {
    const input = state({
      dailyQuestLog: [
        openDay('2026-10-10', {
          requiredCompletions: counts({ STR: 2 }),
          actualCompletions: counts({ STR: 1 }),
          netPointsChange: 5,
        }),
      ],
    });
    const next = migratePenaltyState(input);

    expect(next.dailyQuestLog[0]).toMatchObject({
      actualCompletions: counts({ STR: 1 }),
      netPointsChange: 5,
      closed: false,
    });
  });

  it('leaves a closed day untouched, even with a legacy 2', () => {
    const input = state({
      dailyQuestLog: [
        openDay('2026-10-10', {
          closed: true,
          requiredCompletions: counts({ STR: 2 }),
          actualCompletions: counts({ STR: 1 }),
        }),
      ],
    });
    const next = migratePenaltyState(input);

    expect(next.dailyQuestLog[0]?.requiredCompletions.STR).toBe(2);
  });

  it('leaves a day that is not the open day untouched', () => {
    const input = state({
      dailyQuestLog: [openDay('2026-10-09', { requiredCompletions: counts({ STR: 2 }) })],
    });
    const next = migratePenaltyState(input);

    expect(next.dailyQuestLog[0]?.requiredCompletions.STR).toBe(2);
  });

  it('is idempotent', () => {
    const input = state({
      userState: { penaltyStats: ['STR'] },
      dailyQuestLog: [openDay('2026-10-10', { requiredCompletions: counts({ STR: 2 }) })],
    });
    const once = migratePenaltyState(input);
    const twice = migratePenaltyState(once);

    expect(twice).toBe(once);
  });
});
