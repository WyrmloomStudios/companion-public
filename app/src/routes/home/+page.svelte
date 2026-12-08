<script lang="ts">
  import "$lib/styles/chat-home.css";
  import CompanionCardComponent from "$lib/components/CompanionCard.svelte";
  import GroupsSection from "$lib/components/group/GroupsSection.svelte";
  import type { CompanionCard } from "$lib/types/companion";
  import type { GroupSummary } from "$lib/types/group";

  let { data } = $props<{
    data: {
      user: { id: string; email: string };
      companions: CompanionCard[];
      talkingTo: string[];
      groups: GroupSummary[];
      sessionToken: string;
    };
  }>();

  const username = $derived(data.user.email.split("@")[0]);
  const featured = $derived(data.companions.filter((c: CompanionCard) => c.featured));

  const groupCandidates = $derived(
    data.companions
      .filter((c: CompanionCard) => data.talkingTo.includes(c.id))
      .map((c: CompanionCard) => ({ id: c.id, name: c.name, imageUrl: c.imageUrl })),
  );

  const showGroups = $derived(data.groups.length > 0 || groupCandidates.length >= 2);
</script>

<svelte:head>
  <title>Home — Elsewhere</title>
</svelte:head>

<div class="chat-home">
  <header class="chat-home-header">
    <a href="/home" class="chat-home-brand" aria-label="Elsewhere home">
      <span class="chat-brand-mark" aria-hidden="true">✳</span>
      <span>Elsewhere</span>
    </a>
    <div class="chat-home-header-actions">
      <a href="/settings" class="chat-home-logout">Settings</a>
      <a href="/logout" class="chat-home-logout">Log out</a>
    </div>
  </header>

  <main class="chat-home-main">
    <h1 class="chat-home-heading">Hey, {username}.</h1>
    <p class="chat-home-sub">Who do you want to talk to today?</p>

    {#if showGroups}
      <GroupsSection groups={data.groups} candidates={groupCandidates} sessionToken={data.sessionToken} />
    {/if}

    {#if data.companions.length === 0}
      <p class="chat-home-empty">No companions available right now.</p>
    {:else if featured.length > 0}
      <section class="chat-home-section">
        <h2 class="chat-home-section-title">Featured</h2>
        <ul class="chat-home-grid">
          {#each featured as companion, i (companion.id)}
            <li><CompanionCardComponent {companion} index={i} /></li>
          {/each}
        </ul>
      </section>
      <section class="chat-home-section">
        <h2 class="chat-home-section-title">All companions</h2>
        <ul class="chat-home-grid">
          {#each data.companions as companion, i (companion.id)}
            <li><CompanionCardComponent {companion} index={i} /></li>
          {/each}
        </ul>
      </section>
    {:else}
      <ul class="chat-home-grid">
        {#each data.companions as companion, i (companion.id)}
          <li><CompanionCardComponent {companion} index={i} /></li>
        {/each}
      </ul>
    {/if}
  </main>
</div>
