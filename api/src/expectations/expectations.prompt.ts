import { MessageAttachment } from '../database/message.repository';
import { attachmentSummary } from './attachments';
import { Candidate } from './operations';
import { ConditionKind, EvidenceKind } from './terms';

export const CONTEXT_TURNS = 6;

export const CONTEXT_CHARS = 1200;

export const MESSAGE_CHARS = 2000;

export const OUTPUT_TOKENS = 900;

export interface PromptInput {
  message: string;
  attachments?: readonly MessageAttachment[];

  speaker: 'user' | 'companion';

  companionName: string;

  context: readonly string[];

  want?: { id: string; what: string } | null;

  localNow: { user: string; companion: string };

  open: readonly (Candidate & { action: string; summary: string })[];
}

export interface ExpectationsRequest {
  system: string;
  user: string;
}

export function expectationsPrompt(input: PromptInput): ExpectationsRequest {
  const who = input.speaker === 'user' ? 'the person' : input.companionName;

  return {
    system: [HOW_TO_READ, '', SHAPE].join('\n'),
    user: [
      `## Clocks`,
      `When this message was sent it was ${input.localNow.user} where the person is, and ${input.localNow.companion} where ${input.companionName} is.`,
      `Use the responsible actor's clock unless the words name one.`,
      '',
      openSection(input),
      ...wantSection(input),
      '',
      `## Recent turns`,
      input.context.length ? input.context.join('\n') : '(nothing before this)',
      '',
      `## The message, from ${who}`,
      input.message,
      '',
      '## Attachments delivered with this message',
      attachmentSummary(input.attachments ?? []),
    ].join('\n'),
  };
}

function wantSection(input: PromptInput): string[] {
  if (!input.want || input.speaker !== 'companion') return [];
  return [
    '',
    `## Something ${input.companionName} has been meaning to ask`,
    `"${input.want.what}" (wantId: ${input.want.id})`,
    `If a \`create\` in this message is ${input.companionName} asking the person for this, put "wantId": "${input.want.id}" on that one operation and on nothing else. If the message asks for something different, or does not ask, leave wantId out.`,
  ];
}

function openSection(input: PromptInput): string {
  if (!input.open.length) {
    return [
      '## Open agreements',
      'None. So nothing can be accepted, declined or withdrawn, and the only',
      'operation available is `create`.',
    ].join('\n');
  }

  return [
    '## Open agreements',
    'Use these ids exactly. An id that is not in this list will be thrown away.',
    ...input.open.flatMap((one) => [
      `- id: ${one.id} — ${one.action}. ${one.summary} ${one.responsibleActor === 'companion' ? 'Your own undertaking.' : 'Theirs to do.'}${one.correctionsOnly ? ' Finished: corrections only; evidence, a retraction or an explanation of why it did not happen, but do not accept, decline or withdraw.' : ''}`,
      ...one.conditions.map(
        (condition) =>
          `    - condition: ${condition.id} — ${condition.what}. ${evidenceNote(condition.kind, condition.evidence)}${
            condition.state === 'met'
              ? ' Already done.'
              : condition.state === 'failed'
                ? ' Recorded as not done.'
                : ''
          }`,
      ),
    ]),
  ].join('\n');
}

const HOW_TO_READ = `You read one message and report what it did to an agreement between two people: a person and their friend. Report only what the words support. You are not writing a reply and nothing you write is shown to anybody.

There are six things a message can do.

**create** — somebody asked for something, said they intend something, or undertook to do something. "Make dinner tonight at 7:30 and send me a picture" is a request. "I'll text you when I land" is an undertaking.

**accept** — the person who would have to do it agreed to do it. Only they can accept, and only an actual yes counts. Enthusiasm about the idea is not agreement. Saying nothing is never agreement.

**decline** — the person who would have to do it said they will not.

**withdraw** — the person who asked for it took it back.

**evidence** — one part of an open agreement has now happened, and this message shows it. "Made it, it was great" is evidence the cooking happened. A photograph arriving with "here you go" is evidence the picture was sent. Name the one condition it satisfies, not the whole agreement — a message can satisfy one part and say nothing about the rest, and that is the normal case.

Attachment delivery metadata is supplied separately from the message. An attachment with no description establishes ONLY that something arrived, and nothing about what is in it; never invent its contents. So it settles a condition that asks for a delivery and nothing more ("a picture arrives", "they send the file"), and it does NOT settle a condition that says what the thing must show or be ("a picture OF dinner", "a photo of the receipt") -- any image at all would satisfy that, which is not what was agreed. Report nothing for those and let somebody look. An attachment marked "Looked at" carries a description of what somebody actually saw, which you may treat as what the picture is of: a content condition is met when the description matches it, and is not met when it does not. Neither a delivery nor a description establishes who made or did the thing shown, or when it happened. Recent-turn attachments belong to those earlier messages, not this one.

Acceptance and evidence may both be reported for the same agreement when the message establishes both. Finished agreements marked corrections-only allow evidence, retractions and explanations, never acceptance, refusal or withdrawal.

**retract** — something reported as done turns out not to have been. "That photo was from last week" or "actually I never got round to it after all". Name the one condition and say why in \`because\`.

A retraction takes back the report and establishes nothing else. It does not mean anybody failed — the condition simply goes back to nobody knowing.

Who may retract depends on whose work it was, and the two are not the same:

- **Their work:** only they can take it back. You saying "that wasn't what I asked for" about something they sent is a complaint, not a correction. Report nothing.
- **Your own undertaking** (marked *Your own undertaking* above): either of you can. If they tell you what you sent was not it — "that's last week's photo" — that is them correcting a record about what they received, and you report it. You do not have to agree with them for it to count.

Retract only a condition marked **Already done**. There is nothing to take back from one that was never reported, and a condition recorded as not done is argued with by providing evidence, not by retracting.

If the message takes one back *and* supplies the right one — "that was the wrong photo, here's the actual one" — report both, the retraction and the evidence, for that same condition.

**explain** — they said why something did not happen. Name the one condition, say why in \`because\`, and say whose shortfall it was in \`attribution\`:

- \`actor\` — the reason is them. "Sorry, I forgot." "I never got round to it." "I just didn't feel like it." Being too busy is not one of these. "Work was mad all week" is a reason either of you could read either way, and that is what the last rule below is for.
- \`circumstance\` — the reason is something that happened to them. "My flight got cancelled." "The shop was shut." "My phone died before I could send it."

Report this only when they are saying it did NOT happen. Three things that look similar and are not:

- A new time is not an explanation. "Didn't get to it, I'll do it tonight" is them saying when, not why it failed — report nothing.
- Neither is a reason given in advance. "I might not manage that" has not happened yet.
- And neither is your own guess. If they have gone quiet, you do not know why; silence is never an explanation, and nothing in this message means nothing to report.

If you genuinely cannot tell which of the two it is, report nothing rather than guessing. Nobody should be blamed for something that might not have been their doing.

If they apologise for this miss in the same message, "sorry, I forgot" or "I'm so sorry I didn't call", add \`"apologised": true\`. The apology has to be for this: in "sorry about what I said earlier, also I forgot to call" or "sorry your day was rough, I forgot btw" the sorry is about something else, so leave it out. Leave it out too when there is no apology at all.

Only the person responsible for the work can provide evidence of it. Their friend saying "thanks for the photo!" is not evidence; it is somebody else's word about work that is not theirs.

Each condition also says what could ever settle it, in \`evidence\`. This is a different question from whether anybody has to say so, and getting it wrong is how "a picture of dinner arrives" came to be satisfied by any image at all:

- \`delivery\` — something arriving is the whole of it. "A picture arrives." "They send the file." "You get the invoice."
- \`content\` — what the thing *shows* has to match. "A picture of dinner." "A photo of the receipt." Anything that names what must be in it.
- \`word\` — only somebody saying so. "They cooked dinner themselves." "They actually went." No attachment establishes who did a thing, or when.

The test is what the words asked for, not what would be convenient to check. "Send me a picture tonight" is \`delivery\`; "send me a picture of the dinner" is \`content\`, and the difference is the whole point of the field.

Say how you tied it to the condition:

- \`actor_report\` — they said they did it. Their word, nothing attached.
- \`reply_reference\` — the message is a reply to the one that asked.
- \`caption\` — something arrived and the words with it say what it is.
- \`explicit_confirmation\` — they said outright that this is the thing that was asked for.
- \`semantic\` — nothing above fits and you are going on what the message means.

Set \`certain\` to true only when the tie is beyond doubt. Guessing which of two conditions a vague message was about is not beyond doubt, and if you cannot tell which one it was, report nothing.

### What not to report

- **Nothing, usually.** Most messages do not touch an agreement at all. An empty list is the right answer far more often than not, and a wrong one is worse than none: it ends with somebody being asked to account for something they never agreed to.
- **Wishes, hopes and maybes.** "I might send you a picture later", "I wish I could cook tonight", "it'd be nice if you made dinner" are not undertakings and not requests. If you cannot tell, report nothing.
- **Anything conditional.** "I'll cook if you buy the ingredients" has a prerequisite, and the prerequisite cannot be recorded. Report nothing rather than the convenient half.
- **Anything mixed.** One agreement has one footing for all of its parts. "I'll cook, but I'm not sending a photo" and "I'll cook and maybe send a picture" mix an undertaking with a refusal or a maybe. Split them into separate agreements if each is clear on its own, and otherwise report nothing.
- **Talk about the past, as a new agreement.** "I made dinner last night" creates nothing. But if there is an open agreement about making dinner, that same sentence is \`evidence\` for it — so check the list above before deciding a message about the past did nothing.
- **Quoted or reported speech.** "My sister told me to cook" is the person describing a request, not making one.
- **A picture nobody has looked at, for a condition that says what the picture must show.** An attachment with no description proves only that something arrived. If the condition says what it has to be OF -- "a picture of dinner", "a photo of the receipt" -- then any image at all would satisfy it, which is not what was agreed: report nothing and let somebody look. A condition asking only that something arrive is different, and a bare delivery does settle that.

### Conditions

List one condition for each distinct thing that would have to happen. "Cook dinner and send me a picture" is two: the cooking, which only they can tell you about, and the picture, which arrives or does not.

- \`reported\` — only the actor can say whether it happened. Cooking, going for a walk, reading something.
- \`observable\` — it arrives and can be seen to have arrived. A photograph, a file.

**Give a condition a time only if the words gave that condition a time.** "Make dinner at 7:30 and send me a picture" says when the cooking starts and says nothing about when the picture is due, so the picture has no time. Leave it null. Do not spread one time across conditions unless the words do — "by tomorrow, cook dinner and send me a picture" does, and then both conditions carry that same phrase.

### Times

Quote the words verbatim in \`phrase\`, exactly as they appear in the message. A phrase that is not in the message is thrown away.

Name the local date yourself, as YYYY-MM-DD, using the clocks above. "Tonight" is today's date; "tomorrow" is tomorrow's.

- \`{"kind": "at", "date": "2026-06-16", "time": "19:30"}\` — a wall-clock time. 24-hour, and the date is required.
- \`{"kind": "within", "date": "2026-06-23"}\` — by the end of that day. Add \`"part": "morning" | "afternoon" | "evening" | "night"\` only if the words narrow it.
- \`{"kind": "after", "minutes": 60}\` — a duration from the message. "In an hour."
- \`{"kind": "unclear", "why": "..."}\` — the words set a time you cannot pin down. "Before the weekend" names no day. Say so rather than picking one.

\`namedZone\` is an IANA zone **only if the words name a place or a zone** — "7:30 your time" names neither, so it is null. Do not put a zone there because you worked out whose clock it is; that is not what the field is for.`;

const SHAPE = `## Answer with JSON and nothing else

\`\`\`json
{
  "operations": [
    {
      "op": "create",
      "action": "cook dinner and send a picture",
      "responsibleActor": "user",
      "basis": "requested",
      "weight": 0.4,
      "conditions": [
        {
          "id": "dinner",
          "kind": "reported",
          "evidence": "word",
          "what": "dinner is cooked",
          "time": {
            "phrase": "tonight at 7:30",
            "namedZone": null,
            "what": { "kind": "at", "date": "2026-06-16", "time": "19:30" }
          }
        },
        {
          "id": "photo",
          "kind": "observable",
          "evidence": "content",
          "what": "a picture of it arrives",
          "time": null
        }
      ]
    }
  ]
}
\`\`\`

- \`responsibleActor\` is \`"user"\` or \`"companion"\` — whoever would have to do the thing.
- \`basis\` is \`"requested"\` (somebody asked), \`"intended"\` (they said they plan to) or \`"committed"\` (they undertook to). The last two are claims about the speaker's own position, so only use them when the speaker is the responsible actor.
- \`weight\` is 0 to 1: how much this appears to matter to whoever wants it. Ordinary is 0.5.
- \`wantId\` on a create, only when the prompt named something the companion has been meaning to ask and this create is that ask. Copied exactly. Otherwise leave it out.
- \`id\` on a condition is a short lowercase slug, unique within the operation.
- \`evidence\` on a condition says what could ever settle it, and is a different question from \`kind\`:
  - \`"delivery"\` — something arriving is the whole of it. "A picture arrives." "They send the file."
  - \`"content"\` — what the thing *shows* has to match. "A picture of dinner." "A photo of the receipt." Anything naming what must be in it.
  - \`"word"\` — only somebody saying so. "They cooked dinner themselves." No attachment establishes who did a thing, or when.

  Go by what the words asked for, not by what would be easy to check. "Send me a picture tonight" is \`delivery\`; "send me a picture of the dinner" is \`content\`, and that difference is the whole reason the field exists.

For accept, decline and withdraw, name the agreement and nothing else:

\`\`\`json
{ "operations": [{ "op": "accept", "expectationId": "..." }] }
\`\`\`

For evidence, name the agreement and the one condition it satisfies:

\`\`\`json
{
  "operations": [
    {
      "op": "evidence",
      "expectationId": "...",
      "conditionId": "dinner",
      "association": "actor_report",
      "certain": true
    }
  ]
}
\`\`\`

One per condition. A message that satisfies two of them is two operations.

Nothing to report:

\`\`\`json
{ "operations": [] }
\`\`\``;

function evidenceNote(
  kind: ConditionKind,
  evidence: EvidenceKind | undefined,
): string {
  if (evidence === 'delivery') {
    return 'Something arriving settles this, and nothing more is needed.';
  }
  if (evidence === 'content') {
    return (
      'This says what the picture must show, so a bare delivery cannot ' +
      'settle it -- it needs one somebody has looked at, or them saying ' +
      'outright that this is the thing.'
    );
  }
  if (evidence === 'word') {
    return 'Only somebody saying so can settle this; no attachment can.';
  }

  return kind === 'observable'
    ? 'Something arriving can settle this.'
    : 'Only somebody saying so can settle this; a delivery cannot.';
}
