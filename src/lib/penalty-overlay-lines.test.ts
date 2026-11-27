import { describe, expect, it } from 'vitest';
import type { PenaltyNoticeDay } from './penalty-notice';
import { deductionLine, earlierPenaltyTotals, earlierSummaryLabel } from './penalty-overlay-lines';

function day(
  xpDeducted: number,
  walletDeducted: number,
  statXPDeducted: PenaltyNoticeDay['statXPDeducted'] = []
): PenaltyNoticeDay {
  return {
    date: '2026-11-02',
    rankAtStart: 'E',
    missed: [{ taskId: 'task', taskName: 'Task', stat: 'STR', points: 3 }],
    statXPDeducted,
    xpDeducted,
    walletDeducted,
    nominalDeduction: Math.max(xpDeducted, walletDeducted, 3),
    freezeUsed: false,
  };
}

describe('deductionLine', () => {
  it('shows both pools when both deducted', () => {
    expect(deductionLine(day(8, 5))).toBe('Lifetime XP −8 · Wallet −5');
  });

  it('shows only Lifetime XP when Wallet deducted nothing', () => {
    expect(deductionLine(day(8, 0))).toBe('Lifetime XP −8');
  });

  it('shows only Wallet when Lifetime XP deducted nothing', () => {
    expect(deductionLine(day(0, 5))).toBe('Wallet −5');
  });

  it('returns an empty string, so the line is omitted, when both pools are zero', () => {
    expect(deductionLine(day(0, 0))).toBe('');
  });
});

describe('earlierPenaltyTotals', () => {
  it('sums the actual deductions per pool and per stat', () => {
    expect(
      earlierPenaltyTotals([
        day(6, 6, [
          { stat: 'INT', deducted: 3 },
          { stat: 'SOC', deducted: 3 },
        ]),
        day(3, 0, [{ stat: 'VIT', deducted: 3 }]),
      ])
    ).toEqual({ xp: 9, wallet: 6, statXP: 9 });
  });
});

describe('earlierSummaryLabel', () => {
  it('shows both parts when both totals are positive', () => {
    expect(earlierSummaryLabel([day(6, 6), day(3, 3)])).toBe('2 earlier days · −9 XP · −9 coins');
  });

  it('shows only the XP part when the coin total is zero', () => {
    expect(earlierSummaryLabel([day(6, 0), day(3, 0)])).toBe('2 earlier days · −9 XP');
  });

  it('shows only the coin part when the XP total is zero', () => {
    expect(earlierSummaryLabel([day(0, 6), day(0, 3)])).toBe('2 earlier days · −9 coins');
  });

  it('falls back to the stat XP total when both pool totals are zero', () => {
    expect(
      earlierSummaryLabel([
        day(0, 0, [{ stat: 'INT', deducted: 6 }]),
        day(0, 0, [{ stat: 'VIT', deducted: 3 }]),
      ])
    ).toBe('2 earlier days · −9 stat XP');
  });

  it('uses the singular wording for one earlier day', () => {
    expect(earlierSummaryLabel([day(3, 0)])).toBe('1 earlier day · −3 XP');
  });
});
