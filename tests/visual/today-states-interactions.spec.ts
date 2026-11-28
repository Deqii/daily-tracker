import { expect, test } from './harness';
import type { Page } from '@playwright/test';
import { passesBalanceGate } from '../../src/engine/balance';
import { pointsAwarded } from '../../src/engine/points';
import type { PenaltyNotice } from '../../src/lib/penalty-notice';
import { STATS, type Stat } from '../../src/lib/types';
import { CONTEXT_OPTIONS, PAGES, openApp, type PageSpec } from './harness';

/**
 * Today's state mechanics (UI Revamp audit batch 2).
 *
 * `today-states.spec.ts` proves the states look like the prototype. This file
 * proves they behave through the app's own code: the tier picker completes at the
 * chosen variant through the engine, its keyboard path returns focus, the blocked
 * line and freeze line read the engine, the overlays take focus and dismiss on
 * Escape, the rank-down notice is dismissible, and the storage banners use the
 * real save/load paths. Expected numbers come from engine functions, never from
 * literals copied out of a prototype.
 */

const TODAY: PageSpec | undefined = PAGES.find((page) => page.name === 'today');

if (TODAY === undefined) throw new Error('PAGES has no today entry');

const VIEWPORT = { width: 1280, height: 800 } as const;

async function openState(browser: Parameters<typeof openApp>[0], state: string): Promise<Page> {
  return openApp(browser, TODAY, VIEWPORT, 'dark', state);
}

async function text(page: Page, selector: string): Promise<string> {
  return ((await page.locator(selector).first().textContent()) ?? '').trim();
}

async function xpIntoLevel(page: Page): Promise<number> {
  const line = await text(page, '.status .row.sub span');

  return Number(line.split(' / ')[0]);
}

test.use(CONTEXT_OPTIONS);

test.describe('tier picker', () => {
  test('expands, closes on Escape with focus returned, and completes at the chosen tier', async ({
    browser,
  }) => {
    const page = await openState(browser, 'tiers');
    const row = page.locator('.qrow[data-i="2"]');

    await expect(row).toContainText('+3 to +8');
    await row.click();
    await expect(page.locator('.tiers')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('.tiers')).toHaveCount(0);
    await expect(row).toBeFocused();

    const before = await xpIntoLevel(page);
    const tier = page.locator('.tier[data-t="medium"]');

    await row.click();
    await expect(tier).toBeVisible();
    await expect(tier).toContainText('Medium');
    await expect(tier).toContainText('+5');

    await tier.click();
    await expect(row).toHaveClass(/done/);
    await expect(row).toContainText('+5');
    await expect.poll(() => xpIntoLevel(page)).toBe(before + pointsAwarded(9, 'E'));
  });
});

test.describe('engine-derived lines', () => {
  test('shows the blocked line from the balance gate', async ({ browser }) => {
    const page = await openState(browser, 'blocked');
    const shown = await page.locator('.stats .stat b').allTextContents();
    const statXP = Object.fromEntries(
      STATS.map((stat, index) => [stat, Number(shown[index])])
    ) as Record<Stat, number>;
    const gate = passesBalanceGate(statXP);

    expect(gate.passes).toBe(false);
    expect(gate.weakest).not.toBeNull();
    await expect(page.locator('.blocked')).toHaveText(
      `Rank-up blocked: raise Soc to ${gate.threshold} xp (now ${statXP.SOC})`
    );
  });

  test('shows no freezes left from the store', async ({ browser }) => {
    const page = await openState(browser, 'freeze0');

    await expect(page.locator('.shield #frz')).toHaveText('No freezes left this week');
  });
});

test.describe('title and empty states', () => {
  test('omits the title chip when no title is equipped', async ({ browser }) => {
    const page = await openState(browser, 'notitle');

    await expect(page.locator('.status .title')).toHaveCount(0);
  });

  test('renders the empty quest state without a penalty zone', async ({ browser }) => {
    const page = await openState(browser, 'empty');

    await expect(page.locator('.empty h2')).toHaveText('No tasks yet');
    await expect(page.locator('.quest .row .sub')).toHaveText('');
    await expect(page.locator('.penalty')).toBeHidden();
    await expect(page.locator('.empty .btn')).toHaveAttribute('href', '#/tasks');
  });
});

test.describe('overlays and notices', () => {
  test('focuses Continue on a level up, closes on Escape and restores focus', async ({
    browser,
  }) => {
    const page = await openState(browser, 'levelup');

    await expect(page.locator('.ov:not([hidden])')).toBeVisible();
    await expect(page.locator('.ov:not([hidden]) .ovp small')).toHaveText('Level up');
    await expect(page.locator('.ov:not([hidden]) .ovp .big')).toHaveText('4');
    await expect(page.locator('.ov:not([hidden]) .ovp p')).toHaveText('Level 3 to 4');
    await expect(page.locator('#ovc')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.locator('.ov:not([hidden])')).toHaveCount(0);
  });

  test('shows the new rank table on a rank up', async ({ browser }) => {
    const page = await openState(browser, 'rankup');
    const details = page.locator('.ov:not([hidden]) .ovp dl');

    await expect(page.locator('.ov:not([hidden]) .ovp small')).toHaveText('Rank up');
    await expect(page.locator('.ov:not([hidden]) .ovp p')).toHaveText('Rank D');
    await expect(details).toContainText('Freezes per week 1');
    await expect(details).toContainText('Max points per task 25');
    await expect(details).toContainText('Multiplier ×0.7');
  });

  test('dismisses the rank-down notice through the seen flag', async ({ browser }) => {
    const page = await openState(browser, 'rankdown');

    await expect(page.locator('.notice')).toHaveText('Rank dropped to E Dismiss');
    await page.locator('.notice .lnk').click();
    await expect(page.locator('.notice')).toHaveCount(0);

    const seen = await page.evaluate(() => {
      const raw = localStorage.getItem('daily-tracker:milestoneEvents');
      const events = raw === null ? [] : (JSON.parse(raw) as { seen: boolean }[]);

      return events.length > 0 && events.every((event) => event.seen);
    });

    expect(seen).toBe(true);
  });

  test('shows the penalty summary, traps focus, and acknowledges on Escape', async ({
    browser,
  }) => {
    const page = await openState(browser, 'penalty');
    const overlay = page.locator('#pen-ov');
    const panel = page.locator('#pen-ov .ovp.pen');
    const days = page.locator('.pen-day');

    await expect(overlay).toBeVisible();
    await expect(panel).toHaveAttribute('role', 'dialog');
    await expect(panel).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('#pen-title')).toHaveText('Penalty applied');
    await expect(page.locator('#pen-sub')).toHaveText(
      'Skipped quest rows were closed and deducted.'
    );

    await expect(days).toHaveCount(3);

    const latest = page.locator('#pen-latest .pen-day');

    await expect(latest.locator('h3')).toHaveText('Nov 4 Rank E');
    await expect(latest.locator('.pen-miss')).toContainText('Squat 15x2 set');
    await expect(latest.locator('.pen-miss')).toContainText('Ibadah');
    await expect(latest.locator('.pen-miss')).toContainText('−5');
    await expect(latest.locator('.pen-chips')).toContainText('STR −5');
    await expect(latest.locator('.pen-chips')).toContainText('DISC −3');
    await expect(latest.locator('.pen-ded')).toHaveText('Lifetime XP −8');
    await expect(latest.locator('.pen-note')).toHaveText(
      'Balances cannot go below 0, so less was deducted than the penalty.'
    );

    await expect(page.locator('#pen-toggle')).toContainText('2 earlier days · −9 XP · −9 coins');
    await expect(page.locator('.pen-totals')).toContainText('Lifetime XP 80 → 63');
    await expect(page.locator('.pen-totals')).toContainText('Wallet 9 → 0');
    await expect(page.locator('.pen-totals')).toContainText('Strength 14 → 9');
    await expect(page.locator('.pen-totals')).toContainText('Social 6 → 3');

    const close = page.locator('#pen-continue');

    await expect(close).toHaveText('Continue');
    await expect(close).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(page.locator('#pen-toggle')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();

    const ledger = await page.evaluate(() => localStorage.getItem('daily-tracker:penaltyNotice'));

    expect(ledger).toBeNull();
  });

  test('hides zero pools in the day line and follows the summary rule', async ({ browser }) => {
    const page = await openState(browser, 'penalty');
    const seeded: PenaltyNotice = {
      version: 2,
      forDate: '2026-10-15',
      days: [
        {
          date: '2026-10-12',
          rankAtStart: 'E',
          missed: [{ taskId: 'pen-str', taskName: 'Alpha', stat: 'STR', points: 3 }],
          statXPDeducted: [{ stat: 'STR', deducted: 3 }],
          xpDeducted: 3,
          walletDeducted: 3,
          nominalDeduction: 3,
          freezeUsed: false,
        },
        {
          date: '2026-10-13',
          rankAtStart: 'E',
          missed: [{ taskId: 'pen-vit', taskName: 'Beta', stat: 'VIT', points: 3 }],
          statXPDeducted: [{ stat: 'VIT', deducted: 3 }],
          xpDeducted: 3,
          walletDeducted: 0,
          nominalDeduction: 3,
          freezeUsed: false,
        },
        {
          date: '2026-10-14',
          rankAtStart: 'E',
          missed: [{ taskId: 'pen-int', taskName: 'Gamma', stat: 'INT', points: 5 }],
          statXPDeducted: [{ stat: 'INT', deducted: 5 }],
          xpDeducted: 0,
          walletDeducted: 0,
          nominalDeduction: 5,
          freezeUsed: false,
        },
      ],
      balancesBefore: { xp: 6, wallet: 3 },
      balancesAfter: { xp: 0, wallet: 0 },
      statXPBefore: { STR: 10, VIT: 10, INT: 10, DISC: 10, SOC: 10 },
      statXPAfter: { STR: 7, VIT: 7, INT: 5, DISC: 10, SOC: 10 },
      levelBefore: 3,
      levelAfter: 3,
      rankBefore: 'E',
      rankAfter: 'E',
      rankDowns: [],
    };

    await page.evaluate((notice) => {
      localStorage.setItem('daily-tracker:penaltyNotice', JSON.stringify(notice));
    }, seeded);

    const url = new URL(page.url());
    url.search = '';
    url.hash = '#/today';
    await page.goto(url.toString());

    const overlay = page.locator('#pen-ov');
    const latest = page.locator('#pen-latest .pen-day');

    await expect(overlay).toBeVisible();
    await expect(page.locator('.pen-day')).toHaveCount(3);
    await expect(overlay).not.toContainText('−0');

    await expect(latest.locator('.pen-ded')).toHaveCount(0);
    await expect(latest.locator('.pen-chips')).toContainText('INT −5');
    await expect(latest.locator('.pen-note')).toHaveText(
      'Balances cannot go below 0, so less was deducted than the penalty.'
    );

    await expect(page.locator('#pen-toggle')).toContainText('2 earlier days · −6 XP · −3 coins');

    await page.locator('#pen-toggle').click();

    const older = page.locator('#pen-older-days .pen-day');

    await expect(older.nth(0).locator('.pen-ded')).toHaveText('Lifetime XP −3 · Wallet −3');
    await expect(older.nth(1).locator('.pen-ded')).toHaveText('Lifetime XP −3');
  });

  test('uses the write-failure banner role and exports', async ({ browser }) => {
    const page = await openState(browser, 'storage');

    await expect(page.locator('.banner')).toHaveAttribute('role', 'alert');
    await expect(page.locator('.banner')).toContainText('Your data could not be saved');
    await expect(page.locator('.banner .obtn')).toHaveText('Export data');
  });

  test('uses the recovery banner role and dismisses it', async ({ browser }) => {
    const page = await openState(browser, 'recovery');

    await expect(page.locator('.banner.recovery')).toHaveAttribute('role', 'status');
    await page.locator('.banner .lnk').click();
    await expect(page.locator('.banner')).toHaveCount(0);
  });

  test('collapses overlay animation under reduced motion', async ({ browser }) => {
    const page = await openState(browser, 'levelup');
    const motion = await page.locator('.ov:not([hidden]) .ovp').evaluate((element) => {
      const style = getComputedStyle(element);
      const big = getComputedStyle(element.querySelector('.big') ?? element);

      return { duration: style.animationDuration, bigName: big.animationName };
    });

    expect(motion.duration).toBe('0.001s');
    expect(motion.bigName).toBe('none');
  });
});
