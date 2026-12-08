import { asOneOf, asRecord } from '../common/untrusted';
import { ConcernEventKind } from './concern.engine';
import { inOwnVoice } from './concern.generate';

const KINDS = [
  'progress',
  'setback',
  'blocked',
  'unblocked',
  'deadline_near',
  'achieved',
  'failed',
] as const;

export type ConcernStatus =
  | 'open'
  | 'progressing'
  | 'blocked'
  | 'achieved'
  | 'failed';

const STATUS_AFTER: Record<ConcernEventKind, ConcernStatus | null> = {
  progress: 'progressing',
  unblocked: 'progressing',
  blocked: 'blocked',
  achieved: 'achieved',
  failed: 'failed',

  setback: null,
  deadline_near: null,
  promise_kept: null,
  promise_broken: null,
};

export interface ConcernMovement {
  kind: ConcernEventKind;

  description: string;

  statusAfter: ConcernStatus | null;
}

export function toMovement(
  value: unknown,
  companionName?: string,
): ConcernMovement | null {
  const record = asRecord(value);
  if (!record) return null;

  const kind = asOneOf(record.kind, KINDS);
  if (!kind) return null;

  const raw = record.description;
  if (typeof raw !== 'string') return null;

  const description = raw.trim();
  if (!description || description.length > 300) return null;

  if (!inOwnVoice(description, companionName)) return null;

  return { kind, description, statusAfter: STATUS_AFTER[kind] };
}

export interface ProgressPromptInput {
  companionName: string;

  concern: string;
  status: string;
  obstacle: string | null;

  recentEvents: string[];
}

export function buildProgressPrompt(input: ProgressPromptInput): string {
  const events = input.recentEvents.map((e) => `- ${e}`).join('\n');

  return `${input.companionName} is trying to do this:

  ${input.concern}
  status: ${input.status}${input.obstacle ? `\n  in the way: ${input.obstacle}` : ''}

This is what has actually happened to ${input.companionName} in the last few days:

${events}

Did any of it move that specific thing? Most days the answer is no, and no is a perfectly good answer — say so rather than inventing something.

If something did move it, reply with JSON only:
{
  "kind": "progress" | "setback" | "blocked" | "unblocked" | "deadline_near" | "achieved" | "failed",
  "description": "what happened, in MY OWN WORDS, first person — \\"Priya finally came back and the headcount is frozen\\", never \\"their manager rejected it\\""
}

If nothing moved it, reply with exactly: {"kind": "none"}`;
}
