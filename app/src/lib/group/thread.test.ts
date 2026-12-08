import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  acknowledgeLine,
  buildRows,
  highestSeq,
  mergeLines,
  toLine,
  type Line,
} from "./thread.ts";
import type { GroupMessage } from "../types/group.ts";

const sap = { companionId: "sap", name: "Sap", imageUrl: "/sap.png" };
const dawn = { companionId: "dawn", name: "Dawn", imageUrl: "/dawn.png" };

function msg(
  seq: number,
  speaker: GroupMessage["speaker"],
  content: string,
  kind: GroupMessage["kind"] = "text",
): GroupMessage {
  return {
    id: `id-${seq}`,
    seq,
    kind,
    speaker,
    content,
    createdAt: new Date(2026, 9, 12, 12, 0, seq).toISOString(),
  };
}

function local(
  id: string,
  text: string,
  status: Line["status"] = "sending",
): Line {
  return {
    id,
    kind: "text",
    speaker: null,
    text,
    at: new Date(2026, 9, 12, 12, 1).getTime(),
    status,
  };
}

test("a seq already on screen is never shown twice", () => {
  const lines = [toLine(msg(1, sap, "hey")), toLine(msg(2, dawn, "hi"))];
  const merged = mergeLines(lines, [
    msg(2, dawn, "hi"),
    msg(3, sap, "what's up"),
  ]);
  assert.deepEqual(
    merged.map((l) => l.seq),
    [1, 2, 3],
  );
});

test("the same words twice are two lines", () => {
  const merged = mergeLines([], [msg(1, sap, "yeah"), msg(2, sap, "yeah")]);
  assert.equal(merged.length, 2);
});

test("a late catch-up lands in seq order, not under what arrived live", () => {
  const live = mergeLines([toLine(msg(1, sap, "a"))], [msg(4, dawn, "d")]);
  const caught = mergeLines(live, [
    msg(2, sap, "b"),
    msg(3, dawn, "c"),
    msg(4, dawn, "d"),
  ]);
  assert.deepEqual(
    caught.map((l) => l.seq),
    [1, 2, 3, 4],
  );
});

test("a failed line the server did save is adopted, not duplicated", () => {
  const lines = [
    toLine(msg(1, sap, "hey")),
    local("c1", "hello both", "failed"),
  ];
  const merged = mergeLines(lines, [msg(2, null, "hello both")]);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].id, "c1");
  assert.equal(merged[1].seq, 2);
  assert.equal(merged[1].status, "sent");
  assert.equal(merged[1].retryable, false);
});

test("a companion saying the user's words is not adopted", () => {
  const lines = [local("c1", "same", "failed")];
  const merged = mergeLines(lines, [msg(5, sap, "same")]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].status, "failed");
});

test("a receipt gives the bubble its seq and drops a copy that beat it", () => {
  const lines = [local("c1", "hi all"), toLine(msg(7, null, "hi all"))];
  const acked = acknowledgeLine(lines, {
    seq: 7,
    clientMessageId: "c1",
    at: new Date().toISOString(),
  });
  assert.equal(acked.length, 1);
  assert.equal(acked[0].id, "c1");
  assert.equal(acked[0].seq, 7);
  assert.equal(acked[0].delivered, true);
});

test("a receipt for a bubble this page does not have changes nothing", () => {
  const lines = [toLine(msg(1, sap, "hey"))];
  const acked = acknowledgeLine(lines, {
    seq: 9,
    clientMessageId: "elsewhere",
    at: "",
  });
  assert.deepEqual(acked, lines);
});

test("runs group by speaker, not by companion versus user", () => {
  const lines = mergeLines(
    [],
    [
      msg(1, sap, "a"),
      msg(2, sap, "b"),
      msg(3, dawn, "c"),
      msg(4, null, "Sap added Dawn", "system"),
      msg(5, dawn, "d"),
      msg(6, null, "me"),
    ],
  );
  const rows = buildRows(lines, () => "Today").filter(
    (r) => r.kind !== "divider",
  );
  assert.deepEqual(
    rows.map((r) =>
      r.kind === "text"
        ? `${r.line.text}:${r.startsRun ? "S" : "-"}${r.endsRun ? "E" : "-"}`
        : `sys:${r.line.text}`,
    ),
    ["a:S-", "b:-E", "c:SE", "sys:Sap added Dawn", "d:SE", "me:SE"],
  );
});

test("highestSeq ignores lines still sending", () => {
  assert.equal(highestSeq([{ seq: 3 }, {}, { seq: 9 }]), 9);
  assert.equal(highestSeq([]), 0);
});

test('a line carries what rode on it, and nothing when nothing did', () => {
  const base: GroupMessage = {
    id: 'm1',
    seq: 4,
    kind: 'text',
    speaker: { companionId: 'd', name: 'Dawn', imageUrl: '' },
    content: '',
    createdAt: '2026-10-13T12:00:00.000Z',
  };
  assert.deepEqual(toLine(base).attachments, []);
  const link = {
    kind: 'link' as const,
    url: 'https://youtu.be/x',
    name: 'Weightless',
    size: 0,
    isImage: false,
    isVideo: false,
    title: 'Weightless',
    provider: 'youtube' as const,
    embedId: 'x',
  };
  assert.deepEqual(toLine({ ...base, attachments: [link] }).attachments, [link]);
});
