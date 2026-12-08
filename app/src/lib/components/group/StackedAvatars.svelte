<script lang="ts">
  let {
    members,
    size = 40,
    max = 3,
  }: {
    members: readonly { companionId: string; name: string; imageUrl: string }[];
    size?: number;
    max?: number;
  } = $props();

  const shown = $derived(members.slice(0, max));
  const extra = $derived(Math.max(0, members.length - max));
</script>

<span class="stack" style="--avatar-size:{size}px" aria-hidden="true">
  {#each shown as member (member.companionId)}
    <img class="stack-face" src={member.imageUrl} alt="" loading="lazy" />
  {/each}
  {#if extra > 0}
    <span class="stack-face stack-more">+{extra}</span>
  {/if}
  {#if shown.length === 0}
    <span class="stack-face stack-more"></span>
  {/if}
</span>

<style>
  .stack {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
  }

  .stack-face {
    width: var(--avatar-size);
    height: var(--avatar-size);
    border-radius: var(--radius-pill);
    object-fit: cover;
    background: var(--surface-sunken);

    box-shadow: 0 0 0 2px var(--surface-raised);
  }

  .stack-face + .stack-face {
    margin-left: calc(var(--avatar-size) * -0.38);
  }

  .stack-more {
    display: inline-grid;
    place-items: center;
    color: var(--ink-muted);
    font-size: var(--text-xs);
    font-weight: 600;
  }
</style>
