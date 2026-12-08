import { adoptedBy, type LocalMessage } from "../chat/pending.ts";
import type { MediaAttachment } from "../chat/media.ts";
import type {
  GroupMessage,
  GroupReceipt,
  GroupSpeaker,
} from "../types/group.ts";

export type LineStatus = "sending" | "sent" | "failed";

export type Line = {

  id: string;

  seq?: number;
  kind: "text" | "system";

  speaker: GroupSpeaker | null;
  text: string;

  attachments?: MediaAttachment[];
  at: number;
  status?: LineStatus;

  retryable?: boolean;

  delivered?: boolean;
};

export const RUN_WINDOW_MS = 5 * 60 * 1000;

export function isUserLine(line: { kind: string; speaker: unknown }): boolean {
  return line.kind === "text" && line.speaker === null;
}

export function toLine(message: GroupMessage): Line {
  const at = Date.parse(message.createdAt);
  return {
    id: message.id,
    seq: message.seq,
    kind: message.kind === "system" ? "system" : "text",
    speaker: message.speaker ?? null,
    text: message.content,
    attachments: message.attachments ?? [],
    at: Number.isNaN(at) ? Date.now() : at,
    status: "sent",
  };
}

export function highestSeq(
  items: readonly { seq?: number }[],
  floor = 0,
): number {
  return items.reduce(
    (highest, item) => Math.max(highest, item.seq ?? 0),
    floor,
  );
}

function asLocal(line: Line): LocalMessage {
  return {
    id: line.id,
    seq: line.seq,
    from: isUserLine(line) ? "user" : "companion",
    text: line.text,
    status: line.status,
  };
}

function insertBySeq(lines: Line[], line: Line): Line[] {
  const seq = line.seq ?? Number.POSITIVE_INFINITY;
  const index = lines.findIndex((l) => l.seq !== undefined && l.seq > seq);
  if (index === -1) return [...lines, line];
  return [...lines.slice(0, index), line, ...lines.slice(index)];
}

export function mergeLines(
  lines: readonly Line[],
  incoming: readonly GroupMessage[],
): Line[] {
  const recovered = new Set(incoming.map((m) => m.seq));

  let out = lines.map((l) =>
    l.seq !== undefined && recovered.has(l.seq) && l.status === "failed"
      ? { ...l, status: "sent" as const, delivered: true, retryable: false }
      : l,
  );

  const have = new Set(
    out.map((l) => l.seq).filter((s): s is number => s !== undefined),
  );
  const fresh = [...incoming].sort((a, b) => a.seq - b.seq);

  for (const message of fresh) {
    if (have.has(message.seq)) continue;
    have.add(message.seq);

    const adopt = adoptedBy(out.map(asLocal), {
      seq: message.seq,
      role: isUserLine(message) ? "user" : "assistant",
      content: message.content,
    });
    if (adopt !== null) {
      out = out.map((l) =>
        l.id === adopt
          ? {
              ...l,
              seq: message.seq,
              status: "sent" as const,
              delivered: true,
              retryable: false,
            }
          : l,
      );
      continue;
    }

    out = insertBySeq(out, toLine(message));
  }

  return out;
}

export function acknowledgeLine(
  lines: readonly Line[],
  receipt: GroupReceipt,
): Line[] {

  const ownId = receipt.clientMessageId;
  if (!lines.some((l) => l.id === ownId)) return lines.slice();
  const at = Date.parse(receipt.at);
  return lines
    .filter((l) => l.id === ownId || l.seq !== receipt.seq)
    .map((l) =>
      l.id === ownId
        ? {
            ...l,
            seq: receipt.seq,
            delivered: true,
            status: "sent" as const,
            retryable: undefined,
            at: Number.isNaN(at) ? l.at : at,
          }
        : l,
    );
}

export type Row =
  | { kind: "divider"; key: string; label: string }
  | { kind: "system"; key: string; line: Line }
  | {
      kind: "text";
      key: string;
      line: Line;
      startsRun: boolean;
      endsRun: boolean;
    };

export function speakerKey(line: Line): string {
  if (line.kind === "system") return "system";
  return line.speaker ? `c:${line.speaker.companionId}` : "user";
}

export function sameDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

function sameRun(a: Line, b: Line): boolean {
  return (
    a.kind === "text" &&
    b.kind === "text" &&
    speakerKey(a) === speakerKey(b) &&
    sameDay(a.at, b.at) &&
    Math.abs(b.at - a.at) <= RUN_WINDOW_MS
  );
}

export function buildRows(
  lines: readonly Line[],
  dayLabel: (at: number) => string,
): Row[] {
  const out: Row[] = [];
  lines.forEach((line, i) => {
    const prev = i > 0 ? lines[i - 1] : null;
    const next = i < lines.length - 1 ? lines[i + 1] : null;

    if (!prev || !sameDay(prev.at, line.at)) {
      out.push({
        kind: "divider",
        key: `d-${line.id}`,
        label: dayLabel(line.at),
      });
    }

    if (line.kind === "system") {
      out.push({ kind: "system", key: `s-${line.id}`, line });
      return;
    }

    out.push({
      kind: "text",
      key: `m-${line.id}`,
      line,
      startsRun: !prev || !sameRun(prev, line),
      endsRun: !next || !sameRun(line, next),
    });
  });
  return out;
}
