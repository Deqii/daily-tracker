import type { PenaltyNoticeDay } from './penalty-notice';

/**
 * The penalty overlay's copy, kept separate from the component so the rules are plain and testable.
 * These are presentation rules only: they hide a pool that deducted nothing instead of printing a
 * `−0` (issue #184) and never decide game mechanics.
 */

/** The day block's pool line, listing only the pools that actually deducted something. */
export function deductionLine(
  day: Pick<PenaltyNoticeDay, 'xpDeducted' | 'walletDeducted'>
): string {
  const parts: string[] = [];

  if (day.xpDeducted > 0) {
    parts.push(`Lifetime XP −${day.xpDeducted}`);
  }

  if (day.walletDeducted > 0) {
    parts.push(`Wallet −${day.walletDeducted}`);
  }

  return parts.join(' · ');
}

export interface EarlierPenaltyTotals {
  readonly xp: number;
  readonly wallet: number;
  readonly statXP: number;
}

/** The actual deductions of the collapsed days, summed per pool and per stat. */
export function earlierPenaltyTotals(days: readonly PenaltyNoticeDay[]): EarlierPenaltyTotals {
  return days.reduce<EarlierPenaltyTotals>(
    (sum, day) => ({
      xp: sum.xp + day.xpDeducted,
      wallet: sum.wallet + day.walletDeducted,
      statXP: sum.statXP + day.statXPDeducted.reduce((inner, entry) => inner + entry.deducted, 0),
    }),
    { xp: 0, wallet: 0, statXP: 0 }
  );
}

/**
 * The collapsed days' summary line. A pool with a zero total is omitted; when both pools are zero
 * the stat XP total is shown instead, so the line always has a real number in it.
 */
export function earlierSummaryLabel(days: readonly PenaltyNoticeDay[]): string {
  const totals = earlierPenaltyTotals(days);
  const parts: string[] = [];

  if (totals.xp > 0) {
    parts.push(`−${totals.xp} XP`);
  }

  if (totals.wallet > 0) {
    parts.push(`−${totals.wallet} coins`);
  }

  const suffix = parts.length > 0 ? parts.join(' · ') : `−${totals.statXP} stat XP`;

  return `${days.length} earlier day${days.length === 1 ? '' : 's'} · ${suffix}`;
}
