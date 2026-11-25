import type { LocalDate, Rank, Stat } from '../lib/types';

/** One quest row that was not completed on a closed day. */
export interface PenaltyNoticeMiss {
  readonly taskId: string;
  readonly taskName: string;
  readonly stat: Stat;
  readonly points: number;
}

/** How much one stat's `statXP` actually lost on a closed day. */
export interface PenaltyNoticeStatDeduction {
  readonly stat: Stat;
  readonly deducted: number;
}

/** One closed day with at least one missed row and at least one real deduction. */
export interface PenaltyNoticeDay {
  readonly date: LocalDate;
  /**
   * The rank held when this day was closed, before this day's own penalties. The name is kept for
   * the prototype, which reads it as "the rank used to price that day's rows".
   */
  readonly rankAtStart: Rank;
  readonly missed: PenaltyNoticeMiss[];
  readonly statXPDeducted: PenaltyNoticeStatDeduction[];
  readonly xpDeducted: number;
  readonly walletDeducted: number;
  readonly nominalDeduction: number;
  readonly freezeUsed: boolean;
}

/** A rank drop described without the id of the milestone event that carries it. */
export interface PenaltyNoticeRankDown {
  readonly localDate: LocalDate;
  readonly from: Rank;
  readonly to: Rank;
}

/** The local-only summary shown once after rollover (PRD §6; D24, D26). */
export interface PenaltyNotice {
  readonly version: 2;
  readonly forDate: LocalDate;
  readonly days: PenaltyNoticeDay[];
  readonly balancesBefore: { readonly xp: number; readonly wallet: number };
  readonly balancesAfter: { readonly xp: number; readonly wallet: number };
  readonly statXPBefore: Readonly<Record<Stat, number>>;
  readonly statXPAfter: Readonly<Record<Stat, number>>;
  readonly levelBefore: number;
  readonly levelAfter: number;
  readonly rankBefore: Rank;
  readonly rankAfter: Rank;
  readonly rankDowns: PenaltyNoticeRankDown[];
}
