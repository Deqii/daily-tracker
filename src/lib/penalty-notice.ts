import { clearPreference, readPreference, writeJsonPreference, type WriteResult } from './storage';
import type {
  PenaltyNotice,
  PenaltyNoticeDay,
  PenaltyNoticeMiss,
  PenaltyNoticeRankDown,
  PenaltyNoticeStatDeduction,
} from '../engine/penalty-notice';
import type { LocalDate, Rank, Stat } from './types';
import { STATS } from './types';

export type {
  PenaltyNotice,
  PenaltyNoticeDay,
  PenaltyNoticeMiss,
  PenaltyNoticeRankDown,
  PenaltyNoticeStatDeduction,
} from '../engine/penalty-notice';

export const PENALTY_NOTICE_KEY = 'daily-tracker:penaltyNotice';

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLocalDate(value: unknown): value is LocalDate {
  return typeof value === 'string' && LOCAL_DATE_PATTERN.test(value);
}

function isRank(value: unknown): value is Rank {
  return (
    value === 'E' ||
    value === 'D' ||
    value === 'C' ||
    value === 'B' ||
    value === 'A' ||
    value === 'S'
  );
}

function isStat(value: unknown): value is Stat {
  return (
    value === 'STR' || value === 'VIT' || value === 'INT' || value === 'DISC' || value === 'SOC'
  );
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return isNonNegativeInteger(value) && value > 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNoticeMiss(value: unknown): value is PenaltyNoticeMiss {
  return (
    isRecord(value) &&
    isNonEmptyString(value.taskId) &&
    isNonEmptyString(value.taskName) &&
    isStat(value.stat) &&
    isPositiveInteger(value.points)
  );
}

function isStatDeduction(value: unknown): value is PenaltyNoticeStatDeduction {
  return isRecord(value) && isStat(value.stat) && isPositiveInteger(value.deducted);
}

function isNoticeDay(value: unknown): value is PenaltyNoticeDay {
  return (
    isRecord(value) &&
    isLocalDate(value.date) &&
    isRank(value.rankAtStart) &&
    Array.isArray(value.missed) &&
    value.missed.length > 0 &&
    value.missed.every(isNoticeMiss) &&
    Array.isArray(value.statXPDeducted) &&
    value.statXPDeducted.every(isStatDeduction) &&
    isNonNegativeInteger(value.nominalDeduction) &&
    isNonNegativeInteger(value.xpDeducted) &&
    isNonNegativeInteger(value.walletDeducted) &&
    typeof value.freezeUsed === 'boolean'
  );
}

function isRankDown(value: unknown): value is PenaltyNoticeRankDown {
  return isRecord(value) && isLocalDate(value.localDate) && isRank(value.from) && isRank(value.to);
}

function isBalances(value: unknown): value is { readonly xp: number; readonly wallet: number } {
  return isRecord(value) && isNonNegativeInteger(value.xp) && isNonNegativeInteger(value.wallet);
}

function isStatXP(value: unknown): value is Record<Stat, number> {
  return isRecord(value) && STATS.every((stat) => isNonNegativeInteger(value[stat]));
}

export function isPenaltyNotice(value: unknown): value is PenaltyNotice {
  return (
    isRecord(value) &&
    value.version === 2 &&
    isLocalDate(value.forDate) &&
    Array.isArray(value.days) &&
    value.days.every(isNoticeDay) &&
    isBalances(value.balancesBefore) &&
    isBalances(value.balancesAfter) &&
    isStatXP(value.statXPBefore) &&
    isStatXP(value.statXPAfter) &&
    isPositiveInteger(value.levelBefore) &&
    isPositiveInteger(value.levelAfter) &&
    isRank(value.rankBefore) &&
    isRank(value.rankAfter) &&
    Array.isArray(value.rankDowns) &&
    value.rankDowns.every(isRankDown)
  );
}

/**
 * Reads the local notice ledger. A version 1 ledger (the old 2x summary) is cleared safely, and so
 * is a malformed one; neither can block the app.
 */
export function readPenaltyNotice(): PenaltyNotice | null {
  const raw = readPreference(PENALTY_NOTICE_KEY);

  if (raw === null) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    clearPenaltyNotice();
    return null;
  }

  if (!isPenaltyNotice(parsed)) {
    clearPenaltyNotice();
    return null;
  }

  return parsed;
}

export function writePenaltyNotice(notice: PenaltyNotice): WriteResult {
  return writeJsonPreference(PENALTY_NOTICE_KEY, notice);
}

export function clearPenaltyNotice(): WriteResult {
  return clearPreference(PENALTY_NOTICE_KEY);
}

export function mergePenaltyNotices(
  existing: PenaltyNotice | null,
  incoming: PenaltyNotice | null
): PenaltyNotice | null {
  if (existing === null) {
    return incoming;
  }

  if (incoming === null) {
    return existing;
  }

  const existingDates = new Set(existing.days.map((day) => day.date));

  if (incoming.days.every((day) => existingDates.has(day.date))) {
    return existing;
  }

  const daysByDate = new Map<LocalDate, PenaltyNoticeDay>();

  for (const day of existing.days) {
    daysByDate.set(day.date, day);
  }

  for (const day of incoming.days) {
    if (!daysByDate.has(day.date)) {
      daysByDate.set(day.date, day);
    }
  }

  const rankDownsByKey = new Map<string, PenaltyNoticeRankDown>();

  for (const rankDown of [...existing.rankDowns, ...incoming.rankDowns]) {
    const key = `${rankDown.localDate}:${rankDown.from}:${rankDown.to}`;
    rankDownsByKey.set(key, rankDown);
  }

  return {
    ...existing,
    forDate: incoming.forDate,
    days: [...daysByDate.values()].sort((left, right) => left.date.localeCompare(right.date)),
    balancesAfter: incoming.balancesAfter,
    statXPAfter: { ...incoming.statXPAfter },
    levelAfter: incoming.levelAfter,
    rankAfter: incoming.rankAfter,
    rankDowns: [...rankDownsByKey.values()].sort((left, right) =>
      left.localDate.localeCompare(right.localDate)
    ),
  };
}
