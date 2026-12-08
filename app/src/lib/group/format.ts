import type { GroupLastMessage } from "../types/group.ts";

export function joinNames(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export function groupTitle(group: {
  title: string | null;
  members: readonly { name: string }[];
}): string {
  const title = group.title?.trim();
  if (title) return title;
  return joinNames(group.members.map((m) => m.name)) || "Group chat";
}

export function lastLinePreview(last: GroupLastMessage | null): string {
  if (!last) return "No messages yet";

  const said =
    last.content ||
    (last.media === "photo"
      ? "sent a photo"
      : last.media === "link"
        ? "sent a link"
        : "");
  if (last.speakerName === null) return said;
  return `${last.speakerName}: ${said}`;
}

export function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function startOfDay(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function dayLabel(at: number): string {
  const days = Math.round(
    (startOfDay(Date.now()) - startOfDay(at)) / 86_400_000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return new Date(at).toLocaleDateString([], { weekday: "long" });
  return new Date(at).toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

export function shortWhen(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const days = Math.round(
    (startOfDay(Date.now()) - startOfDay(at)) / 86_400_000,
  );
  if (days === 0) return timeLabel(at);
  if (days === 1) return "Yesterday";
  if (days < 7)
    return new Date(at).toLocaleDateString([], { weekday: "short" });
  return new Date(at).toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

export type MessagePart =
  { isLink: true; href: string } | { isLink: false; value: string };

const URL_REGEX = /(https?:\/\/[^\s]+)/g;

export function messageParts(text: string): MessagePart[] {
  return text
    .split(URL_REGEX)
    .map((part) =>
      /^https?:\/\//.test(part)
        ? { isLink: true, href: part }
        : { isLink: false, value: part },
    );
}

export function displayLink(url: string): string {
  const display = url.replace(/^https?:\/\/(www\.)?/, "");
  return display.length > 36 ? `${display.slice(0, 36)}...` : display;
}

let counter = 0;

export function newClientId(): string {
  counter += 1;
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${counter}`;
}
