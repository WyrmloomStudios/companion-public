<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { io, type Socket } from "socket.io-client";
  import { env } from "$env/dynamic/public";
  import "$lib/styles/chat-room.css";
  import { companionAccentVars } from "$lib/theme/companionTheme";
  import type { CompanionCard } from "../+layout.server";

  import type { HistoryMessage } from "./+page.server";
  import { acknowledgeMessage, adoptedBy, completedMessages, readReceipt, recoveredStatus, stillOnSent, type PendingMessage, type CompletionScope } from "$lib/chat/pending";
  import { syncPush } from "$lib/push/client";
  import MessageMedia from "$lib/components/MessageMedia.svelte";

  let { data } = $props<{
    data: { companion: CompanionCard; sessionToken: string; history: HistoryMessage[] };
  }>();

  const companion = $derived(data.companion);
  const sessionToken = $derived(data.sessionToken);
  const accentVars = $derived(companionAccentVars(companion));

  type DraftAttachment = {
    id: string;
    file: File;
    name: string;
    size: number;
    isImage: boolean;
    isVideo: boolean;
    previewUrl?: string;
  };

  type MessageAttachment = {
    id: string;
    name: string;
    size: number;
    isImage: boolean;
    isVideo: boolean;
    url: string;

    kind?: "link";
    title?: string;
    thumbnail?: string;
    provider?: "youtube" | "soundcloud" | "spotify" | "other";
    embedId?: string;
  };

  type Message = {
    id: string;

    seq?: number;
    from: "user" | "companion";
    text: string;
    at: number;
    attachments: MessageAttachment[];

    status?: "sending" | "sent" | "read" | "failed";

    retryable?: boolean;

    delivered?: boolean;
  };

  type MessagePart =
    | { isLink: true; href: string }
    | { isLink: false; value: string };

  type Row =
    | { kind: "divider"; key: string; label: string }
    | { kind: "message"; key: string; msg: Message; startsGroup: boolean; endsGroup: boolean };

  const EMOJI_CATEGORIES: Record<string, string[]> = {
    Smileys: ["😊", "😂", "🥰", "😍", "😘", "🤗", "😌", "😏", "🥺", "😢", "😭", "😴", "🤔", "🙄"],
    Hearts: ["❤️", "💛", "💚", "💙", "💜", "💕", "💞", "💓", "💖", "❤️‍🔥", "🫶"],
    Gestures: ["👋", "🤝", "👏", "🙌", "👍", "✌️", "🤞", "🫂", "💪", "🙏", "👀"],
    Nature: ["🌅", "🔥", "✨", "🌙", "⭐", "☀️", "🌊", "🍂", "🌸", "🌿", "🦋", "🌈"],
    Objects: ["💬", "📎", "🔗", "🎵", "📷", "☕", "📚", "💡", "🏠", "✈️", "🎁"],
  };

  const URL_REGEX = /(https?:\/\/[^\s]+)/g;

  const GROUP_WINDOW_MS = 5 * 60 * 1000;

  let idCounter = 0;
  const localId = () => `local-${(idCounter += 1)}`;

  let messages = $state<Message[]>(
    untrack(() => data.history.map((histMsg: HistoryMessage) => ({
      id: histMsg.id,
      seq: histMsg.seq,
      from: histMsg.role === "user" ? "user" : "companion",
      text: histMsg.content,
      at: new Date(histMsg.createdAt).getTime(),
      attachments: histMsg.attachments.map((att: HistoryMessage["attachments"][number], index: number) => ({
        id: `${histMsg.id}-${index}`,
        ...att,
      })),
      status: histMsg.role === "user" && histMsg.readAt ? ("read" as const) : ("sent" as const),
    })))
  );
  let input = $state("");
  let showEmoji = $state(false);
  let emojiCategory = $state("Smileys");
  let showDetails = $state(false);
  let draftAttachments = $state<DraftAttachment[]>([]);
  let uploadError = $state("");
  let uploading = $state(false);

  let connectionError = $state<string | null>(null);

  let startedGroup = $state<{ groupId: string; title: string } | null>(null);
  let messageError = $state<string | null>(null);

  type Pending = PendingMessage;
  let pending = $state<Pending[]>([]);

  function settlePending(
    change: (m: Message, head: Pending) => Message,
    scope?: CompletionScope,
  ): void {
    const selected = completedMessages(pending, scope);
    const byId = new Map(selected.map((p) => [p.id, p]));
    pending = pending.filter((p) => !byId.has(p.id));
    messages = messages.map((m) => {
      const item = byId.get(m.id);
      return item ? change(m, item) : m;
    });
  }

  function markFailed(retryable: boolean, scope?: { clientMessageId?: string; throughSeq?: number }) {
    settlePending((m, head) => ({
      ...m,
      status: "failed" as const,

      retryable: retryable && !head.delivered,
      delivered: head.delivered,
    }), scope);
  }

  function markDelivered(payload: {
    seq: number;
    clientMessageId?: string;

    attachments?: HistoryMessage["attachments"];
  }) {

    pending = pending.map((p) => acknowledgeMessage(p, payload));
    messages = messages.map((m) => {
      const acknowledged = acknowledgeMessage(m, payload);
      if (acknowledged === m) return m;
      const attachments = payload.attachments
        ? payload.attachments.map((att, index) => ({ ...att, id: `${payload.seq}-${index}` }))
        : acknowledged.attachments;

      return { ...acknowledged, status: recoveredStatus(acknowledged.status, null), attachments };
    });
  }

  function markSettled(throughSeq?: number) {

    if (throughSeq === undefined) return;

    settlePending(
      (m) => ({ ...m, status: m.status === "read" ? ("read" as const) : ("sent" as const) }),
      { throughSeq },
    );
  }

  function failAllPending(retryable: boolean) {
    while (pending.length > 0) markFailed(retryable);
  }
  let connected = $state(false);

  let lastSeq = $state(
    untrack(() =>
      data.history.reduce(
        (highest: number, m: HistoryMessage) => Math.max(highest, m.seq ?? 0),
        0,
      ),
    ),
  );

  type ActivityState = "composing" | "searching" | "away";
  let activity = $state<{ state: ActivityState; detail?: string } | null>(null);
  $effect(() => {
    if (activity?.state !== "composing") return;

    const timer = setTimeout(() => { activity = null; }, 12_000);
    return () => clearTimeout(timer);
  });

  type EmotionDebug = {
    sentiment: {
      dominant: string;
      labels: string[];
      confidence: number;
      drift: { direction: string; magnitude: number };
      axes: Record<string, number>;
      topEmotions: { label: string; score: number }[];
    };
    companionBefore: Record<string, number>;
    companionAfter: Record<string, number>;
    deltas: Record<string, number>;

    pressure?: {
      inARow: number;
      counted: boolean;
      landsAs: number;
      beyondHostility: number;
      muteOffered: boolean;
    } | null;
  };

  type EmotionNow = {
    warmth: number;
    energy: number;
    guard: number;
    playfulness: number;
    frustration: number;
    valence: number;
    trustScore: number;
    closeness: number;

    pressedCount?: number | null;
  };
  const NOW_AXES = [
    "warmth",
    "energy",
    "guard",
    "playfulness",
    "frustration",
    "valence",
    "trustScore",
    "closeness",
  ] as const;
  const round2 = (v: number | undefined) => Math.round((v ?? 0) * 100) / 100;

  let messagesEl: HTMLElement | undefined;
  let textareaEl: HTMLTextAreaElement | undefined;
  let fileInputEl: HTMLInputElement | undefined;

  let sheetCloseEl = $state<HTMLButtonElement | undefined>(undefined);
  let detailsOpener: HTMLElement | null = null;
  let socket: Socket | null = null;

  let showDebug = $state(false);
  let latestDebug = $state<EmotionDebug | null>(null);
  let moodNow = $state<EmotionNow | null>(null);

  const presence = $derived(
    connectionError ? "Offline" : connected ? "Online" : "Connecting…"
  );

  const receiptOf = (m: Message): string | null =>
    m.from !== "user" ? null : m.status === "read" ? "Read" : m.status === "sending" ? "Sending" : "Sent";

  const rows = $derived.by<Row[]>(() => {
    const out: Row[] = [];
    messages.forEach((msg, i) => {
      const prev = i > 0 ? messages[i - 1] : null;
      const next = i < messages.length - 1 ? messages[i + 1] : null;

      if (!prev || !sameDay(prev.at, msg.at)) {
        out.push({ kind: "divider", key: `d-${msg.id}`, label: dayLabel(msg.at) });
      }

      const startsGroup =
        !prev ||
        prev.from !== msg.from ||
        receiptOf(prev) !== receiptOf(msg) ||
        !sameDay(prev.at, msg.at) ||
        msg.at - prev.at > GROUP_WINDOW_MS;

      const endsGroup =
        !next ||
        next.from !== msg.from ||
        receiptOf(next) !== receiptOf(msg) ||
        !sameDay(next.at, msg.at) ||
        next.at - msg.at > GROUP_WINDOW_MS;

      out.push({ kind: "message", key: `m-${msg.id}`, msg, startsGroup, endsGroup });
    });
    return out;
  });

  onMount(() => {
    const apiBase = (env.PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");

    const api = new URL(apiBase);
    const apiPath = api.pathname.replace(/\/$/, "");

    socket = io(`${api.origin}/chat`, {
      path: `${apiPath}/socket.io`,

      auth: (cb) =>
        cb({
          token: sessionToken,
          companionId: companion.id,
          hidden: document.visibilityState === "hidden",

          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      transports: ["websocket"],
    });

    document.addEventListener("visibilitychange", reportPresence);
    void syncPush(apiBase, sessionToken);

    socket.on("connect", () => {
      connected = true;
      connectionError = null;

      socket?.emit("history:since", { afterSeq: lastSeq, unread: stillOnSent(messages) });
    });

    socket.on("connect_error", (err) => {
      connectionError = `Could not connect: ${err.message}`;
    });

    socket.on("disconnect", () => {
      connected = false;

      failAllPending(true);

      activity = null;
    });

    socket.on("error", (payload: { message: string; retryable?: boolean; clientMessageId?: string; throughSeq?: number }) => {
      messageError = payload.message;

      markFailed(payload.retryable ?? false, payload);

      if (pending.length === 0) activity = null;
    });

    socket.on(
      "companion:activity",
      (payload: { state: ActivityState | "idle"; detail?: string }) => {
        activity = payload.state === "idle" ? null : { ...payload, state: payload.state };
      },
    );

    socket.on(
      "history:missed",
      (payload: { messages?: (HistoryMessage & { seq: number })[]; read?: number[] }) => {

        for (const seq of payload.read ?? []) messages = readReceipt(messages, seq);

        const missed = (payload.messages ?? [])
          .filter((m) => m.seq > lastSeq)
          .sort((a, b) => a.seq - b.seq);

        if (missed.length === 0) return;

        const readAtOf = new Map(missed.map((m) => [m.seq, m.readAt] as const));

        const have = new Set(messages.map((m) => m.seq).filter(Boolean));
        const recovered = new Set(missed.map((m) => m.seq));

        const adopted = new Map<string, number>();
        for (const m of missed) {
          const id = adoptedBy(messages, m);
          if (id !== null && !adopted.has(id)) adopted.set(id, m.seq);
        }
        const claimed = new Set(adopted.values());

        messages = [
          ...messages.map((m) => {
            const seq = adopted.get(m.id);
            if (seq !== undefined) {
              return { ...m, seq, status: recoveredStatus(m.status, readAtOf.get(seq)), delivered: true, retryable: false };
            }
            return m.seq !== undefined && recovered.has(m.seq)
              ? { ...m, status: recoveredStatus(m.status, readAtOf.get(m.seq)), delivered: true, retryable: false }
              : m;
          }),
          ...missed
            .filter((m) => !have.has(m.seq) && !claimed.has(m.seq))
            .map((m) => ({
              id: m.id,
              seq: m.seq,
              from: m.role === "user" ? ("user" as const) : ("companion" as const),
              text: m.content,
              at: new Date(m.createdAt).getTime(),
              attachments: (m.attachments ?? []).map((att, index) => ({
                ...att,
                id: `${m.id}-${index}`,
              })),
              status: m.role === "user" && m.readAt ? ("read" as const) : ("sent" as const),
            })),
        ];

        lastSeq = Math.max(lastSeq, missed[missed.length - 1].seq);
      },
    );

    socket.on("response:chunk", (payload: { content: string; seq?: number; attachments?: HistoryMessage["attachments"] }) => {

      if (payload.seq !== undefined && payload.seq <= lastSeq) return;
      if (payload.seq !== undefined) lastSeq = payload.seq;

      messages = [
        ...messages,
        {
          id: localId(),
          seq: payload.seq,
          from: "companion",
          text: payload.content,
          at: Date.now(),
          attachments: (payload.attachments ?? []).map((att, index) => ({
            ...att,
            id: `${payload.seq ?? localId()}-${index}`,
          })),
        },
      ];
    });

    socket.on("conversation:reset", () => {
      window.location.reload();
    });

    socket.on("group:started", (payload: { groupId: string; title: string }) => {
      startedGroup = { groupId: payload.groupId, title: payload.title };
    });

    socket.on("account:deleted", () => {
      window.location.href = "/logout";
    });

    socket.on("message:elsewhere", (payload: { seq?: number; content?: string; attachments?: HistoryMessage["attachments"] }) => {
      if (payload.seq !== undefined && payload.seq <= lastSeq) return;
      if (payload.seq !== undefined) lastSeq = payload.seq;
      messages = [
        ...messages,
        {
          id: localId(),
          seq: payload.seq,
          from: "user",
          text: payload.content ?? "",
          at: Date.now(),
          attachments: (payload.attachments ?? []).map((att, index) => ({
            ...att,
            id: `${payload.seq ?? localId()}-${index}`,
          })),
        },
      ];
    });

    socket.on("message:receipt", (payload: { seq: number; state?: "sent" | "read"; clientMessageId?: string; attachments?: HistoryMessage["attachments"] }) => {

      if (payload.state === "read") {
        messages = readReceipt(messages, payload.seq);
        return;
      }
      markDelivered(payload);
    });

    socket.on("response:end", (payload?: { silent?: boolean; throughSeq?: number }) => {

      markSettled(payload?.throughSeq);
      void payload;
      activity = null;
    });

    socket.on("debug:emotion", (payload: EmotionDebug) => {
      latestDebug = payload;
    });

    socket.on("state:sync", (payload: { emotionState: EmotionNow }) => {
      moodNow = payload.emotionState;
    });
    socket.on("emotion:update", (payload: { state: EmotionNow }) => {
      moodNow = payload.state;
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
    clearDraftAttachments();
    messages.forEach((msg) => {
      msg.attachments.forEach((att) => {
        if (att.url.startsWith("blob:")) URL.revokeObjectURL(att.url);
      });
    });
  });

  function sameDay(a: number, b: number) {
    const da = new Date(a);
    const db = new Date(b);
    return (
      da.getFullYear() === db.getFullYear() &&
      da.getMonth() === db.getMonth() &&
      da.getDate() === db.getDate()
    );
  }

  function dayLabel(at: number) {
    const now = new Date();
    const then = new Date(at);
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const days = Math.round((startOfToday - new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) / 86400000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days < 7) return then.toLocaleDateString([], { weekday: "long" });
    return then.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  function timeLabel(at: number) {
    return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  function messageParts(text: string): MessagePart[] {
    return text.split(URL_REGEX).map((part) => {
      if (part.match(/^https?:\/\//)) return { isLink: true, href: part };
      return { isLink: false, value: part };
    });
  }

  function displayLink(url: string) {
    const display = url.replace(/^https?:\/\/(www\.)?/, "");
    return display.length > 36 ? `${display.slice(0, 36)}...` : display;
  }

  function scrollToBottom() {
    if (!messagesEl) return;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  $effect(() => {
    messages.length;
    activity;
    queueMicrotask(scrollToBottom);
  });

  const activityLabel = $derived.by(() => {
    if (!activity) return "";
    if (activity.state === "searching")
      return activity.detail || `${companion.name} is looking something up…`;
    if (activity.state === "away")
      return activity.detail
        ? `${companion.name} is ${activity.detail}…`
        : `${companion.name} stepped away…`;
    return `${companion.name} is typing…`;
  });

  function autoResize() {
    if (!textareaEl) return;
    textareaEl.style.height = "auto";
    textareaEl.style.height = `${Math.min(textareaEl.scrollHeight, 140)}px`;
  }

  function addEmoji(emoji: string) {
    input = `${input}${emoji}`;
    showEmoji = false;
    queueMicrotask(() => {
      textareaEl?.focus();
      autoResize();
    });
  }

  function openFilePicker() {
    fileInputEl?.click();
  }

  function handleFilesSelected(event: Event) {
    const target = event.currentTarget as HTMLInputElement;
    const files = target.files;
    if (!files?.length) return;

    for (const file of Array.from(files)) {
      const type = file.type || "";
      if (!type.startsWith("image/") && !type.startsWith("video/")) continue;
      const isImage = type.startsWith("image/");
      const isVideo = type.startsWith("video/");
      const previewUrl = URL.createObjectURL(file);
      draftAttachments = [
        ...draftAttachments,
        { id: localId(), file, name: file.name, size: file.size, isImage, isVideo, previewUrl },
      ];
    }
    target.value = "";
  }

  function removeDraftAttachment(id: string) {
    const file = draftAttachments.find((item) => item.id === id);
    if (file?.previewUrl) URL.revokeObjectURL(file.previewUrl);
    draftAttachments = draftAttachments.filter((item) => item.id !== id);
  }

  function clearDraftAttachments() {
    draftAttachments.forEach((item) => {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    });
    draftAttachments = [];
  }

  async function sendMessage() {

    if (uploading) return;

    if (!socket || !connected) {
      connectionError = "Not connected. Please refresh.";
      return;
    }

    uploadError = "";
    messageError = null;
    const trimmed = input.trim();
    if (!trimmed && draftAttachments.length === 0) return;

    let sentAttachments: MessageAttachment[] = [];
    if (draftAttachments.length > 0) {
      uploading = true;
      try {
        const apiBase = (env.PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");
        const fd = new FormData();
        for (const draft of draftAttachments) fd.append("files", draft.file);

        const res = await fetch(`${apiBase}/dev/upload`, {
          method: "POST",
          body: fd,
          headers: { authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) {
          const body = (await res.json()) as { message?: string };
          uploadError = body.message ?? `Upload failed (${res.status})`;
          uploading = false;
          return;
        }
        const uploadData = (await res.json()) as {
          files: { url: string; name: string; size: number; isImage: boolean; isVideo: boolean }[];
        };
        sentAttachments = uploadData.files.map((uploadedFile, index) => ({
          id: draftAttachments[index]!.id,
          ...uploadedFile,
        }));
      } catch {
        uploadError = "Upload failed";
        uploading = false;
        return;
      }
      uploading = false;
    }

    const sentId = localId();
    pending = [...pending, { id: sentId, delivered: false }];

    messages = [
      ...messages,
      { id: sentId, from: "user", text: trimmed, at: Date.now(), attachments: sentAttachments, status: "sending" },
    ];

    input = "";
    clearDraftAttachments();
    showEmoji = false;
    queueMicrotask(() => {
      if (textareaEl) {
        textareaEl.style.height = "auto";
        textareaEl.focus();
      }
    });

    socket.emit("message", {
      clientMessageId: sentId,
      content: trimmed,
      attachments: sentAttachments.map(({ url, name, size, isImage, isVideo }) => ({
        url, name, size, isImage, isVideo,
      })),
    });
  }

  function retryMessage(id: string) {
    const failed = messages.find((m) => m.id === id);
    if (!failed || !socket || !connected) return;

    if (failed.delivered) return;

    messageError = null;
    pending = [...pending, { id, delivered: false }];

    messages = messages.map((m) =>
      m.id === id ? { ...m, status: "sending" as const, retryable: undefined } : m,
    );

    socket.emit("message", {
      clientMessageId: id,
      content: failed.text,
      attachments: failed.attachments.map(({ url, name, size, isImage, isVideo }) => ({
        url, name, size, isImage, isVideo,
      })),
    });
  }

  function onComposerKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  function closePickersOnOutsideClick(event: MouseEvent) {
    const target = event.target as Node;
    if (!showEmoji) return;
    if (target instanceof Element && target.closest(".chat-emoji-picker")) return;
    if (target instanceof Element && target.closest(".composer-tool-emoji")) return;
    showEmoji = false;
  }

  $effect(() => {
    if (showEmoji) {
      document.addEventListener("mousedown", closePickersOnOutsideClick);
      return () => document.removeEventListener("mousedown", closePickersOnOutsideClick);
    }
  });

  const canSend = $derived(
    (input.trim().length > 0 || draftAttachments.length > 0) && connected && !uploading
  );

  let telegram = $state<{ companionId: string; username: string; url: string } | null>(null);
  async function loadTelegram(companionId: string) {
    if (telegram?.companionId === companionId) return;
    try {
      const apiBase = (env.PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");
      const res = await fetch(`${apiBase}/channels/telegram/bots`);
      if (!res.ok) return;
      const bots = (await res.json()) as { companionId: string; username: string; url: string }[];
      telegram = bots.find((b) => b.companionId === companionId) ?? null;
    } catch {

    }
  }

  function openDetails(event: MouseEvent) {
    detailsOpener = event.currentTarget as HTMLElement;
    showDetails = true;
    void loadTelegram(companion.id);
  }

  async function closeDetails() {
    showDetails = false;

    await tick();
    detailsOpener?.focus();
    detailsOpener = null;
  }

  $effect(() => {
    if (!showDetails) return;
    sheetCloseEl?.focus();
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetails();
    };
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  });
</script>

<svelte:head>
  <title>{companion.name} — Elsewhere</title>
</svelte:head>

<div class="chat-room" style={accentVars}>
  <header class="chat-header" inert={showDetails}>
    <a href="/home" class="chat-back" aria-label="Back to companions">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
    </a>

    <button type="button" class="chat-identity" onclick={openDetails}>
      <img class="chat-avatar" src={companion.imageUrl} alt="" />
      <span class="chat-identity-text">
        <span class="chat-name">{companion.name}</span>
        <span class="chat-presence" class:is-online={connected}>{presence}</span>
      </span>
    </button>

    <button
      type="button"
      class="chat-header-btn {showDebug ? 'is-active' : ''}"
      onclick={() => (showDebug = !showDebug)}
      aria-label="Toggle emotion debug panel"
      aria-pressed={showDebug}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" /></svg>
    </button>
  </header>

  {#if connectionError ?? messageError}
    <div class="chat-banner" role="alert">{connectionError ?? messageError}</div>
  {/if}
  {#if startedGroup}
    <a class="chat-banner chat-banner-group" href={`/group/${startedGroup.groupId}`}>
      {companion.name} started a group: {startedGroup.title}. Open it →
    </a>
  {/if}

  <main class="chat-thread" bind:this={messagesEl} inert={showDetails}>
    <div class="chat-thread-inner">
      {#if messages.length === 0}
        <div class="chat-intro">
          <img class="chat-intro-avatar" src={companion.imageUrl} alt="" />
          <p class="chat-intro-name">{companion.name}</p>
          <p class="chat-intro-line">{companion.messageExampleCTA}</p>
        </div>
      {/if}

      {#each rows as row (row.key)}
        {#if row.kind === "divider"}
          <div class="chat-divider"><span>{row.label}</span></div>
        {:else}
          <div
            class="msg msg-{row.msg.from}"
            class:starts-group={row.startsGroup}
            class:ends-group={row.endsGroup}
          >
            {#if row.msg.text}
              <div class="bubble">
                {#each messageParts(row.msg.text) as part}
                  {#if part.isLink}
                    <a href={part.href} target="_blank" rel="noopener noreferrer">{displayLink(part.href)}</a>
                  {:else}
                    <span>{part.value}</span>
                  {/if}
                {/each}
              </div>
            {/if}

            {#if row.msg.attachments.length > 0}
              <MessageMedia attachments={row.msg.attachments} />
            {/if}

            {#if row.msg.from === "user" && row.msg.status === "failed"}
              <div class="msg-meta msg-meta-failed">
                <span class="msg-failed">
                  <span class="msg-failed-mark" aria-hidden="true">!</span>
                  {#if row.msg.delivered}
                    Sent, but she never answered
                  {:else if row.msg.retryable === false}
                    Couldn't send
                  {:else}
                    Not delivered
                  {/if}
                </span>
                {#if row.msg.retryable !== false}
                  <button
                    type="button"
                    class="msg-retry"
                    onclick={() => retryMessage(row.msg.id)}
                    disabled={!connected}
                  >
                    Retry
                  </button>
                {/if}
              </div>
            {/if}

            {#if row.endsGroup}
              <div class="msg-meta">
                <time datetime={new Date(row.msg.at).toISOString()}>{timeLabel(row.msg.at)}</time>
                {#if row.msg.from === "user" && row.msg.status !== "failed"}
                  <span class="msg-receipt">{receiptOf(row.msg)}</span>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      {/each}

      {#if activity}
        <div class="msg msg-companion starts-group ends-group">
          {#if activity.state === "composing"}
            <div
              class="bubble bubble-typing"
              aria-label="{companion.name} is typing"
            >
              <span></span><span></span><span></span>
            </div>
          {:else}
            <div class="bubble bubble-activity" aria-label={activityLabel}>
              <span class="activity-dot" aria-hidden="true"></span>
              {activityLabel}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </main>

  <footer class="composer" inert={showDetails}>
    {#if showEmoji}
      <div class="chat-emoji-picker">
        <div class="emoji-tabs">
          {#each Object.keys(EMOJI_CATEGORIES) as category}
            <button
              type="button"
              class="emoji-tab {emojiCategory === category ? 'is-active' : ''}"
              onclick={() => (emojiCategory = category)}
            >{category}</button>
          {/each}
        </div>
        <div class="emoji-grid">
          {#each EMOJI_CATEGORIES[emojiCategory] as emoji}
            <button type="button" class="emoji-btn" onclick={() => addEmoji(emoji)}>{emoji}</button>
          {/each}
        </div>
      </div>
    {/if}

    {#if uploadError}
      <p class="composer-error" role="alert">{uploadError}</p>
    {/if}

    {#if draftAttachments.length > 0}
      <div class="composer-drafts">
        {#each draftAttachments as file (file.id)}
          <div class="draft">
            {#if file.isImage && file.previewUrl}
              <img src={file.previewUrl} alt="" />
            {:else if file.isVideo && file.previewUrl}
              <video src={file.previewUrl} muted playsinline preload="metadata"></video>
            {:else}
              <span class="draft-icon" aria-hidden="true">📎</span>
            {/if}
            <button type="button" class="draft-remove" aria-label={`Remove ${file.name}`} onclick={() => removeDraftAttachment(file.id)}>✕</button>
          </div>
        {/each}
      </div>
    {/if}

    <div class="composer-bar">
      <button type="button" class="composer-tool composer-tool-emoji" aria-label="Insert emoji" onclick={() => (showEmoji = !showEmoji)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 007 0" /><circle cx="9" cy="10" r="1" fill="currentColor" stroke="none" /><circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" /></svg>
      </button>
      <button type="button" class="composer-tool" aria-label="Attach photo or video" onclick={openFilePicker}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5l-8.8 8.8a5 5 0 01-7.1-7.1l9-9a3.5 3.5 0 014.9 5l-9 9a2 2 0 01-2.8-2.8l8.3-8.3" /></svg>
      </button>
      <input bind:this={fileInputEl} type="file" hidden multiple accept="image/*,video/*" onchange={handleFilesSelected} />

      <textarea
        bind:this={textareaEl}
        bind:value={input}
        class="composer-input"
        rows="1"
        placeholder="Message {companion.name}…"
        oninput={autoResize}
        onkeydown={onComposerKeydown}
      ></textarea>

      <button type="button" class="composer-send" disabled={!canSend} onclick={sendMessage} aria-label="Send message">
        {#if uploading}
          <span class="composer-spinner" aria-hidden="true"></span>
        {:else}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        {/if}
      </button>
    </div>
  </footer>

  {#if showDetails}
    <div class="sheet-scrim" role="presentation" onclick={closeDetails}></div>
    <div
      class="sheet"
      role="dialog"
      aria-modal="true"
      aria-label="{companion.name} details"
    >
      <button type="button" class="sheet-close" bind:this={sheetCloseEl} onclick={closeDetails} aria-label="Close details">✕</button>
      <img class="sheet-portrait" src={companion.imageUrl} alt={companion.name} />
      <h2 class="sheet-name">{companion.name}</h2>
      <p class="sheet-sub">{companion.age} · {companion.gender}</p>
      {#if companion.phoneNumber}
        <p class="sheet-number">{companion.phoneNumber}</p>
      {/if}
      <p class="sheet-desc">{companion.description}</p>
      {#if telegram && telegram.companionId === companion.id}
        <a class="sheet-telegram" href={telegram.url} target="_blank" rel="noopener">Telegram · @{telegram.username}</a>
      {/if}
      {#if companion.displayTags?.length}
        <ul class="sheet-tags">
          {#each companion.displayTags as tag}<li>{tag}</li>{/each}
        </ul>
      {/if}
    </div>
  {/if}

  {#if showDebug}
    <aside class="debug-panel" aria-label="Emotion debug">
      <h3>Now</h3>
      {#if moodNow}
        <ul>
          {#each NOW_AXES as key}
            <li><span>{key}</span><span>{round2(moodNow[key])}</span></li>
          {/each}
          {#if moodNow.pressedCount}
            <li><span>pushed past a no</span><span class="down">{moodNow.pressedCount} open</span></li>
          {/if}
        </ul>
      {:else}
        <p>Waiting for the server.</p>
      {/if}
      {#if latestDebug}
      <h3>Sentiment</h3>
      <p>{latestDebug.sentiment.dominant} · {Math.round(latestDebug.sentiment.confidence * 100)}%</p>
      <h3>Deltas</h3>
      <ul>
        {#each Object.entries(latestDebug.deltas) as [key, value]}
          {#if value !== 0}
            <li><span>{key}</span><span class:up={value > 0} class:down={value < 0}>{value > 0 ? "+" : ""}{value}</span></li>
          {/if}
        {/each}
      </ul>
      {#if latestDebug.pressure}
        <h3>Pressure</h3>
        <ul>
          <li><span>pushed past a no</span><span>{latestDebug.pressure.inARow} in a row{latestDebug.pressure.counted ? "" : " (unsure)"}</span></li>
          <li><span>lands as hostility</span><span class="down">{latestDebug.pressure.landsAs}</span></li>
          <li><span>beyond the words</span><span>{latestDebug.pressure.beyondHostility}</span></li>
          <li><span>mute offered</span><span>{latestDebug.pressure.muteOffered ? "yes" : "no"}</span></li>
        </ul>
      {/if}
      {:else}
        <h3>Last read</h3>
        <p>Nothing read since this page opened.</p>
      {/if}
    </aside>
  {/if}
</div>
