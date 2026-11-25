<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { PenaltyNotice, PenaltyNoticeDay } from '../lib/penalty-notice';
  import { trapTab } from '../lib/focus';
  import { motionIsReduced, tween } from '../lib/tween';
  import { STATS, type Stat } from '../lib/types';
  import { app } from '../stores/app';
  import { statColorToken } from '../lib/today-page';

  const STAT_NAME: Record<Stat, string> = {
    STR: 'Strength',
    VIT: 'Vitality',
    INT: 'Intellect',
    DISC: 'Discipline',
    SOC: 'Social',
  };

  const CLOSE_MS = 180;
  const COUNT_MS = 900;

  const penaltyNotice = app.penaltyNotice;
  let shown = $state<PenaltyNotice | null>(null);
  let closing = $state(false);
  let xpShown = $state(0);
  let walletShown = $state(0);
  let olderOpen = $state(false);
  let continueButton = $state<HTMLButtonElement | null>(null);
  let dialog = $state<HTMLElement | null>(null);
  let body = $state<HTMLElement | null>(null);
  let returnFocus: HTMLElement | null = null;
  let open = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  function fmtDay(day: string): string {
    return new Date(`${day}T00:00:00`).toLocaleDateString('en-US', {
      day: 'numeric',
      month: 'short',
    });
  }

  function hasDeduction(day: PenaltyNoticeDay): boolean {
    return day.xpDeducted > 0 || day.walletDeducted > 0 || day.statXPDeducted.length > 0;
  }

  let visibleDays = $derived((shown?.days ?? []).filter(hasDeduction));
  let latest = $derived(visibleDays[visibleDays.length - 1]);
  let earlier = $derived(visibleDays.slice(0, -1));

  let earlierTotals = $derived(
    earlier.reduce(
      (sum, day) => ({
        xp: sum.xp + day.xpDeducted,
        wallet: sum.wallet + day.walletDeducted,
      }),
      { xp: 0, wallet: 0 }
    )
  );

  let earlierLabel = $derived(
    `${earlier.length} earlier day${earlier.length === 1 ? '' : 's'} · −${earlierTotals.xp} XP · −${earlierTotals.wallet} coins`
  );

  let changedStats = $derived.by(() => {
    const current = shown;

    if (current === null) {
      return [];
    }

    return STATS.filter((stat) => current.statXPBefore[stat] !== current.statXPAfter[stat]);
  });

  function isFloored(day: PenaltyNoticeDay): boolean {
    return day.xpDeducted < day.nominalDeduction || day.walletDeducted < day.nominalDeduction;
  }

  function startCountdown(current: PenaltyNotice): void {
    const xpFrom = current.balancesBefore.xp;
    const walletFrom = current.balancesBefore.wallet;
    const xpTo = current.balancesAfter.xp;
    const walletTo = current.balancesAfter.wallet;

    xpShown = xpFrom;
    walletShown = walletFrom;

    // `today.html`'s `countDown` returns before changing anything under reduced motion, so the
    // static before value stays readable. Mirror that instead of letting `tween` snap to the end.
    if (motionIsReduced() || (xpFrom === xpTo && walletFrom === walletTo)) {
      return;
    }

    tween((progress) => {
      xpShown = Math.round(xpFrom + (xpTo - xpFrom) * progress);
      walletShown = Math.round(walletFrom + (walletTo - walletFrom) * progress);
    }, COUNT_MS);
  }

  function finishClose(): void {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }

    app.acknowledgePenaltyNotice();
    shown = null;
    open = false;
    closing = false;

    const target = returnFocus;
    returnFocus = null;
    target?.focus();
  }

  function close(): void {
    if (closing) {
      return;
    }

    if (motionIsReduced()) {
      finishClose();
      return;
    }

    closing = true;
    closeTimer = setTimeout(finishClose, CLOSE_MS);
  }

  function toggleOlder(): void {
    olderOpen = !olderOpen;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (shown === null) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }

    if (event.key === 'Tab' && dialog !== null) {
      trapTab(event, dialog);
    }
  }

  $effect(() => {
    const incoming = $penaltyNotice;

    if (incoming === null) {
      if (!closing && open) {
        shown = null;
        open = false;
      }

      return;
    }

    if (closing) {
      return;
    }

    if (!open) {
      open = true;
      shown = incoming;
      olderOpen = false;
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      startCountdown(incoming);
      void tick().then(() => {
        if (body !== null) body.scrollTop = 0;
        continueButton?.focus({ preventScroll: true });
      });
      return;
    }

    shown = incoming;
    olderOpen = false;
    xpShown = incoming.balancesAfter.xp;
    walletShown = incoming.balancesAfter.wallet;
    void tick().then(() => {
      if (body !== null) body.scrollTop = 0;
    });
  });

  onDestroy(() => {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
    }
  });

  const dayLabel = (day: PenaltyNoticeDay): string => fmtDay(day.date);
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet penDay(day: PenaltyNoticeDay)}
  <section class="pen-day">
    <h3>{dayLabel(day)} <span>Rank {day.rankAtStart}</span></h3>
    <ul class="pen-miss">
      {#each day.missed as miss (miss.taskId)}
        <li>
          <span class="pen-name">{miss.taskName}</span>
          <span class="pen-tag" style={`--c: var(${statColorToken(miss.stat)})`}>{miss.stat}</span>
          <b class="pen-pt">−{miss.points}</b>
        </li>
      {/each}
    </ul>
    <div class="pen-chips">
      {#each day.statXPDeducted as entry (entry.stat)}
        <span class="pen-chip" style={`--c: var(${statColorToken(entry.stat)})`}
          >{entry.stat} −{entry.deducted}</span
        >
      {/each}
    </div>
    <p class="pen-ded">Lifetime XP −{day.xpDeducted} · Wallet −{day.walletDeducted}</p>
    {#if isFloored(day)}
      <p class="pen-note">Balances cannot go below 0, so less was deducted than the penalty.</p>
    {/if}
    {#if day.freezeUsed}
      <p class="pen-note">
        Freeze used. The streak was protected; the full penalty was still deducted.
      </p>
    {/if}
  </section>
{/snippet}

<div class="ov" id="pen-ov" hidden={shown === null} class:closing>
  <div
    bind:this={dialog}
    class="panel ovp pen"
    class:closing
    role="dialog"
    aria-modal="true"
    aria-labelledby="pen-title"
    aria-describedby="pen-sub"
  >
    <div class="pen-head">
      <h2 id="pen-title">Penalty applied</h2>
      <p class="pen-sub" id="pen-sub">
        Quest rows you skipped were closed and their points were deducted.
      </p>
    </div>
    <div class="pen-body" id="pen-body" bind:this={body}>
      <div id="pen-latest">
        {#if latest !== undefined}
          {@render penDay(latest)}
        {/if}
      </div>
      <div class="pen-older" id="pen-older" hidden={shown !== null && earlier.length === 0}>
        <button
          class="pen-toggle"
          id="pen-toggle"
          type="button"
          aria-expanded={olderOpen}
          aria-controls="pen-older-days"
          onclick={toggleOlder}
        >
          <span id="pen-older-label">{earlierLabel}</span>
          <span class="chev" aria-hidden="true"></span>
        </button>
        <div id="pen-older-days" hidden={!olderOpen}>
          {#each earlier as day (day.date)}
            {@render penDay(day)}
          {/each}
        </div>
      </div>
      <dl class="pen-totals" id="pen-totals">
        {#if shown !== null}
          <div>
            <dt>Lifetime XP</dt>
            <dd>
              <span class="pen-bal" id="pen-xp" aria-hidden="true">{xpShown}</span> → {shown
                .balancesAfter.xp}
            </dd>
          </div>
          <div>
            <dt>Wallet</dt>
            <dd>
              <span class="pen-bal" id="pen-wallet" aria-hidden="true">{walletShown}</span> → {shown
                .balancesAfter.wallet}
            </dd>
          </div>
          {#each changedStats as stat (stat)}
            <div>
              <dt>{STAT_NAME[stat]}</dt>
              <dd>
                <span class="pen-bal" aria-hidden="true">{shown.statXPBefore[stat]}</span> → {shown
                  .statXPAfter[stat]}
              </dd>
            </div>
          {/each}
          {#if shown.levelBefore !== shown.levelAfter}
            <div>
              <dt>Level</dt>
              <dd>
                <span class="pen-bal" aria-hidden="true">{shown.levelBefore}</span> → {shown.levelAfter}
              </dd>
            </div>
          {/if}
          {#if shown.rankBefore !== shown.rankAfter}
            <div>
              <dt>Rank</dt>
              <dd>
                <span class="pen-bal" aria-hidden="true">{shown.rankBefore}</span> → {shown.rankAfter}
              </dd>
            </div>
          {/if}
        {/if}
      </dl>
    </div>
    <div class="pen-foot">
      <button
        class="obtn"
        id="pen-continue"
        bind:this={continueButton}
        onclick={close}
        type="button"
      >
        Continue
      </button>
    </div>
  </div>
</div>
