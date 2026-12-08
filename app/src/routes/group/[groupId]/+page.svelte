<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { io, type Socket } from "socket.io-client";
  import "$lib/styles/chat-room.css";
  import "$lib/styles/group-room.css";
  import StackedAvatars from "$lib/components/group/StackedAvatars.svelte";
  import MessageMedia from "$lib/components/MessageMedia.svelte";
  import {
    acknowledgeMessage,
    completedMessages,
    type CompletionScope,
    type PendingMessage,
  } from "$lib/chat/pending";
  import {
    acknowledgeLine,
    buildRows,
    highestSeq,
    mergeLines,
    speakerKey,
    type Line,
    type Row,
  } from "$lib/group/thread";
  import {
    dayLabel,
    displayLink,
    groupTitle,
    joinNames,
    messageParts,
    newClientId,
    timeLabel,
  } from "$lib/group/format";
  import {
    addMember,
    ApiError,
    deleteGroup,
    fetchGroup,
    publicApiBase,
    readableError,
    readableMessage,
    removeMember,
  } from "$lib/group/api";
  import { companionAccentVars } from "$lib/theme/companionTheme";
  import { GROUP_MAX_COMPANIONS } from "$lib/types/group";
  import type {
    GroupActivity,
    GroupDetail,
    GroupEnd,
    GroupHistoryMissed,
    GroupMember,
    GroupMessageEvent,
    GroupOutgoingMessage,
    GroupReceipt,
    GroupSocketAuth,
    GroupSocketError,
  } from "$lib/types/group";
  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();

  const sessionToken = $derived(data.sessionToken);
  const groupId = $derived(data.group.id);
  const apiBase = publicApiBase();

  let title = $state<string | null>(untrack(() => data.group.title));
  let members = $state<GroupMember[]>(untrack(() => data.group.members));
  let readOnly = $state(untrack(() => data.group.readOnly));

  const displayTitle = $derived(groupTitle({ title, members }));
  const memberNames = $derived(members.map((m) => m.name));

  let lines = $state<Line[]>(untrack(() => mergeLines([], data.group.messages)));

  let lastSeq = $state(untrack(() => highestSeq(data.group.messages)));

  const rows = $derived<Row[]>(buildRows(lines, dayLabel));

  let input = $state("");
  let connected = $state(false);

  let connectionError = $state<string | null>(null);
  let messageError = $state<string | null>(null);

  let socket: Socket | null = null;
  let messagesEl: HTMLElement | undefined;
  let textareaEl: HTMLTextAreaElement | undefined;

  let pending = $state<PendingMessage[]>([]);

  function settlePending(change: (l: Line, head: PendingMessage) => Line, scope: CompletionScope): void {
    const selected = completedMessages(pending, scope);
    const byId = new Map(selected.map((p) => [p.id, p]));
    if (byId.size === 0) return;
    pending = pending.filter((p) => !byId.has(p.id));
    lines = lines.map((l) => {
      const item = byId.get(l.id);
      return item ? change(l, item) : l;
    });
  }

  function markFailed(retryable: boolean, scope: CompletionScope) {
    settlePending(
      (l, head) => ({
        ...l,
        status: "failed" as const,

        retryable: retryable && !head.delivered,
        delivered: head.delivered,
      }),
      scope,
    );
  }

  function dropInFlight() {
    if (pending.length === 0) return;
    const byId = new Map(pending.map((p) => [p.id, p]));
    pending = [];
    lines = lines.map((l) => {
      const item = byId.get(l.id);
      if (!item) return l;
      return item.delivered
        ? { ...l, status: "sent" as const }
        : { ...l, status: "failed" as const, retryable: true, delivered: false };
    });
  }

  function sendMessage() {
    if (readOnly) return;
    if (!socket || !connected) {
      connectionError = "Not connected. Please refresh.";
      return;
    }
    const trimmed = input.trim();
    if (!trimmed) return;

    messageError = null;
    const id = newClientId();
    pending = [...pending, { id, delivered: false }];
    lines = [
      ...lines,
      { id, kind: "text", speaker: null, text: trimmed, at: Date.now(), status: "sending" },
    ];

    input = "";
    queueMicrotask(() => {
      if (textareaEl) {
        textareaEl.style.height = "auto";
        textareaEl.focus();
      }
    });

    socket.emit("message", { clientMessageId: id, content: trimmed } satisfies GroupOutgoingMessage);
  }

  function retryMessage(id: string) {
    const failed = lines.find((l) => l.id === id);
    if (!failed || !socket || !connected || readOnly) return;

    if (failed.delivered) return;

    messageError = null;
    pending = [...pending, { id, delivered: false }];
    lines = lines.map((l) =>
      l.id === id ? { ...l, status: "sending" as const, retryable: undefined } : l,
    );
    socket.emit("message", { clientMessageId: id, content: failed.text } satisfies GroupOutgoingMessage);
  }

  function onComposerKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  }

  function autoResize() {
    if (!textareaEl) return;
    textareaEl.style.height = "auto";
    textareaEl.style.height = `${Math.min(textareaEl.scrollHeight, 140)}px`;
  }

  const canSend = $derived(input.trim().length > 0 && connected && !readOnly);

  let typing = $state<string[]>([]);
  const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const TYPING_TIMEOUT_MS = 12_000;

  function startTyping(companionId: string) {
    if (!typing.includes(companionId)) typing = [...typing, companionId];
    clearTimeout(typingTimers.get(companionId));
    typingTimers.set(
      companionId,
      setTimeout(() => stopTyping(companionId), TYPING_TIMEOUT_MS),
    );
  }

  function stopTyping(companionId: string) {
    clearTimeout(typingTimers.get(companionId));
    typingTimers.delete(companionId);
    if (typing.includes(companionId)) typing = typing.filter((id) => id !== companionId);
  }

  function clearTyping() {
    for (const timer of typingTimers.values()) clearTimeout(timer);
    typingTimers.clear();
    typing = [];
  }

  const typingMembers = $derived(
    typing
      .map((id) => members.find((m) => m.companionId === id))
      .filter((m): m is GroupMember => m !== undefined),
  );

  const typingSummary = $derived.by(() => {
    const names = typingMembers.map((m) => m.name);
    if (names.length === 0) return "";
    return `${joinNames(names)} ${names.length === 1 ? "is" : "are"} typing…`;
  });

  const lastSpeaker = $derived(lines.length > 0 ? speakerKey(lines[lines.length - 1]) : null);

  let refreshCounter = 0;

  function applyGroup(group: GroupDetail) {
    title = group.title;
    members = Array.isArray(group.members) ? group.members : [];
    readOnly = group.readOnly;
    const messages = Array.isArray(group.messages) ? group.messages : [];
    lines = mergeLines(lines, messages);
    lastSeq = highestSeq(messages, lastSeq);
    for (const id of typing) {
      if (!members.some((m) => m.companionId === id)) stopTyping(id);
    }
  }

  async function refresh() {
    const mine = (refreshCounter += 1);
    try {
      const group = await fetchGroup(apiBase, sessionToken, groupId);

      if (mine !== refreshCounter) return;
      applyGroup(group);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {

        await goto("/home");
      }

    }
  }

  onMount(() => {

    const api = new URL(apiBase);
    const apiPath = api.pathname.replace(/\/$/, "");
    let everConnected = false;

    socket = io(`${api.origin}/group`, {
      path: `${apiPath}/socket.io`,

      auth: (cb) =>
        cb({
          token: sessionToken,
          groupId,
          hidden: document.visibilityState === "hidden",

          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        } satisfies GroupSocketAuth),
      transports: ["websocket"],
    });

    document.addEventListener("visibilitychange", reportPresence);

    socket.on("connect", () => {
      connected = true;
      connectionError = null;

      socket?.emit("history:since", { afterSeq: lastSeq });

      if (everConnected) void refresh();
      everConnected = true;
    });

    socket.on("connect_error", (err) => {
      connectionError = `Could not connect: ${err.message}`;
    });

    socket.on("disconnect", (reason) => {
      connected = false;

      if (reason === "io server disconnect") {
        connectionError = "Disconnected from this group. Refresh to try again.";
      }
      dropInFlight();

      clearTyping();
    });

    socket.on("error", (payload: GroupSocketError) => {
      messageError = readableMessage(payload?.message, "Something went wrong. Try again in a moment.");
      if (payload?.clientMessageId) {

        markFailed(payload.retryable ?? false, { clientMessageId: payload.clientMessageId });
      }
      if (pending.length === 0) clearTyping();

      if (payload?.retryable === false) void refresh();
    });

    socket.on("message:receipt", (payload: GroupReceipt) => {
      if (!payload || typeof payload.seq !== "number") return;

      pending = pending.map((p) => acknowledgeMessage(p, payload));
      lines = acknowledgeLine(lines, payload);
    });

    socket.on("group:message", (payload: GroupMessageEvent) => {
      const message = payload?.message;
      if (!message || typeof message.seq !== "number") return;
      lines = mergeLines(lines, [message]);
      lastSeq = Math.max(lastSeq, message.seq);
    });

    socket.on("history:missed", (payload: GroupHistoryMissed) => {
      const missed = (payload?.messages ?? []).filter((m) => typeof m.seq === "number");
      if (missed.length === 0) return;
      lines = mergeLines(lines, missed);
      lastSeq = highestSeq(missed, lastSeq);
    });

    socket.on("group:activity", (payload: GroupActivity) => {
      if (!payload?.companionId) return;
      if (payload.state === "composing") startTyping(payload.companionId);
      else stopTyping(payload.companionId);
    });

    socket.on("group:end", (payload: GroupEnd) => {

      if (typeof payload?.throughSeq === "number") {
        settlePending((l) => ({ ...l, status: "sent" as const }), { throughSeq: payload.throughSeq });
      }

      if (pending.length === 0) clearTyping();
    });

    socket.on("group:changed", () => {
      void refresh();
    });
  });

  function reportPresence() {
    socket?.emit("presence", { visible: document.visibilityState === "visible" });
  }

  onDestroy(() => {
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", reportPresence);
    }
    socket?.disconnect();
    for (const timer of typingTimers.values()) clearTimeout(timer);
    typingTimers.clear();
  });

  function scrollToBottom() {
    if (!messagesEl) return;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  $effect(() => {
    lines.length;
    typingMembers.length;
    queueMicrotask(scrollToBottom);
  });

  const readOnlyText = $derived.by(() => {
    if (members.length === 1) {
      return `Only ${members[0].name} is left, so this group is closed until someone else joins.`;
    }
    if (members.length === 0) return "Everyone has left, so this group is closed until someone joins.";
    return "This group is closed for now.";
  });

  let showMembers = $state(false);
  let sheetCloseEl = $state<HTMLButtonElement | undefined>(undefined);
  let sheetOpener: HTMLElement | null = null;
  let sheetBusy = $state(false);
  let sheetError = $state<string | null>(null);

  let confirmRemove = $state<string | null>(null);
  let confirmDelete = $state(false);

  const addable = $derived(
    members.length < GROUP_MAX_COMPANIONS
      ? data.candidates.filter((c) => !members.some((m) => m.companionId === c.id))
      : [],
  );

  let adding = $state<string | null>(null);

  async function add(candidate: { id: string; name: string }) {
    sheetBusy = true;
    sheetError = null;
    confirmRemove = null;
    confirmDelete = false;
    adding = candidate.id;
    try {
      await addMember(apiBase, sessionToken, groupId, candidate.id);

      await refresh();
      await tick();

      sheetCloseEl?.focus();
    } catch (err) {

      sheetError = readableError(err, `Couldn't add ${candidate.name}. Try again in a moment.`);
    } finally {
      adding = null;
      sheetBusy = false;
    }
  }

  function openMembers(event: MouseEvent) {
    sheetOpener = event.currentTarget as HTMLElement;
    sheetError = null;
    confirmRemove = null;
    confirmDelete = false;
    showMembers = true;
  }

  async function closeMembers() {
    if (!showMembers) return;
    showMembers = false;

    await tick();

    if (sheetOpener?.isConnected) sheetOpener.focus();
    else textareaEl?.focus();
    sheetOpener = null;
  }

  $effect(() => {
    if (!showMembers) return;
    sheetCloseEl?.focus();
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      if (confirmRemove !== null || confirmDelete) {
        confirmRemove = null;
        confirmDelete = false;
        return;
      }
      void closeMembers();
    };
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  });

  async function focusById(id: string) {
    await tick();
    document.getElementById(id)?.focus();
  }

  function askRemove(companionId: string) {
    confirmRemove = companionId;
    confirmDelete = false;
    sheetError = null;
    void focusById("group-confirm-remove");
  }

  function cancelRemove(companionId: string) {
    confirmRemove = null;
    void focusById(`group-remove-${companionId}`);
  }

  async function remove(member: GroupMember) {
    sheetBusy = true;
    sheetError = null;
    try {
      await removeMember(apiBase, sessionToken, groupId, member.companionId);
      confirmRemove = null;
      await refresh();
      await tick();
      sheetCloseEl?.focus();
    } catch (err) {
      sheetError = readableError(err, `Couldn't remove ${member.name}. Try again in a moment.`);
    } finally {
      sheetBusy = false;
    }
  }

  function askDelete() {
    confirmDelete = true;
    confirmRemove = null;
    sheetError = null;
    void focusById("group-confirm-delete");
  }

  function cancelDelete() {
    confirmDelete = false;
    void focusById("group-delete");
  }

  async function removeGroup() {
    sheetBusy = true;
    sheetError = null;
    try {
      await deleteGroup(apiBase, sessionToken, groupId);
      await goto("/home");
    } catch (err) {
      sheetError = readableError(err, "Couldn't delete the group. Try again in a moment.");
      sheetBusy = false;
    }
  }
</script>

<svelte:head>
  <title>{displayTitle} — Elsewhere</title>
</svelte:head>

<div class="chat-room">
  <header class="chat-header" inert={showMembers}>
    <a href="/home" class="chat-back" aria-label="Back to home">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
    </a>

    <button type="button" class="chat-identity" aria-haspopup="dialog" onclick={openMembers}>
      <StackedAvatars {members} size={36} />
      <span class="chat-identity-text">
        <span class="chat-name">{displayTitle}</span>
        {#if !connected}
          <span class="chat-presence">{connectionError ? "Offline" : "Connecting…"}</span>
        {:else if typingSummary}
          <span class="group-sub">{typingSummary}</span>
        {:else}
          <span class="group-sub">{title ? joinNames(memberNames) : "See who's here"}</span>
        {/if}
      </span>
    </button>
  </header>

  {#if connectionError ?? messageError}
    <div class="chat-banner" role="alert">{connectionError ?? messageError}</div>
  {/if}

  <main class="chat-thread" bind:this={messagesEl} inert={showMembers}>
    <div class="chat-thread-inner">
      {#if lines.length === 0}
        <div class="chat-intro">
          <StackedAvatars {members} size={72} />
          <p class="chat-intro-name">{displayTitle}</p>
          {#if !readOnly}
            <p class="group-intro-line">Everyone's here. Say hi.</p>
          {/if}
        </div>
      {/if}

      {#each rows as row (row.key)}
        {#if row.kind === "divider"}
          <div class="chat-divider"><span>{row.label}</span></div>
        {:else if row.kind === "system"}
          <p class="group-system">{row.line.text}</p>
        {:else if row.line.speaker}
          {@const speaker = row.line.speaker}
          <div
            class="msg msg-companion"
            class:starts-group={row.startsRun}
            class:ends-group={row.endsRun}
            style={companionAccentVars({ id: speaker.companionId, name: speaker.name })}
          >
            {#if row.startsRun}
              <div class="group-speaker">
                <img class="group-speaker-face" src={speaker.imageUrl} alt="" />
                <span class="group-speaker-name">{speaker.name}</span>
              </div>
            {/if}
            {#if row.line.text}
              <div class="bubble">
                {#each messageParts(row.line.text) as part}
                  {#if part.isLink}
                    <a href={part.href} target="_blank" rel="noopener noreferrer">{displayLink(part.href)}</a>
                  {:else}
                    <span>{part.value}</span>
                  {/if}
                {/each}
              </div>
            {/if}
            {#if row.line.attachments?.length}
              <MessageMedia attachments={row.line.attachments} />
            {/if}
            {#if row.endsRun}
              <div class="msg-meta">
                <time datetime={new Date(row.line.at).toISOString()}>{timeLabel(row.line.at)}</time>
              </div>
            {/if}
          </div>
        {:else}
          <div class="msg msg-user" class:starts-group={row.startsRun} class:ends-group={row.endsRun}>
            <div class="bubble">
              {#each messageParts(row.line.text) as part}
                {#if part.isLink}
                  <a href={part.href} target="_blank" rel="noopener noreferrer">{displayLink(part.href)}</a>
                {:else}
                  <span>{part.value}</span>
                {/if}
              {/each}
            </div>

            {#if row.line.status === "failed"}
              <div class="msg-meta msg-meta-failed">
                <span class="msg-failed">
                  <span class="msg-failed-mark" aria-hidden="true">!</span>
                  {#if row.line.delivered}
                    Sent, but the replies didn't come through
                  {:else if row.line.retryable === false}
                    Couldn't send
                  {:else}
                    Not delivered
                  {/if}
                </span>
                {#if row.line.retryable !== false && !row.line.delivered}
                  <button
                    type="button"
                    class="msg-retry"
                    onclick={() => retryMessage(row.line.id)}
                    disabled={!connected || readOnly}
                  >
                    Retry
                  </button>
                {/if}
              </div>
            {/if}

            {#if row.endsRun}
              <div class="msg-meta">
                <time datetime={new Date(row.line.at).toISOString()}>{timeLabel(row.line.at)}</time>
              </div>
            {/if}
          </div>
        {/if}
      {/each}

      {#each typingMembers as member, i (member.companionId)}
        <div
          class="msg msg-companion starts-group ends-group"
          style={companionAccentVars({ id: member.companionId, name: member.name })}
        >
          {#if !(i === 0 && lastSpeaker === `c:${member.companionId}`)}
            <div class="group-speaker">
              <img class="group-speaker-face" src={member.imageUrl} alt="" />
              <span class="group-speaker-name">{member.name}</span>
            </div>
          {/if}
          <div class="bubble bubble-typing" aria-hidden="true">
            <span></span><span></span><span></span>
          </div>
          <span class="group-sr-only">{member.name} is typing</span>
        </div>
      {/each}
    </div>
  </main>

  <footer class="composer" inert={showMembers}>
    {#if readOnly}
      <p class="group-readonly">
        {readOnlyText}
        {#if addable.length > 0}
          <button type="button" class="group-link-btn" aria-haspopup="dialog" onclick={openMembers}>Add someone</button>
        {/if}
      </p>
    {/if}

    <div class="composer-bar">
      <textarea
        bind:this={textareaEl}
        bind:value={input}
        class="composer-input"
        rows="1"
        aria-label="Message the group"
        placeholder={readOnly ? "This group is closed" : "Message the group…"}
        disabled={readOnly}
        oninput={autoResize}
        onkeydown={onComposerKeydown}
      ></textarea>

      <button type="button" class="composer-send" disabled={!canSend} onclick={sendMessage} aria-label="Send message">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
      </button>
    </div>
  </footer>

  {#if showMembers}
    <div class="sheet-scrim" role="presentation" onclick={closeMembers}></div>
    <div class="sheet group-sheet" role="dialog" aria-modal="true" aria-labelledby="group-sheet-title">
      <button
        type="button"
        class="sheet-close"
        bind:this={sheetCloseEl}
        onclick={closeMembers}
        aria-label="Close group info"
      >✕</button>

      <div class="group-sheet-top">
        <StackedAvatars {members} size={64} />
        <h2 id="group-sheet-title" class="sheet-name">{displayTitle}</h2>
        <p class="sheet-sub">{joinNames(["You", ...memberNames])}</p>
      </div>

      <h3 class="group-sheet-heading">In this group</h3>
      {#if members.length === 0}
        <p class="sheet-sub">Nobody else is here any more.</p>
      {:else}
        <ul class="group-members">
          {#each members as member (member.companionId)}
            <li class="group-member">
              <img class="group-member-face" src={member.imageUrl} alt="" />
              <span class="group-member-name">{member.name}</span>
              <span class="group-member-actions">
                {#if confirmRemove === member.companionId}
                  <button type="button" class="group-btn" disabled={sheetBusy} onclick={() => cancelRemove(member.companionId)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    id="group-confirm-remove"
                    class="group-btn group-btn-danger"
                    disabled={sheetBusy}
                    onclick={() => remove(member)}
                  >
                    {sheetBusy ? "Removing…" : `Remove ${member.name}`}
                  </button>
                {:else}
                  <button
                    type="button"
                    id="group-remove-{member.companionId}"
                    class="group-btn"
                    aria-label="Remove {member.name} from the group"
                    disabled={sheetBusy}
                    onclick={() => askRemove(member.companionId)}
                  >
                    Remove
                  </button>
                {/if}
              </span>
            </li>
          {/each}
        </ul>
      {/if}

      {#if members.length < GROUP_MAX_COMPANIONS}
        <h3 class="group-sheet-heading" id="group-add-heading">Add a companion</h3>
        {#if readOnly}
          <p class="group-sheet-note">Adding someone opens the group again.</p>
        {/if}
        {#if addable.length === 0}
          <p class="group-sheet-note">
            Everyone you talk to is already here. Start a conversation with someone
            else first, then add them.
          </p>
        {:else}
          <ul class="group-members" aria-labelledby="group-add-heading">
            {#each addable as candidate (candidate.id)}
              <li class="group-member">
                <img class="group-member-face" src={candidate.imageUrl} alt="" />
                <span class="group-member-name">{candidate.name}</span>
                <span class="group-member-actions">
                  <button
                    type="button"
                    class="group-btn"
                    aria-label="{adding === candidate.id ? 'Adding' : 'Add'} {candidate.name} to the group"
                    disabled={sheetBusy}
                    onclick={() => add(candidate)}
                  >
                    {adding === candidate.id ? "Adding…" : "Add"}
                  </button>
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}

      {#if sheetError}
        <p class="group-sheet-error" role="alert">{sheetError}</p>
      {/if}

      <div class="group-sheet-danger">
        {#if confirmDelete}
          <p class="group-sheet-warn">
            Delete this group and its messages? This can't be undone. Your one-to-one
            chats with everyone in it stay as they are.
          </p>
          <div class="group-sheet-actions">
            <button type="button" class="group-btn" disabled={sheetBusy} onclick={cancelDelete}>Cancel</button>
            <button
              type="button"
              id="group-confirm-delete"
              class="group-btn group-btn-danger"
              disabled={sheetBusy}
              onclick={removeGroup}
            >
              {sheetBusy ? "Deleting…" : "Delete group"}
            </button>
          </div>
        {:else}
          <button
            type="button"
            id="group-delete"
            class="group-btn group-btn-danger"
            disabled={sheetBusy}
            onclick={askDelete}
          >
            Delete group
          </button>
        {/if}
      </div>
    </div>
  {/if}
</div>
