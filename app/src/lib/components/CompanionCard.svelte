<script lang="ts">
  import { companionAccentVars } from "$lib/theme/companionTheme";
  import type { CompanionCard } from "$lib/types/companion";

  let { companion, index = 0 }: { companion: CompanionCard; index?: number } = $props();

  const accentVars = $derived(companionAccentVars(companion));

  function genderIcon(gender: string) {
    const g = gender?.toLowerCase();
    if (g === "female") return "♀";
    if (g === "male") return "♂";
    return "⚧";
  }
</script>

<a
  href={`/chat/${companion.id}`}
  class="companion-card"
  style="{accentVars}animation-delay:{index * 60}ms"
>
  <div class="card-portrait">
    <img src={companion.imageUrl} alt="" loading="lazy" />
    <div class="card-scrim"></div>
    <div class="card-identity">
      <h2 class="card-name">{companion.name}</h2>
      <span class="card-meta">{genderIcon(companion.gender)} {companion.age}</span>
    </div>
  </div>

  <div class="card-body">
    <p class="card-hook">{companion.messageExampleCTA}</p>

    {#if companion.displayTags?.length}
      <ul class="card-tags">
        {#each companion.displayTags.slice(0, 3) as tag}
          <li>{tag}</li>
        {/each}
      </ul>
    {/if}
  </div>
</a>

<style>
  .companion-card {
    display: flex;
    flex-direction: column;

    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    transition: transform var(--duration-base) var(--ease-out),
      border-color var(--duration-base) var(--ease-out),
      box-shadow var(--duration-base) var(--ease-out);
    animation: card-in var(--duration-slow) var(--ease-out) both;
  }

  .companion-card:hover {
    transform: translateY(-4px);
    border-color: var(--companion-accent);
    box-shadow: var(--shadow-md);
  }

  .card-portrait {
    position: relative;
    aspect-ratio: 4 / 5;
    background: var(--surface-sunken);
    overflow: hidden;
  }

  .card-portrait img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center top;
    transition: transform var(--duration-slow) var(--ease-out);
  }

  .companion-card:hover .card-portrait img {
    transform: scale(1.04);
  }

  .card-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(
      0deg,
      var(--surface-raised) 0%,
      rgba(0, 0, 0, 0.45) 35%,
      transparent 65%
    );
  }

  .card-identity {
    position: absolute;
    right: var(--space-4);
    bottom: var(--space-3);
    left: var(--space-4);
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
  }

  .card-name {
    margin: 0;
    font-family: var(--font-display);
    font-size: var(--text-lg);
    font-weight: 600;
    color: var(--ink);
  }

  .card-meta {
    font-size: var(--text-sm);
    color: var(--companion-accent-soft);
  }

  .card-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    flex: 1;
    padding: 0 var(--space-4) var(--space-4);
  }

  .card-hook {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    margin: 0;
    color: var(--ink-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
  }

  .card-tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: auto 0 0;
    padding: 0;
    list-style: none;
  }

  .card-tags li {
    padding: 3px var(--space-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    color: var(--ink-subtle);
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-wide);
    text-transform: uppercase;
    white-space: nowrap;
  }

  @keyframes card-in {
    from {
      opacity: 0;
      transform: translateY(16px);
    }
  }
</style>
