import { describe, expect, it } from 'vitest';
import type { Stat } from '../lib/types';
import { STATS } from '../lib/types';
import { applyRowPenalty, buildRequired, evaluateDay } from './evaluation';
import type { DayRow } from './row-penalty';

const record = (entries: Partial<Record<Stat, number>>): Record<Stat, number> => {
  const result = {} as Record<Stat, number>;

  for (const stat of STATS) {
    result[stat] = entries[stat] ?? 0;
  }

  return result;
};

const row = (stat: Stat, points: number, taskId = `t-${stat}-${points}`): DayRow => ({
  taskId,
  taskName: taskId,
  stat,
  points,
  isAnchor: false,
});

describe('buildRequired', () => {
  it('gives 0 to every stat when none is quest-active', () => {
    expect(buildRequired([])).toEqual(record({}));
  });

  it('gives 1 to every quest-active stat and 0 to the rest', () => {
    expect(buildRequired(['STR', 'SOC'])).toEqual(record({ STR: 1, SOC: 1 }));
  });

  it('never requires a second completion', () => {
    for (const stat of STATS) {
      expect(buildRequired(STATS)[stat]).toBe(1);
    }
  });

  it('does not depend on the order of the inputs', () => {
    expect(buildRequired(['SOC', 'STR', 'VIT'])).toEqual(buildRequired(['STR', 'VIT', 'SOC']));
  });

  it('always returns all five stats', () => {
    expect(Object.keys(buildRequired(['STR'])).sort()).toEqual([...STATS].sort());
  });
});

describe('evaluateDay', () => {
  it('marks a normal miss', () => {
    const result = evaluateDay(record({ STR: 1, VIT: 1 }), record({ STR: 1, VIT: 0 }));

    expect(result).toEqual({ missed: ['VIT'], satisfied: ['STR'] });
  });

  it('treats 0 of 1 as a miss', () => {
    expect(evaluateDay(record({ STR: 1 }), record({}))).toEqual({
      missed: ['STR'],
      satisfied: [],
    });
    expect(evaluateDay(record({ STR: 1 }), record({ STR: 0 }))).toEqual({
      missed: ['STR'],
      satisfied: [],
    });
  });

  it('treats 1 of 1 as satisfied', () => {
    expect(evaluateDay(record({ STR: 1 }), record({ STR: 1 }))).toEqual({
      missed: [],
      satisfied: ['STR'],
    });
  });

  it('puts a stat with required 0 in neither list, even with completions', () => {
    expect(evaluateDay(record({}), record({ STR: 5 }))).toEqual({ missed: [], satisfied: [] });
  });

  it('returns both lists in the fixed stat order', () => {
    const required = record({ STR: 1, VIT: 1, INT: 1, DISC: 1, SOC: 1 });
    const actual = record({ STR: 1, VIT: 0, INT: 0, DISC: 1, SOC: 1 });

    expect(evaluateDay(required, actual)).toEqual({
      missed: ['VIT', 'INT'],
      satisfied: ['STR', 'DISC', 'SOC'],
    });
  });

  it('returns empty lists when no stat is required', () => {
    expect(evaluateDay(record({}), record({ STR: 3, VIT: 3 }))).toEqual({
      missed: [],
      satisfied: [],
    });
  });
});

describe('applyRowPenalty', () => {
  it('deducts each missed row once from its stat and from both balances', () => {
    const result = applyRowPenalty(
      { lifetimeXP: 1000, wallet: 500, statXP: record({ STR: 50, VIT: 50 }) },
      [row('STR', 8), row('STR', 5), row('VIT', 10)]
    );

    expect(result).toEqual({
      lifetimeXP: 977,
      wallet: 477,
      statXP: record({ STR: 37, VIT: 40 }),
      xpDeducted: 23,
      walletDeducted: 23,
      statXPDeducted: [
        { stat: 'STR', deducted: 13 },
        { stat: 'VIT', deducted: 10 },
      ],
      nominalDeduction: 23,
    });
  });

  it('clamps Lifetime XP at 0 while Wallet still takes the full deduction', () => {
    const result = applyRowPenalty({ lifetimeXP: 10, wallet: 100, statXP: record({}) }, [
      row('STR', 5),
      row('VIT', 10),
    ]);

    expect(result.lifetimeXP).toBe(0);
    expect(result.xpDeducted).toBe(10);
    expect(result.wallet).toBe(85);
    expect(result.walletDeducted).toBe(15);
  });

  it('clamps Wallet at 0 while Lifetime XP still takes the full deduction', () => {
    const result = applyRowPenalty({ lifetimeXP: 100, wallet: 3, statXP: record({}) }, [
      row('STR', 5),
    ]);

    expect(result.lifetimeXP).toBe(95);
    expect(result.xpDeducted).toBe(5);
    expect(result.wallet).toBe(0);
    expect(result.walletDeducted).toBe(3);
  });

  it('floors each stat separately without borrowing from another stat', () => {
    const result = applyRowPenalty(
      { lifetimeXP: 1000, wallet: 1000, statXP: record({ STR: 3, VIT: 1 }) },
      [row('STR', 5), row('VIT', 10)]
    );

    expect(result.statXP).toEqual(record({}));
    expect(result.statXPDeducted).toEqual([
      { stat: 'STR', deducted: 3 },
      { stat: 'VIT', deducted: 1 },
    ]);
  });

  it('clamps both balances at 0', () => {
    const result = applyRowPenalty({ lifetimeXP: 4, wallet: 3, statXP: record({}) }, [
      row('STR', 10),
    ]);

    expect(result.lifetimeXP).toBe(0);
    expect(result.wallet).toBe(0);
    expect(result.xpDeducted).toBe(4);
    expect(result.walletDeducted).toBe(3);
  });

  it('deducts nothing when there are no missed rows', () => {
    const state = { lifetimeXP: 17, wallet: 23, statXP: record({ STR: 9 }) };

    expect(applyRowPenalty(state, [])).toEqual({
      lifetimeXP: 17,
      wallet: 23,
      statXP: record({ STR: 9 }),
      xpDeducted: 0,
      walletDeducted: 0,
      statXPDeducted: [],
      nominalDeduction: 0,
    });
  });

  it('does not mutate its inputs', () => {
    const state = Object.freeze({
      lifetimeXP: 20,
      wallet: 20,
      statXP: Object.freeze(record({ STR: 20 })),
    });
    const missed = Object.freeze([row('STR', 5)]);

    const result = applyRowPenalty(state, missed);

    expect(result.lifetimeXP).toBe(15);
    expect(result.wallet).toBe(15);
    expect(result.statXP.STR).toBe(15);
    expect(state.lifetimeXP).toBe(20);
    expect(state.statXP.STR).toBe(20);
  });
});
