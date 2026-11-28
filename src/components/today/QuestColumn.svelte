<script lang="ts">
  import { tick } from 'svelte';
  import { statColorToken, statLabel, systemMessage } from '../../lib/today-page';
  import { questPointsLabel, tierLabel } from '../../lib/today-lines';
  import { resolvedToken } from '../../lib/tokens';
  import { FX_MS, motionIsReduced } from '../../lib/tween';
  import { app } from '../../stores/app';
  import { showToast } from '../../stores/toast';
  import { type Stat, type Tier } from '../../lib/types';

  /**
   * The quest column (UI Revamp Issue 2; issue #184). The message types at one
   * character per 18 ms and every row shows what a skip costs before it applies:
   * its lowest-points award at the current rank. A completion floats `+N XP`
   * inside an expanding ring at the click position for 1100 ms and raises a toast
   * naming the row.
   *
   * Which tasks are rows and how many completions each has are the engine's
   * (`app.questRows`); the counter and the message are done rows over total rows.
   *
   * A rotating row with several effort variants is a tier picker: the row expands,
   * Escape closes it and returns focus, and choosing a tier completes the task at
   * that variant through `app.completeTask(taskId, tier)`.
   */

  const questRows = app.questRows;

  /** One character per tick, as the prototype's typing loop. */
  const TYPE_MS = 18;

  /** One quest row, flattened out of the per-stat groups in the fixed stat order. */
  interface Row {
    readonly index: number;
    readonly taskId: string;
    readonly name: string;
    readonly stat: Stat;
    readonly completionCount: number;
    readonly pointsMin: number;
    readonly pointsMax: number;
    readonly awarded: number | null;
    readonly options: readonly {
      readonly tier: Tier;
      readonly description: string;
      readonly points: number;
    }[];
  }

  let rows = $derived(
    $questRows
      .flatMap((group) =>
        group.rows.map((row) => {
          let awarded: number | null = null;

          if (row.options.length > 1 && row.completionCount > 0) {
            for (const completion of $app.completions) {
              if (
                completion.localDate === $app.userState.lastRolloverDate &&
                completion.taskId === row.task.id
              ) {
                awarded = completion.pointsAwarded;
              }
            }
          }

          return {
            index: 0,
            taskId: row.task.id,
            name: row.task.familyName,
            stat: group.stat,
            completionCount: row.completionCount,
            pointsMin: row.points.min,
            pointsMax: row.points.max,
            awarded,
            options: row.options,
          };
        })
      )
      .map((row, index) => ({ ...row, index }))
  );

  let doneRows = $derived(rows.filter((row) => row.completionCount > 0).length);
  let totalRows = $derived(rows.length);

  /** The expanded tier picker, by row index, or `null` when every picker is closed. */
  let openTier = $state<number | null>(null);

  let message = $derived(systemMessage(doneRows, totalRows));

  /* ------------------------------------------------- typing system message */

  let typed = $state('');

  $effect(() => {
    const text = message;

    if (motionIsReduced()) {
      typed = text;

      return;
    }

    typed = '';
    let shown = 0;

    const timer = setInterval(() => {
      shown += 1;
      typed = text.slice(0, shown);

      if (shown >= text.length) clearInterval(timer);
    }, TYPE_MS);

    return () => clearInterval(timer);
  });

  /* ----------------------------------------------------------- a completion */

  /**
   * The prototype's `fx(e, k, pts)`: an expanding ring and a floating `+N XP`,
   * both positioned from the click. A keyboard activation reports no coordinates,
   * so the prototype falls back to the row's own box, and so does this. Both
   * elements are removed from the DOM after 1100 ms.
   */
  function burst(event: MouseEvent, stat: Stat, points: number): void {
    const row = event.currentTarget;

    const box =
      row instanceof Element
        ? row.getBoundingClientRect()
        : { left: event.clientX, top: event.clientY };

    const x = event.clientX || box.left + 30;
    const y = event.clientY || box.top;
    const color = resolvedToken(statColorToken(stat));

    const ring = document.createElement('div');
    const floating = document.createElement('div');

    ring.className = 'ring';
    ring.style.cssText = `left:${x}px;top:${y}px;--c:${color}`;
    floating.className = 'float';
    floating.textContent = `+${points} XP`;
    floating.style.cssText = `left:${x + 14}px;top:${y - 12}px`;

    document.body.append(ring, floating);
    setTimeout(() => {
      ring.remove();
      floating.remove();
    }, FX_MS);
  }

  /**
   * Completing a row is `app.completeTask` and nothing else: the engine owns the
   * points, the cap, the level and the rank. A chosen tier is passed as the
   * variant; a single-variant row passes `null`, as the prototype does. A row
   * already completed today rejects further clicks, exactly like the engine's
   * `ROW_LIMIT_REACHED`; that limit is per row, once per day.
   */
  function complete(row: Row, done: boolean, event: MouseEvent, tier: Tier | null): void {
    if (done) return;

    const result = app.completeTask(row.taskId, tier);

    if (!result.ok) return;

    openTier = null;
    burst(event, row.stat, result.value.completion.pointsAwarded);
    showToast(`${row.name} completed`);
  }

  function activate(row: Row, done: boolean, event: MouseEvent): void {
    if (done) return;

    if (row.options.length > 1) {
      openTier = openTier === row.index ? null : row.index;

      return;
    }

    complete(row, done, event, null);
  }

  async function chooseTier(row: Row, done: boolean, tier: Tier, event: MouseEvent): Promise<void> {
    complete(row, done, event, tier);
    await tick();
  }

  async function onKeydown(event: KeyboardEvent): Promise<void> {
    if (event.key !== 'Escape' || openTier === null) return;

    const index = openTier;
    openTier = null;
    await tick();
    document.querySelector<HTMLElement>(`.qrow[data-i="${index}"]`)?.focus();
  }

  /** The tier -> corner-colour token letter the prototype uses (`'rsb'`). */
  function tierColorKey(tier: Tier): string {
    if (tier === 'easy') return 'r';
    if (tier === 'medium') return 's';

    return 'b';
  }
</script>

<svelte:window onkeydown={onKeydown} />

<section class="quest boot" style="--i:2" aria-label="Daily quest">
  <div class="sys panel" style="padding:12px 14px">
    <small>System message</small>
    <p><span>{typed}</span><span class="caret"></span></p>
  </div>
  <div class="row">
    <h2>Daily quest</h2>
    <span class="sub">{totalRows === 0 ? '' : `${doneRows}/${totalRows}`}</span>
  </div>
  <div style="display:flex;flex-direction:column;gap:8px">
    {#if rows.length === 0}
      <div class="empty">
        <h2>No tasks yet</h2>
        <p>Add your first task to start your daily quest.</p>
        <a class="btn" href="#/tasks">Add task</a>
      </div>
    {:else}
      {#each rows as row (row.taskId)}
        {@const rowDone = row.completionCount > 0}
        {#if row.options.length > 1}
          <div class="qgroup">
            <button
              class="qrow"
              class:done={rowDone}
              style={`--c: var(${statColorToken(row.stat)})`}
              data-i={row.index}
              role={rowDone ? 'checkbox' : undefined}
              aria-checked={rowDone ? 'true' : undefined}
              aria-expanded={rowDone ? undefined : openTier === row.index}
              aria-controls={rowDone ? undefined : `tiers-${row.index}`}
              onclick={(event) => activate(row, rowDone, event)}
            >
              <span class="box"
                ><svg viewBox="0 0 14 14"><path d="M2 7.5l3.2 3L12 3.500" /></svg></span
              >
              <span class="nm">{row.name}<small>{statLabel(row.stat)}</small></span>
              <span class="pts"
                >{rowDone
                  ? `+${row.awarded ?? row.pointsMax}`
                  : questPointsLabel(row.pointsMin, row.pointsMax)}
                <span class="skip">· −{row.pointsMin} if skipped</span></span
              >
              {#if !rowDone}
                <span class="chev" aria-hidden="true"></span>
              {/if}
            </button>
            {#if !rowDone && openTier === row.index}
              <div
                class="tiers"
                id={`tiers-${row.index}`}
                role="group"
                aria-label={`Choose effort for ${row.name}`}
                style={`--c: var(${statColorToken(row.stat)})`}
              >
                {#each row.options as option (option.tier)}
                  <button
                    class="tier"
                    data-i={row.index}
                    data-t={option.tier}
                    style={`--tc: var(--tier-${tierColorKey(option.tier)})`}
                    onclick={(event) => chooseTier(row, rowDone, option.tier, event)}
                  >
                    <span>{tierLabel(option.tier)}</span><small>{option.description}</small><b
                      >+{option.points}</b
                    >
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          <button
            class="qrow"
            class:done={rowDone}
            style={`--c: var(${statColorToken(row.stat)})`}
            data-i={row.index}
            role="checkbox"
            aria-checked={rowDone}
            onclick={(event) => complete(row, rowDone, event, null)}
          >
            <span class="box"
              ><svg viewBox="0 0 14 14"><path d="M2 7.5l3.2 3L12 3.500" /></svg></span
            >
            <span class="nm">{row.name}<small>{statLabel(row.stat)}</small></span>
            <span class="pts"
              >+{row.pointsMin} <span class="skip">· −{row.pointsMin} if skipped</span></span
            >
          </button>
        {/if}
      {/each}
    {/if}
  </div>
</section>
