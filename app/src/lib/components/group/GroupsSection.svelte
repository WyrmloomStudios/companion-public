<script lang="ts">
  import StackedAvatars from "./StackedAvatars.svelte";
  import NewGroupDialog from "./NewGroupDialog.svelte";
  import { groupTitle, lastLinePreview, shortWhen } from "$lib/group/format";
  import type { GroupSummary } from "$lib/types/group";

  let {
    groups,
    candidates,
    sessionToken,
  }: {
    groups: GroupSummary[];

    candidates: { id: string; name: string; imageUrl: string }[];
    sessionToken: string;
  } = $props();

  let creating = $state(false);
</script>

<section class="chat-home-section groups" aria-labelledby="groups-heading">
  <div class="groups-head">
    <h2 id="groups-heading" class="chat-home-section-title groups-title">Groups</h2>
    <button type="button" class="groups-new" onclick={() => (creating = true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      New group
    </button>
  </div>

  {#if groups.length === 0}
    <p class="groups-empty">
      Bring two or three of the people you talk to into one conversation.
    </p>
  {:else}
    <ul class="groups-list">
      {#each groups as group (group.id)}
        <li>
          <a class="groups-row" href="/group/{encodeURIComponent(group.id)}">
            <StackedAvatars members={group.members} size={40} />
            <span class="groups-text">
              <span class="groups-top">
                <span class="groups-name">{groupTitle(group)}</span>
                {#if group.lastMessage}
                  <time class="groups-when" datetime={group.lastMessage.at}>
                    {shortWhen(group.lastMessage.at)}
                  </time>
                {/if}
              </span>
              <span class="groups-last">{lastLinePreview(group.lastMessage)}</span>
            </span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if creating}
  <NewGroupDialog {candidates} {sessionToken} onclose={() => (creating = false)} />
{/if}

<style>
  .groups-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
  }

  .groups-title {
    margin: 0;
  }

  .groups-new {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px var(--space-4) 6px var(--space-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    color: var(--ink);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    transition:
      border-color var(--duration-fast) var(--ease-out),
      background var(--duration-fast) var(--ease-out);
  }

  .groups-new:hover {
    border-color: var(--line-strong);
    background: var(--surface-sunken);
  }

  .groups-new svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }

  .groups-empty {
    margin: 0;
    color: var(--ink-subtle);
    font-size: var(--text-base);
  }

  .groups-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
    box-shadow: var(--shadow-sm);
    list-style: none;
    overflow: hidden;
  }

  .groups-list > li + li {
    border-top: 1px solid var(--line);
  }

  .groups-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    color: inherit;
    text-decoration: none;
    transition: background var(--duration-fast) var(--ease-out);
  }

  .groups-row:hover {
    background: var(--surface-sunken);
  }

  .groups-text {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-width: 0;
  }

  .groups-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .groups-name {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .groups-when {
    flex: 0 0 auto;
    color: var(--ink-subtle);
    font-size: var(--text-xs);
  }

  .groups-last {
    overflow: hidden;
    color: var(--ink-muted);
    font-size: var(--text-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
