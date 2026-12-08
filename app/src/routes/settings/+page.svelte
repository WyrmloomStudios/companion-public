<script lang="ts">
  import "$lib/styles/settings.css";
  import { onMount } from "svelte";
  import { env } from "$env/dynamic/public";
  import {
    disablePush,
    enablePush,
    pushStatus,
    setPreviews,
    type PushStatus,
  } from "$lib/push/client";
  import { getAccountSettings, readableError, updateAccountSettings } from "$lib/group/api";
  import type { AccountSettings, GroupPrivacy } from "$lib/types/group";
  import type { ConversationEntry } from "./+page.server";

  let { data } = $props<{
    data: {
      user: { id: string; email: string } | null;
      conversations: ConversationEntry[];
      sessionToken: string;
    };
  }>();

  let activeSection = $state("account");

  const apiBase = (env.PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");

  let push = $state<PushStatus | null>(null);
  let pushBusy = $state(false);
  let pushError = $state<string | null>(null);

  let previews = $state(true);

  async function refreshPush() {
    try {
      push = await pushStatus(apiBase, data.sessionToken);
      previews = push.showPreviews;
    } catch {
      pushError = "Couldn't check notification settings.";
    }
  }

  onMount(() => {
    void refreshPush();
  });

  async function runPush(action: () => Promise<void>) {
    pushBusy = true;
    pushError = null;
    try {
      await action();
    } catch (err) {
      pushError = err instanceof Error ? err.message : "Something went wrong.";
    } finally {
      await refreshPush();
      pushBusy = false;
    }
  }

  function togglePush(on: boolean) {
    void runPush(() =>
      on
        ? enablePush(apiBase, data.sessionToken, previews)
        : disablePush(apiBase, data.sessionToken),
    );
  }

  function togglePreviews(on: boolean) {
    previews = on;

    if (push?.subscribed) {
      void runPush(() => setPreviews(apiBase, data.sessionToken, on));
    }
  }

  const sections = [
    { id: "account", label: "Account" },
    { id: "password", label: "Password" },
    { id: "conversations", label: "Conversations" },
    { id: "groups", label: "Group chats" },
    { id: "notifications", label: "Notifications" },
    { id: "connections", label: "Connections" },
    { id: "danger", label: "Danger zone" },
  ];

  const privacyOptions: { value: GroupPrivacy; label: string; hint: string }[] = [
    {
      value: "realistic",
      label: "Can come up in group chats",
      hint: "The way it would among friends: something you told one of them might come up when you're all talking.",
    },
    {
      value: "private",
      label: "Stay private unless you bring them up",
      hint: "In a group, nobody mentions what you told them one-to-one until you bring it up there yourself.",
    },
  ];

  let account = $state<AccountSettings | null>(null);
  let accountError = $state<string | null>(null);
  let accountLoading = false;
  let nameDraft = $state("");
  let nameSaving = $state(false);
  let nameStatus = $state<"idle" | "saved" | "error">("idle");
  let nameError = $state<string | null>(null);
  let privacySaving = $state(false);
  let privacyError = $state<string | null>(null);

  async function loadAccountSettings() {
    if (account || accountLoading) return;
    accountLoading = true;
    accountError = null;
    try {
      account = await getAccountSettings(apiBase, data.sessionToken);
      nameDraft = account.displayName ?? "";
    } catch {
      accountError = "Couldn't load these settings.";
    } finally {
      accountLoading = false;
    }
  }

  async function saveDisplayName() {
    const name = nameDraft.trim();
    if (!name || !account || nameSaving) return;
    nameSaving = true;
    nameStatus = "idle";
    nameError = null;
    try {
      account = await updateAccountSettings(apiBase, data.sessionToken, { displayName: name });
      nameDraft = account.displayName ?? name;
      nameStatus = "saved";
    } catch (err) {
      nameStatus = "error";
      nameError = readableError(err, "Couldn't save. Try again.");
    } finally {
      nameSaving = false;
    }
  }

  async function setGroupPrivacy(value: GroupPrivacy) {
    if (!account || account.groupPrivacy === value) return;
    const before = account.groupPrivacy;
    account = { ...account, groupPrivacy: value };
    privacySaving = true;
    privacyError = null;
    try {
      account = await updateAccountSettings(apiBase, data.sessionToken, { groupPrivacy: value });
    } catch {
      if (account) account = { ...account, groupPrivacy: before };
      privacyError = "Couldn't save. Try again.";
    } finally {
      privacySaving = false;
    }
  }

  $effect(() => {
    if (activeSection === "groups") void loadAccountSettings();
  });

  type ChannelLink = { platform: string; platformId: string; companionId: string | null; since: string | null };
  type CompanionBot = { companionId: string; name: string; id: string; username: string; inviteUrl: string };
  type TelegramBot = { companionId: string; name: string; username: string; url: string; startUrl?: string };
  type Channels = { available: string[]; links: ChannelLink[]; discord: CompanionBot[]; telegram: TelegramBot[] };

  let channels = $state<Channels | null>(null);
  let channelsBusy = $state(false);
  let channelsError = $state<string | null>(null);
  let telegramInvite = $state<{ code: string; url: string; bots: TelegramBot[] } | null>(null);
  let discordInvite = $state<{ code: string; bots: CompanionBot[] } | null>(null);
  const telegramLink = $derived(channels?.links.find((l) => l.platform === "telegram") ?? null);
  const discordLink = $derived(channels?.links.find((l) => l.platform === "discord") ?? null);

  function discordBotNames(): string {
    const names = (channels?.discord ?? []).map((b) => b.name);
    return names.length ? names.join(", ") : "your companions";
  }

  async function connectDiscord() {
    channelsBusy = true;
    channelsError = null;
    try {
      const res = await fetch(`${apiBase}/channels/discord/link`, {
        method: "POST",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      discordInvite = (await res.json()) as { code: string; bots: CompanionBot[] };
    } catch {
      channelsError = "Couldn't start the connection. Try again in a moment.";
    } finally {
      channelsBusy = false;
    }
  }

  async function disconnectDiscord() {
    if (!discordLink) return;
    channelsBusy = true;
    channelsError = null;
    try {
      const res = await fetch(`${apiBase}/channels/discord/${encodeURIComponent(discordLink.platformId)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      await refreshChannels();
    } catch {
      channelsError = "Couldn't disconnect. Try again in a moment.";
    } finally {
      channelsBusy = false;
    }
  }

  async function refreshChannels() {
    channelsError = null;
    try {
      const res = await fetch(`${apiBase}/channels`, {
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      channels = (await res.json()) as Channels;
      if (channels.links.some((l) => l.platform === "telegram")) telegramInvite = null;
      if (channels.links.some((l) => l.platform === "discord")) discordInvite = null;
    } catch {
      channelsError = "Couldn't load your connections.";
    }
  }

  async function connectTelegram() {
    channelsBusy = true;
    channelsError = null;
    try {
      const res = await fetch(`${apiBase}/channels/telegram/link`, {
        method: "POST",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      telegramInvite = (await res.json()) as { code: string; url: string; bots: TelegramBot[] };
    } catch {
      channelsError = "Couldn't start the connection. Try again in a moment.";
    } finally {
      channelsBusy = false;
    }
  }

  async function disconnectTelegram() {
    if (!telegramLink) return;
    channelsBusy = true;
    channelsError = null;
    try {
      const res = await fetch(`${apiBase}/channels/telegram/${encodeURIComponent(telegramLink.platformId)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      await refreshChannels();
    } catch {
      channelsError = "Couldn't disconnect. Try again in a moment.";
    } finally {
      channelsBusy = false;
    }
  }

  $effect(() => {
    if (activeSection === "connections" && channels === null) void refreshChannels();
  });

  type ResetState = "idle" | "loading" | "done" | "error";
  let resetStates = $state<Record<string, ResetState>>({});

  async function clearMessages(companionId: string) {
    resetStates[companionId] = "loading";
    try {
      const res = await fetch(`${apiBase}/conversations/${companionId}/messages`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      resetStates[companionId] = res.ok ? "done" : "error";
    } catch {
      resetStates[companionId] = "error";
    }
  }

  type WipePhase = "idle" | "confirming" | "loading" | "done" | "error";
  let wipeStates = $state<Record<string, { phase: WipePhase; typed: string }>>({});

  function wipeOf(companionId: string) {
    return wipeStates[companionId] ?? { phase: "idle", typed: "" };
  }

  function startWipe(companionId: string) {
    wipeStates[companionId] = { phase: "confirming", typed: "" };
  }

  function cancelWipe(companionId: string) {
    wipeStates[companionId] = { phase: "idle", typed: "" };
  }

  function wipeConfirmed(companionId: string, name: string) {
    return wipeOf(companionId).typed.trim().toLowerCase() === name.trim().toLowerCase();
  }

  async function resetCompanion(companionId: string, name: string) {
    if (!wipeConfirmed(companionId, name)) return;
    wipeStates[companionId] = { phase: "loading", typed: "" };
    try {
      const res = await fetch(`${apiBase}/conversations/${companionId}/reset`, {
        method: "POST",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      wipeStates[companionId] = { phase: res.ok ? "done" : "error", typed: "" };
    } catch {
      wipeStates[companionId] = { phase: "error", typed: "" };
    }
  }

  let worldWipes = $state<Record<string, { phase: WipePhase; typed: string }>>({});

  function worldWipeOf(worldId: string) {
    return worldWipes[worldId] ?? { phase: "idle", typed: "" };
  }

  function worldConfirmed(worldId: string, name: string) {
    return worldWipeOf(worldId).typed.trim().toLowerCase() === name.trim().toLowerCase();
  }

  async function resetWorld(worldId: string, name: string) {
    if (!worldConfirmed(worldId, name)) return;
    worldWipes[worldId] = { phase: "loading", typed: "" };
    try {
      const res = await fetch(`${apiBase}/worlds/${worldId}/reset`, {
        method: "POST",
        headers: { authorization: `Bearer ${data.sessionToken}` },
      });
      worldWipes[worldId] = { phase: res.ok ? "done" : "error", typed: "" };
    } catch {
      worldWipes[worldId] = { phase: "error", typed: "" };
    }
  }

  type DeletePhase = "idle" | "confirming" | "loading" | "error";
  let deleteState = $state<{ phase: DeletePhase; password: string; message: string }>({
    phase: "idle",
    password: "",
    message: "",
  });

  async function deleteAccount() {
    if (!deleteState.password) return;
    deleteState = { ...deleteState, phase: "loading", message: "" };
    try {
      const res = await fetch(`${apiBase}/account`, {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${data.sessionToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ password: deleteState.password }),
      });
      if (res.ok) {
        window.location.href = "/logout";
        return;
      }
      deleteState = {
        phase: "error",
        password: "",
        message:
          res.status === 401
            ? "That password is not right. Nothing was deleted."
            : "Something went wrong. Nothing was deleted, so you can try again.",
      };
    } catch {
      deleteState = {
        phase: "error",
        password: "",
        message: "Something went wrong. Nothing was deleted, so you can try again.",
      };
    }
  }
</script>

<svelte:head>
  <title>Settings — Elsewhere</title>
</svelte:head>

<div class="settings-page">
  <header class="settings-header">
    <a href="/home" class="settings-back" aria-label="Back">←</a>
    <div class="settings-header-title">Settings</div>
  </header>

  <div class="settings-body">
    <nav class="settings-nav">
      {#each sections as section}
        <button
          class="settings-nav-item {activeSection === section.id ? 'settings-nav-item-active' : ''}"
          onclick={() => (activeSection = section.id)}
        >
          {section.label}
        </button>
      {/each}
    </nav>

    <div class="settings-content">

      {#if activeSection === "account"}
        <div class="settings-section">
          <h2 class="settings-section-title">Account</h2>
          <p class="settings-section-sub">Update your email address.</p>

          <div class="settings-field">
            <label for="current-email">Current email</label>
            <input id="current-email" type="email" value={data.user?.email ?? ""} disabled />
          </div>

          <div class="settings-field">
            <label for="new-email">New email</label>
            <input id="new-email" type="email" placeholder="you@example.com" />
          </div>

          <div class="settings-field">
            <label for="confirm-email-password">Confirm with password</label>
            <input id="confirm-email-password" type="password" placeholder="••••••••" />
          </div>

          <button class="settings-btn settings-btn-primary" disabled>Save email</button>
          <p class="settings-coming-soon">Coming soon</p>
        </div>

      {:else if activeSection === "password"}
        <div class="settings-section">
          <h2 class="settings-section-title">Password</h2>
          <p class="settings-section-sub">Choose a strong password you don't use elsewhere.</p>

          <div class="settings-field">
            <label for="current-password">Current password</label>
            <input id="current-password" type="password" placeholder="••••••••" />
          </div>

          <div class="settings-field">
            <label for="new-password">New password</label>
            <input id="new-password" type="password" placeholder="At least 8 characters" />
          </div>

          <div class="settings-field">
            <label for="confirm-new-password">Confirm new password</label>
            <input id="confirm-new-password" type="password" placeholder="Repeat new password" />
          </div>

          <button class="settings-btn settings-btn-primary" disabled>Update password</button>
          <p class="settings-coming-soon">Coming soon</p>
        </div>

      {:else if activeSection === "conversations"}
        <div class="settings-section">
          <h2 class="settings-section-title">Conversations</h2>
          <p class="settings-section-sub">
            Clear the message history for a companion. This resets your conversation
            but keeps the companion — like starting fresh.
          </p>

          {#if data.conversations.length === 0}
            <p class="settings-empty">No conversations yet. Start chatting to see them here.</p>
          {:else}
            <div class="settings-conv-list">
              {#each data.conversations as conv (conv.companionId)}
                {@const state = resetStates[conv.companionId] ?? "idle"}
                <div class="settings-conv-row">
                  <div class="settings-conv-avatar">
                    {#if conv.companionImageUrl}
                      <img src={conv.companionImageUrl} alt={conv.companionName} />
                    {/if}
                  </div>
                  <div class="settings-conv-info">
                    <div class="settings-conv-name">{conv.companionName}</div>
                    {#if state === "done"}
                      <div class="settings-conv-status settings-conv-status-ok">Messages cleared</div>
                    {:else if state === "error"}
                      <div class="settings-conv-status settings-conv-status-err">Something went wrong</div>
                    {/if}
                  </div>
                  <button
                    class="settings-btn settings-btn-danger-soft"
                    disabled={state === "loading" || state === "done"}
                    onclick={() => clearMessages(conv.companionId)}
                  >
                    {state === "loading" ? "Clearing…" : state === "done" ? "Cleared" : "Clear messages"}
                  </button>
                </div>
              {/each}
            </div>
          {/if}
        </div>

      {:else if activeSection === "groups"}
        <div class="settings-section">
          <h2 class="settings-section-title">Group chats</h2>
          <p class="settings-section-sub">
            How you come across when two or three of your companions are in one
            conversation with you.
          </p>

          {#if !account}
            <p class="settings-empty">{accountError ?? "Loading…"}</p>
          {:else}
            <div class="settings-field">
              <label for="group-display-name">What should companions call you?</label>
              <div class="settings-inline">
                <input
                  id="group-display-name"
                  type="text"
                  maxlength="40"
                  autocomplete="given-name"
                  placeholder="Your name"
                  bind:value={nameDraft}
                  disabled={nameSaving}
                  oninput={() => (nameStatus = "idle")}
                  onkeydown={(e) => {
                    if (e.key === "Enter") void saveDisplayName();
                  }}
                />
                <button
                  class="settings-btn settings-btn-primary"
                  disabled={nameSaving || !nameDraft.trim() || nameDraft.trim() === (account.displayName ?? "")}
                  onclick={saveDisplayName}
                >
                  {nameSaving ? "Saving…" : "Save"}
                </button>
              </div>
              {#if nameStatus === "saved"}
                <div class="settings-conv-status settings-conv-status-ok" role="status">Saved</div>
              {:else if nameStatus === "error"}
                <div class="settings-conv-status settings-conv-status-err" role="alert">{nameError}</div>
              {/if}
            </div>

            <fieldset class="settings-choice">
              <legend class="settings-choice-legend">Things you tell one companion privately</legend>
              <div class="settings-toggles">
                {#each privacyOptions as option (option.value)}
                  <label class="settings-toggle-row settings-choice-row">
                    <input
                      type="radio"
                      name="group-privacy"
                      value={option.value}
                      checked={account.groupPrivacy === option.value}
                      disabled={privacySaving}
                      onchange={() => setGroupPrivacy(option.value)}
                    />
                    <span class="settings-toggle-info">
                      <span class="settings-toggle-label">{option.label}</span>
                      <span class="settings-toggle-desc">{option.hint}</span>
                    </span>
                  </label>
                {/each}
              </div>
            </fieldset>
            {#if privacyError}
              <p class="settings-push-error" role="alert">{privacyError}</p>
            {/if}
          {/if}
        </div>

      {:else if activeSection === "notifications"}
        <div class="settings-section">
          <h2 class="settings-section-title">Notifications</h2>
          <p class="settings-section-sub">Control when and how Elsewhere reaches out.</p>

          <div class="settings-toggles settings-push">
            <div class="settings-toggle-row">
              <div class="settings-toggle-info">
                <div class="settings-toggle-label">Message notifications</div>
                <div class="settings-toggle-desc">
                  {#if push === null}
                    Checking this device…
                  {:else if push.support === "needs-install"}
                    On iPhone, notifications only work from the home screen app.
                    Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>,
                    and open Elsewhere from there.
                  {:else if push.support === "unsupported"}
                    This browser can't show notifications.
                  {:else if !push.available}
                    Notifications aren't set up on the server yet.
                  {:else if push.permission === "denied"}
                    Blocked for this site. Allow notifications in your browser or
                    phone settings, then come back.
                  {:else if push.subscribed}
                    On for this device. You'll be notified when a companion texts
                    and the app isn't open.
                  {:else}
                    Get a notification on this device when a companion texts you.
                  {/if}
                </div>
              </div>
              <input
                type="checkbox"
                class="settings-toggle settings-toggle-live"
                aria-label="Message notifications"
                checked={push?.subscribed ?? false}
                disabled={pushBusy ||
                  !push ||
                  push.support !== "supported" ||
                  !push.available ||
                  push.permission === "denied"}
                onchange={(e) => {
                  // Snap back until the outcome is known: the box is
                  // one-way bound, and a refused prompt would otherwise
                  // leave it showing "on" over a status that says "off".
                  const want = e.currentTarget.checked;
                  e.currentTarget.checked = push?.subscribed ?? false;
                  togglePush(want);
                }}
              />
            </div>
            {#if push?.support === "supported" && push.available && push.permission !== "denied"}
              <div class="settings-toggle-row">
                <div class="settings-toggle-info">
                  <div class="settings-toggle-label">Show message previews</div>
                  <div class="settings-toggle-desc">
                    Show what they said on your lock screen. Off shows only their
                    name. Photos are never shown either way.
                  </div>
                </div>
                <input
                  type="checkbox"
                  class="settings-toggle settings-toggle-live"
                  aria-label="Show message previews"
                  checked={previews}
                  disabled={pushBusy}
                  onchange={(e) => togglePreviews(e.currentTarget.checked)}
                />
              </div>
            {/if}
          </div>
          {#if pushError}
            <p class="settings-push-error" role="alert">{pushError}</p>
          {/if}

          <p class="settings-section-sub settings-push-later">More notification options are on the way.</p>

          <div class="settings-toggles">
            <div class="settings-toggle-row">
              <div class="settings-toggle-info">
                <div class="settings-toggle-label">Daily check-ins</div>
                <div class="settings-toggle-desc">Receive a daily prompt from your companion</div>
              </div>
              <input type="checkbox" class="settings-toggle" disabled />
            </div>
            <div class="settings-toggle-row">
              <div class="settings-toggle-info">
                <div class="settings-toggle-label">Email digest</div>
                <div class="settings-toggle-desc">Weekly summary of your conversations</div>
              </div>
              <input type="checkbox" class="settings-toggle" disabled />
            </div>
            <div class="settings-toggle-row">
              <div class="settings-toggle-info">
                <div class="settings-toggle-label">Marketing emails</div>
                <div class="settings-toggle-desc">News, features, and updates from Elsewhere</div>
              </div>
              <input type="checkbox" class="settings-toggle" disabled />
            </div>
          </div>

          <button class="settings-btn settings-btn-primary" disabled>Save preferences</button>
          <p class="settings-coming-soon">Coming soon</p>
        </div>

      {:else if activeSection === "connections"}
        <div class="settings-section">
          <h2 class="settings-section-title">Connections</h2>
          <p class="settings-section-sub">Chat with your companion through other platforms.</p>

          <div class="settings-connections">
            <div class="settings-connection-card">
              <div class="settings-connection-icon settings-connection-icon-discord">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
                </svg>
              </div>
              <div class="settings-connection-info">
                <div class="settings-connection-name">Discord</div>
                {#if discordLink}
                  <div class="settings-connection-desc">
                    Connected. Each companion is her own bot: DM {discordBotNames()} directly.
                  </div>
                {:else if discordInvite}
                  <div class="settings-connection-desc">
                    Add a companion's bot to a server of yours, open a DM with her, and send <code>{discordInvite.code}</code>. The code lasts fifteen minutes.
                  </div>
                  {#each discordInvite.bots as bot (bot.id)}
                    <a class="settings-connection-link" href={bot.inviteUrl} target="_blank" rel="noopener">Invite {bot.name} to a server</a>
                  {/each}
                {:else if channels && !channels.available.includes("discord")}
                  <div class="settings-connection-desc">Not set up on this server yet.</div>
                {:else}
                  <div class="settings-connection-desc">Each companion as her own Discord bot; DM her directly, and she can message you first.</div>
                {/if}
              </div>
              {#if discordLink}
                <button class="settings-btn settings-btn-outline" disabled={channelsBusy} onclick={disconnectDiscord}>Disconnect</button>
              {:else if discordInvite}
                <button class="settings-btn settings-btn-outline" disabled={channelsBusy} onclick={refreshChannels}>I've connected</button>
              {:else}
                <button
                  class="settings-btn settings-btn-outline"
                  disabled={channelsBusy || (channels !== null && !channels.available.includes("discord"))}
                  onclick={connectDiscord}
                >
                  Connect
                </button>
              {/if}
            </div>

            <div class="settings-connection-card">
              <div class="settings-connection-icon settings-connection-icon-telegram">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/>
                </svg>
              </div>
              <div class="settings-connection-info">
                <div class="settings-connection-name">Telegram</div>
                {#if telegramLink}
                  <div class="settings-connection-desc">
                    Connected. Each companion is their own chat on Telegram, with the handle in their bio.
                  </div>
                {:else if telegramInvite}
                  <div class="settings-connection-desc">
                    Open any companion's chat below; one connects them all. Or send <code>/start {telegramInvite.code}</code> to one of them. The code lasts fifteen minutes.
                  </div>
                  {#each telegramInvite.bots as bot (bot.companionId)}
                    <a class="settings-connection-link" href={bot.startUrl ?? bot.url} target="_blank" rel="noopener">{bot.name} · @{bot.username}</a>
                  {/each}
                {:else if channels && !channels.available.includes("telegram")}
                  <div class="settings-connection-desc">Not set up on this server yet.</div>
                {:else}
                  <div class="settings-connection-desc">Each companion as their own Telegram chat; message them directly, and they can text you first.</div>
                {/if}
                {#if channelsError}
                  <div class="settings-connection-desc settings-error">{channelsError}</div>
                {/if}
              </div>
              {#if telegramLink}
                <button class="settings-btn settings-btn-outline" disabled={channelsBusy} onclick={disconnectTelegram}>Disconnect</button>
              {:else if telegramInvite}
                <button class="settings-btn settings-btn-outline" disabled={channelsBusy} onclick={refreshChannels}>I've connected</button>
              {:else}
                <button
                  class="settings-btn settings-btn-outline"
                  disabled={channelsBusy || (channels !== null && !channels.available.includes("telegram"))}
                  onclick={connectTelegram}
                >
                  Connect
                </button>
              {/if}
            </div>

          </div>
        </div>

      {:else if activeSection === "danger"}
        <div class="settings-section">
          <h2 class="settings-section-title settings-section-title-danger">Danger zone</h2>
          <p class="settings-section-sub">These actions are permanent and cannot be undone.</p>

          <div class="settings-danger-card">
            <div class="settings-danger-info">
              <div class="settings-danger-label">Reset a companion</div>
              <div class="settings-danger-desc">
                Removes every message, everything this companion remembers about you, how
                they feel about you and where things stand between you. You meet again as
                if for the first time.
              </div>
            </div>

            {#if data.conversations.length === 0}
              <p class="settings-empty">Nobody to reset yet. Start chatting first.</p>
            {:else}
              <div class="settings-conv-list">
                {#each data.conversations as conv (conv.companionId)}
                  {@const wipe = wipeOf(conv.companionId)}
                  <div class="settings-conv-row settings-wipe-row">
                    <div class="settings-conv-avatar">
                      {#if conv.companionImageUrl}
                        <img src={conv.companionImageUrl} alt={conv.companionName} />
                      {/if}
                    </div>
                    <div class="settings-conv-info">
                      <div class="settings-conv-name">{conv.companionName}</div>
                      {#if wipe.phase === "done"}
                        <div class="settings-conv-status settings-conv-status-ok">
                          Reset. {conv.companionName} will meet you for the first time.
                        </div>
                      {:else if wipe.phase === "error"}
                        <div class="settings-conv-status settings-conv-status-err">
                          Something went wrong. Nothing was removed, so you can try again.
                        </div>
                      {/if}
                    </div>
                    {#if wipe.phase === "idle" || wipe.phase === "error"}
                      <button
                        class="settings-btn settings-btn-danger"
                        onclick={() => startWipe(conv.companionId)}
                      >
                        Reset
                      </button>
                    {:else if wipe.phase === "loading"}
                      <button class="settings-btn settings-btn-danger" disabled>Resetting…</button>
                    {:else if wipe.phase === "done"}
                      <button class="settings-btn settings-btn-danger" disabled>Reset</button>
                    {/if}
                  </div>
                  {#if wipe.phase === "confirming"}
                    <div class="settings-wipe-confirm">
                      <label class="settings-wipe-label" for="wipe-{conv.companionId}">
                        Type <strong>{conv.companionName}</strong> to confirm. This cannot be undone.
                      </label>
                      <div class="settings-wipe-actions">
                        <input
                          id="wipe-{conv.companionId}"
                          class="settings-wipe-input"
                          type="text"
                          autocomplete="off"
                          placeholder={conv.companionName}
                          bind:value={wipeStates[conv.companionId].typed}
                          onkeydown={(e) => {
                            if (e.key === "Enter") void resetCompanion(conv.companionId, conv.companionName);
                            if (e.key === "Escape") cancelWipe(conv.companionId);
                          }}
                        />
                        <button class="settings-btn settings-btn-outline" onclick={() => cancelWipe(conv.companionId)}>
                          Cancel
                        </button>
                        <button
                          class="settings-btn settings-btn-danger"
                          disabled={!wipeConfirmed(conv.companionId, conv.companionName)}
                          onclick={() => resetCompanion(conv.companionId, conv.companionName)}
                        >
                          Reset {conv.companionName}
                        </button>
                      </div>
                    </div>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>

          <div class="settings-danger-card">
            <div class="settings-danger-info">
              <div class="settings-danger-label">Reset a world</div>
              <div class="settings-danger-desc">
                Puts every companion in a world back the way they were made, as if you had
                never been there: every message, with you and with each other, every group
                chat in it, what they remember, how they feel, their days and weeks, who
                they have met, and your own settings for each of them.
              </div>
            </div>

            {#if data.worlds.length === 0}
              <p class="settings-empty">No worlds to reset yet. Start chatting first.</p>
            {:else}
              <div class="settings-conv-list">
                {#each data.worlds as world (world.id)}
                  {@const wipe = worldWipeOf(world.id)}
                  <div class="settings-conv-row settings-wipe-row">
                    <div class="settings-conv-info">
                      <div class="settings-conv-name">{world.name}</div>
                      {#if wipe.phase === "done"}
                        <div class="settings-conv-status settings-conv-status-ok" role="status">
                          Reset. Everyone in {world.name} will meet you for the first time.
                        </div>
                      {:else if wipe.phase === "error"}
                        <div class="settings-conv-status settings-conv-status-err" role="alert">
                          Something went wrong part way. Try again to finish it.
                        </div>
                      {:else}
                        <div class="settings-conv-status">{world.companions.join(", ")}</div>
                      {/if}
                    </div>
                    {#if wipe.phase === "idle" || wipe.phase === "error"}
                      <button
                        class="settings-btn settings-btn-danger"
                        onclick={() => (worldWipes[world.id] = { phase: "confirming", typed: "" })}
                      >
                        Reset
                      </button>
                    {:else if wipe.phase === "loading"}
                      <button class="settings-btn settings-btn-danger" disabled>Resetting…</button>
                    {:else if wipe.phase === "done"}
                      <button class="settings-btn settings-btn-danger" disabled>Reset</button>
                    {/if}
                  </div>
                  {#if wipe.phase === "confirming"}
                    <div class="settings-wipe-confirm">
                      <label class="settings-wipe-label" for="world-wipe-{world.id}">
                        Type <strong>{world.name}</strong> to reset everyone in it. This cannot be undone.
                      </label>
                      <div class="settings-wipe-actions">
                        <input
                          id="world-wipe-{world.id}"
                          class="settings-wipe-input"
                          type="text"
                          autocomplete="off"
                          placeholder={world.name}
                          bind:value={worldWipes[world.id].typed}
                          onkeydown={(e) => {
                            if (e.key === "Enter") void resetWorld(world.id, world.name);
                            if (e.key === "Escape") worldWipes[world.id] = { phase: "idle", typed: "" };
                          }}
                        />
                        <button
                          class="settings-btn settings-btn-outline"
                          onclick={() => (worldWipes[world.id] = { phase: "idle", typed: "" })}
                        >
                          Cancel
                        </button>
                        <button
                          class="settings-btn settings-btn-danger"
                          disabled={!worldConfirmed(world.id, world.name)}
                          onclick={() => resetWorld(world.id, world.name)}
                        >
                          Reset {world.name}
                        </button>
                      </div>
                    </div>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>

          <div class="settings-danger-card">
            <div class="settings-danger-info">
              <div class="settings-danger-label">Delete account</div>
              <div class="settings-danger-desc">
                Permanently deletes your account: every conversation, everything every
                companion remembers about you, your pictures, and your settings. This
                cannot be reversed.
              </div>
            </div>
            {#if deleteState.phase === "idle" || deleteState.phase === "error"}
              {#if deleteState.phase === "error"}
                <p class="settings-conv-status settings-conv-status-err">{deleteState.message}</p>
              {/if}
              <button
                class="settings-btn settings-btn-danger"
                onclick={() => (deleteState = { phase: "confirming", password: "", message: "" })}
              >
                Delete account
              </button>
            {:else}
              <div class="settings-wipe-confirm">
                <label class="settings-wipe-label" for="delete-account-password">
                  Enter your password to confirm. This deletes everything and cannot be undone.
                </label>
                <div class="settings-wipe-actions">
                  <input
                    id="delete-account-password"
                    class="settings-wipe-input"
                    type="password"
                    autocomplete="current-password"
                    placeholder="Your password"
                    disabled={deleteState.phase === "loading"}
                    bind:value={deleteState.password}
                    onkeydown={(e) => {
                      if (e.key === "Enter") void deleteAccount();
                      if (e.key === "Escape") deleteState = { phase: "idle", password: "", message: "" };
                    }}
                  />
                  <button
                    class="settings-btn settings-btn-outline"
                    disabled={deleteState.phase === "loading"}
                    onclick={() => (deleteState = { phase: "idle", password: "", message: "" })}
                  >
                    Cancel
                  </button>
                  <button
                    class="settings-btn settings-btn-danger"
                    disabled={deleteState.phase === "loading" || !deleteState.password}
                    onclick={() => deleteAccount()}
                  >
                    {deleteState.phase === "loading" ? "Deleting…" : "Delete my account"}
                  </button>
                </div>
              </div>
            {/if}
          </div>
        </div>
      {/if}

    </div>
  </div>
</div>
