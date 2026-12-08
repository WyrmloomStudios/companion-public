<script lang="ts">
  import "$lib/styles/chat-home.css";
  import CompanionCardComponent from "$lib/components/CompanionCard.svelte";
  import type { CompanionCard } from "$lib/types/companion";

  let { data } = $props<{ data: { companions: CompanionCard[] } }>();
</script>

<svelte:head>
  <title>Choose a companion — Elsewhere</title>
</svelte:head>

<div class="chat-home">
  <header class="chat-home-header">
    <a href="/" class="chat-home-brand" aria-label="Elsewhere home">
      <span class="chat-brand-mark" aria-hidden="true">✳</span>
      <span>Elsewhere</span>
    </a>
    <div class="chat-home-header-actions">
      <a href="/settings" class="chat-home-logout">Settings</a>
      <a href="/logout" class="chat-home-logout">Log out</a>
    </div>
  </header>

  <main class="chat-home-main">
    <h1 class="chat-home-heading">Who do you want to talk to?</h1>

    {#if data.companions.length === 0}
      <p class="chat-home-empty">No companions available right now.</p>
    {:else}
      <ul class="chat-home-grid">
        {#each data.companions as companion (companion.id)}
          <li><CompanionCardComponent {companion} /></li>
        {/each}
      </ul>
    {/if}
  </main>
</div>
