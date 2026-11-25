import { describe, expect, it } from 'vitest';
import type { Completion, Stat, Task } from '../lib/types';
import { pointsAwarded } from './points';
import {
  completedTaskIds,
  createdBeforeDay,
  deriveDayRows,
  missedDayRows,
  type DayRow,
} from './row-penalty';

const task = (
  id: string,
  stat: Stat,
  isAnchor: boolean,
  createdAt = '2026-10-10T10:00:00+07:00',
  points: readonly number[] = [5]
): Task => ({
  id,
  familyName: `Task ${id}`,
  stat,
  isAnchor,
  variants: points.map((value, index) => ({
    tier: index === 0 ? 'easy' : 'hard',
    description: `Variant ${index}`,
    points: value,
  })),
  createdAt,
});

const completion = (taskId: string, localDate: string, stat: Stat = 'STR'): Completion => ({
  id: `c-${taskId}-${localDate}`,
  taskId,
  taskName: `Task ${taskId}`,
  stat,
  variantTier: null,
  pointsAwarded: 5,
  completedAt: `${localDate}T09:00:00+07:00`,
  localDate,
});

const row = (taskId: string, stat: Stat, points: number, isAnchor = false): DayRow => ({
  taskId,
  taskName: `Task ${taskId}`,
  stat,
  points,
  isAnchor,
});

describe('createdBeforeDay', () => {
  it('accepts a task created on an earlier local day', () => {
    expect(createdBeforeDay(task('a', 'STR', false), '2026-10-11')).toBe(true);
  });

  it('rejects a task created on the same day', () => {
    expect(createdBeforeDay(task('a', 'STR', false), '2026-10-10')).toBe(false);
  });

  it('rejects a task created later', () => {
    expect(createdBeforeDay(task('a', 'STR', false), '2026-10-09')).toBe(false);
  });

  it('treats a malformed timestamp as existing rather than inventing a penalty', () => {
    expect(createdBeforeDay(task('a', 'STR', false, 'not-a-date'), '2026-10-11')).toBe(true);
  });
});

describe('deriveDayRows', () => {
  const tasks = [
    task('push-anchor', 'STR', true, '2026-10-01T09:00:00+07:00', [3]),
    task('push-rotate', 'STR', false, '2026-10-01T09:00:00+07:00', [10, 3]),
    task('water-anchor', 'VIT', true, '2026-10-01T09:00:00+07:00', [5]),
    task('water-rotate', 'VIT', false, '2026-10-01T09:00:00+07:00', [5]),
    task('later', 'INT', false, '2026-10-20T09:00:00+07:00', [5]),
  ];

  it('has one row per anchor plus one rotating pick per quest-active stat', () => {
    const rows = deriveDayRows(tasks, {}, '2026-10-15', 'E');

    expect(rows.map((entry) => entry.taskId)).toEqual([
      'push-anchor',
      'push-rotate',
      'water-anchor',
      'water-rotate',
    ]);
  });

  it('excludes a task created on or after the day', () => {
    const rows = deriveDayRows(tasks, {}, '2026-10-15', 'E');

    expect(rows.some((entry) => entry.taskId === 'later')).toBe(false);
  });

  it('prices a row from its lowest variant at the day rank', () => {
    const rows = deriveDayRows(tasks, {}, '2026-10-15', 'E');
    const rotating = rows.find((entry) => entry.taskId === 'push-rotate');

    expect(rotating?.points).toBe(pointsAwarded(3, 'E'));
    expect(rows.find((entry) => entry.taskId === 'push-anchor')?.points).toBe(
      pointsAwarded(3, 'E')
    );
  });

  it('keeps a stored pick that still names a rotating task of the stat', () => {
    const rows = deriveDayRows(
      [...tasks, task('push-other', 'STR', false)],
      { STR: 'push-other' },
      '2026-10-15',
      'E'
    );

    expect(rows.some((entry) => entry.taskId === 'push-other')).toBe(true);
  });

  it('falls back to the deterministic pick when the stored pick is not a rotating task', () => {
    const rows = deriveDayRows(tasks, { STR: 'push-anchor' }, '2026-10-15', 'E');

    expect(rows.some((entry) => entry.taskId === 'push-rotate')).toBe(true);
    expect(rows.filter((entry) => entry.stat === 'STR')).toHaveLength(2);
  });

  it('falls back when the stored pick no longer exists', () => {
    const rows = deriveDayRows(tasks, { STR: 'deleted' }, '2026-10-15', 'E');

    expect(rows.some((entry) => entry.taskId === 'push-rotate')).toBe(true);
  });

  it('returns no rows for a day with no eligible tasks', () => {
    expect(deriveDayRows(tasks, {}, '2026-09-01', 'E')).toEqual([]);
  });

  it('never mutates its inputs', () => {
    const picks = Object.freeze({ STR: 'push-rotate' });

    deriveDayRows(tasks, picks, '2026-10-15', 'E');

    expect(picks).toEqual({ STR: 'push-rotate' });
  });

  it('falls back when the stored pick was moved to another stat', () => {
    const moved = task('moved', 'VIT', false);
    const rows = deriveDayRows([...tasks, moved], { STR: 'moved' }, '2026-10-15', 'E');

    // `moved` is no longer a STR task, so the STR pick falls back to the deterministic one.
    expect(rows.filter((entry) => entry.stat === 'STR').map((entry) => entry.taskId)).toEqual([
      'push-anchor',
      'push-rotate',
    ]);
  });

  it('falls back when the stored rotating pick became an anchor', () => {
    const nowAnchor = task('push-other', 'STR', true);
    const rows = deriveDayRows([...tasks, nowAnchor], { STR: 'push-other' }, '2026-10-15', 'E');

    // Both STR anchors are rows, and the rotating pick falls back to the deterministic one.
    expect(rows.filter((entry) => entry.stat === 'STR').map((entry) => entry.taskId)).toEqual([
      'push-anchor',
      'push-other',
      'push-rotate',
    ]);
  });
});

describe('createdBeforeDay timezone safety', () => {
  it('compares the local day encoded in the timestamp, independent of its UTC offset', () => {
    const lateWest = task('w', 'STR', false, '2026-10-10T23:30:00-07:00');
    const earlyEast = task('e', 'STR', false, '2026-10-11T00:30:00+14:00');

    // Both timestamps encode a local 2026-10-10 as their first ten characters.
    expect(createdBeforeDay(lateWest, '2026-10-11')).toBe(true);
    expect(createdBeforeDay(earlyEast, '2026-10-11')).toBe(false);
    expect(createdBeforeDay(earlyEast, '2026-10-12')).toBe(true);
  });
});

describe('completedTaskIds', () => {
  it('returns only the tasks completed on the given day', () => {
    const ids = completedTaskIds(
      [completion('a', '2026-10-15'), completion('b', '2026-10-15'), completion('c', '2026-10-14')],
      '2026-10-15'
    );

    expect(ids).toEqual(new Set(['a', 'b']));
  });
});

describe('missedDayRows', () => {
  it('returns the rows with no completion on the day, in row order', () => {
    const rows = [row('a', 'STR', 5), row('b', 'VIT', 5), row('c', 'SOC', 5)];

    expect(missedDayRows(rows, [completion('b', '2026-10-15')], '2026-10-15')).toEqual([
      rows[0],
      rows[2],
    ]);
  });

  it('does not count a completion of the same task on another day', () => {
    expect(
      missedDayRows([row('a', 'STR', 5)], [completion('a', '2026-10-14')], '2026-10-15')
    ).toEqual([row('a', 'STR', 5)]);
  });

  it('returns every row when nothing was completed', () => {
    const rows = [row('a', 'STR', 5)];

    expect(missedDayRows(rows, [], '2026-10-15')).toEqual(rows);
  });
});
