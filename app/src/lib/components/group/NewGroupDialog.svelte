<script lang="ts">
  import { onMount, tick } from "svelte";
  import { goto } from "$app/navigation";
  import {
    ApiError,
    createGroup,
    publicApiBase,
    readableError,
    updateAccountSettings,
  } from "$lib/group/api";
  import { joinNames } from "$lib/group/format";
  import {
    GROUP_MAX_COMPANIONS,
    GROUP_MIN_COMPANIONS,
    NAME_REQUIRED,
  } from "$lib/types/group";

  type Candidate = { id: string; name: string; imageUrl: string };

  let {
    candidates,
    sessionToken,
    onclose,
  }: {

    candidates: Candidate[];
    sessionToken: string;
    onclose: () => void;
  } = $props();

  const apiBase = publicApiBase();

  let dialogEl = $state<HTMLDialogElement | undefined>(undefined);
  let nameInputEl = $state<HTMLInputElement | undefined>(undefined);

  let step = $state<"pick" | "name">("pick");
  let selected = $state<string[]>([]);
  let title = $state("");
  let displayName = $state("");
  let busy = $state(false);
  let errorText = $state<string | null>(null);

  const selectedNames = $derived(
    candidates.filter((c) => selected.includes(c.id)).map((c) => c.name),
  );
  const canStart = $derived(
    !busy &&
      selected.length >= GROUP_MIN_COMPANIONS &&
      selected.length <= GROUP_MAX_COMPANIONS,
  );

  onMount(() => {
    const el = dialogEl;
    if (!el) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.showModal();

    const onClick = (event: MouseEvent) => {
      if (event.target === el && !busy) el.close();
    };

    const onCancel = (event: Event) => {
      if (busy) event.preventDefault();
    };
    const onClose = () => {
      opener?.focus();
      onclose();
    };
    el.addEventListener("click", onClick);
    el.addEventListener("cancel", onCancel);
    el.addEventListener("close", onClose);
    return () => {
      el.removeEventListener("click", onClick);
      el.removeEventListener("cancel", onCancel);
      el.removeEventListener("close", onClose);
    };
  });

  function cancel() {
    if (busy) return;
    dialogEl?.close();
  }

  async function start() {
    if (busy || selected.length < GROUP_MIN_COMPANIONS || selected.length > GROUP_MAX_COMPANIONS) {
      return;
    }
    busy = true;
    errorText = null;
    try {
      const trimmed = title.trim();
      const { id } = await createGroup(apiBase, sessionToken, {
        companionIds: [...selected],
        ...(trimmed ? { title: trimmed } : {}),
      });
      await goto(`/group/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err instanceof ApiError && err.serverMessage === NAME_REQUIRED) {
        if (step === "name") {
          errorText = "Your name didn't save. Try again.";
        } else {
          step = "name";
          await tick();
          nameInputEl?.focus();
        }
      } else {
        step = "pick";
        errorText = readableError(err, "Couldn't start the group. Try again in a moment.");
      }
    } finally {
      busy = false;
    }
  }

  async function saveNameAndStart() {
    const name = displayName.trim();
    if (!name || busy) return;
    busy = true;
    errorText = null;
    try {
      await updateAccountSettings(apiBase, sessionToken, { displayName: name });
    } catch (err) {
      errorText = readableError(err, "Couldn't save your name. Try again in a moment.");
      busy = false;
      return;
    }
    busy = false;
    await start();
  }

  function backToPick() {
    step = "pick";
    errorText = null;
  }
</script>

<dialog bind:this={dialogEl} class="ng" aria-labelledby="new-group-title">
  {#if step === "pick"}
    <form
      class="ng-card"
      onsubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <h2 id="new-group-title" class="ng-title">New group</h2>

      {#if candidates.length < GROUP_MIN_COMPANIONS}
        <p class="ng-sub">
          A group is made of people you already talk to. Start a conversation with at
          least two of them, then bring them together here.
        </p>
      {:else}
        <p class="ng-sub">Pick two or three of the people you talk to.</p>

        <fieldset class="ng-people">
          <legend class="ng-legend">Who's in it</legend>
          {#each candidates as candidate (candidate.id)}
            {@const checked = selected.includes(candidate.id)}
            <label class="ng-person" class:is-checked={checked}>
              <input
                type="checkbox"
                class="ng-check"
                value={candidate.id}
                bind:group={selected}
                disabled={busy || (!checked && selected.length >= GROUP_MAX_COMPANIONS)}
              />
              <img class="ng-face" src={candidate.imageUrl} alt="" loading="lazy" />
              <span class="ng-person-name">{candidate.name}</span>
            </label>
          {/each}
        </fieldset>
        <p class="ng-hint" aria-live="polite">
          {#if selected.length >= GROUP_MAX_COMPANIONS}
            That's the most a group can hold.
          {:else}
            {selected.length} of {GROUP_MAX_COMPANIONS} picked
          {/if}
        </p>

        <div class="ng-field">
          <label for="new-group-name">Group name <span class="ng-optional">(optional)</span></label>
          <input
            id="new-group-name"
            type="text"
            maxlength="60"
            autocomplete="off"
            placeholder={joinNames(selectedNames) || "Leave empty to use their names"}
            bind:value={title}
            disabled={busy}
          />
        </div>
      {/if}

      {#if errorText}
        <p class="ng-error" role="alert">{errorText}</p>
      {/if}

      <div class="ng-actions">
        <button type="button" class="ng-btn ng-btn-quiet" onclick={cancel} disabled={busy}>Cancel</button>
        {#if candidates.length >= GROUP_MIN_COMPANIONS}
          <button type="submit" class="ng-btn ng-btn-primary" disabled={!canStart}>
            {busy ? "Starting…" : "Start group"}
          </button>
        {/if}
      </div>
    </form>
  {:else}
    <form
      class="ng-card"
      onsubmit={(event) => {
        event.preventDefault();
        void saveNameAndStart();
      }}
    >
      <h2 id="new-group-title" class="ng-title">What should they call you?</h2>
      <p class="ng-sub">
        {joinNames(selectedNames)} will use this name when they talk to you and about you
        in the group. You can change it later in Settings.
      </p>

      <div class="ng-field">
        <label for="new-group-display-name">Your name</label>
        <input
          id="new-group-display-name"
          type="text"
          maxlength="40"
          autocomplete="given-name"
          bind:this={nameInputEl}
          bind:value={displayName}
          disabled={busy}
          required
        />
      </div>

      {#if errorText}
        <p class="ng-error" role="alert">{errorText}</p>
      {/if}

      <div class="ng-actions">
        <button type="button" class="ng-btn ng-btn-quiet" onclick={backToPick} disabled={busy}>Back</button>
        <button type="submit" class="ng-btn ng-btn-primary" disabled={busy || !displayName.trim()}>
          {busy ? "Starting…" : "Save and start"}
        </button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  .ng {
    width: min(440px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
    color: var(--ink);
    box-shadow: var(--shadow-lg);
  }

  .ng::backdrop {
    background: rgba(0, 0, 0, 0.55);
  }

  .ng-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
  }

  .ng-title {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 700;
    letter-spacing: -0.5px;
  }

  .ng-sub {
    margin: 0;
    color: var(--ink-subtle);
    font-size: var(--text-base);
  }

  .ng-people {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .ng-legend {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .ng-person {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--line);
    cursor: pointer;
    transition: background var(--duration-fast) var(--ease-out);
  }

  .ng-person:last-of-type {
    border-bottom: none;
  }

  .ng-person:hover,
  .ng-person.is-checked {
    background: var(--surface-sunken);
  }

  .ng-person:has(.ng-check:disabled) {
    cursor: not-allowed;
    opacity: 0.55;
  }

  .ng-check {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--action);
  }

  .ng-face {
    width: 36px;
    height: 36px;
    border-radius: var(--radius-pill);
    object-fit: cover;
    background: var(--surface-sunken);
  }

  .ng-person-name {
    font-weight: 600;
  }

  .ng-hint {
    margin: calc(var(--space-1) * -1) 0 0;
    color: var(--ink-subtle);
    font-size: var(--text-xs);
  }

  .ng-field {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .ng-field label {
    color: var(--ink-muted);
    font-size: var(--text-xs);
    font-weight: 600;
    letter-spacing: var(--tracking-wide);
    text-transform: uppercase;
  }

  .ng-optional {
    font-weight: 400;
    letter-spacing: 0;
    text-transform: none;
  }

  .ng-field input {
    padding: 10px 14px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md);
    background: var(--surface-raised);
    color: var(--ink);
    font-size: var(--text-base);
    outline: none;
    transition:
      border-color var(--duration-fast) var(--ease-out),
      box-shadow var(--duration-fast) var(--ease-out);
  }

  .ng-field input::placeholder {
    color: var(--ink-subtle);
  }

  .ng-field input:focus {
    border-color: var(--action);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus-ring) 25%, transparent);
  }

  .ng-error {
    margin: 0;
    color: var(--critical);
    font-size: var(--text-sm);
  }

  .ng-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }

  .ng-btn {
    padding: 9px 18px;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    transition:
      background var(--duration-fast) var(--ease-out),
      border-color var(--duration-fast) var(--ease-out);
  }

  .ng-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .ng-btn-primary {
    border-color: var(--action);
    background: var(--action);
    color: var(--action-ink);
  }

  .ng-btn-primary:not(:disabled):hover {
    border-color: var(--action-hover);
    background: var(--action-hover);
  }

  .ng-btn-quiet {
    border-color: var(--line-strong);
    background: var(--surface-raised);
    color: var(--ink);
  }

  .ng-btn-quiet:not(:disabled):hover {
    background: var(--surface-sunken);
  }
</style>
