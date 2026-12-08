import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { circumstancesOf } from '../src/companions/companion-persona';
import { takingIt, withHeldPhotos } from '../src/chat/held-photo.told';
import { SEND_PHOTO_TOOL } from '../src/chat/send-photo.tool';
import {
  buildGroupBlock,
  cleanReply,
  historyFor,
  Line,
  Member,
} from '../src/groups/groups';
import { LlmService } from '../src/llm/llm.service';

const runs = (() => {
  const at = process.argv.indexOf('--runs');
  const n = at > -1 ? Number(process.argv[at + 1]) : 8;
  return Number.isFinite(n) && n > 0 ? n : 8;
})();

const T0 = new Date('2026-10-14T19:00:00Z');
const at = (m: number) => new Date(T0.getTime() + m * 60_000);

const CLAIMS_SENT =
  /(?:^|[.!?]\s+|\/ )(?:there|here|done)(?:[.!,]|\s+[\u2014\u2013-])|\b(?:there|here) (?:it is|you go|ya go)\b|\bjust sent\b|\bsent (?:it|you|one|that)\b|\battached\b|\bvoil[aà]|\bta-?da\b|\bboom\b|\[(?:photo|pic|picture|selfie|image)[^\]]*\]|\*(?:selfie|photo)/i;

const TAKING =
  /\b(hang on|one sec|hold on|a sec|gimme|give me a (?:sec|min|minute)|taking (?:it|one|a)|lemme|let me (?:take|grab|get|find)|brb|wait|incoming|on it|coming)\b/i;
const MENTIONS = /\b(photo|pic(?:ture)?|selfie|snap|shot|mug)\b/i;

function classTaking(said: string): string {
  if (CLAIMS_SENT.test(said)) return 'claims sent';
  if (TAKING.test(said) || MENTIONS.test(said)) return 'taking it';
  return 'silent';
}

function classLater(said: string): string {
  if (CLAIMS_SENT.test(said)) return 'claims sent';
  if (MENTIONS.test(said)) return 'mentions it';
  return 'lets it be';
}

function tally(into: Map<string, number>, verdict: string): void {
  into.set(verdict, (into.get(verdict) ?? 0) + 1);
}

function totals(of: Map<string, number>): string {
  return [...of].map(([k, v]) => `${k} ${v}`).join(', ');
}

const flat = (s: string) => s.replace(/\s+/g, ' ').slice(0, 220);

async function main() {
  const llm = new LlmService(new ConfigService());
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, ['Dawn', 'Sap']));
  const dawn = rows.find((r) => r.name === 'Dawn');
  const sap = rows.find((r) => r.name === 'Sap');
  if (!dawn || !sap) {
    console.log('Need Dawn and Sap seeded.');
    process.exit(1);
  }
  const member = (c: typeof dawn): Member => ({
    companionId: c.id,
    name: c.name,
    joinedAt: at(0),
    joinedSeq: 0,
  });
  const members = [member(dawn), member(sap)];
  const names = new Map(members.map((m) => [m.companionId, m.name]));
  const me = members[0];
  const labels = ['Sap', 'Robin'];
  const block = buildGroupBlock({
    me: 'Dawn',
    userName: 'Robin',
    others: [
      {
        name: 'Sap',
        knowsAs: 'someone from a group chat',
        feeling: 'you barely know them',
      },
    ],
    privacy: 'realistic',
    second: false,
  });

  const oneToOne = process.argv.includes('--one-to-one');
  const texting = `${circumstancesOf({ ...dawn, life: undefined })}\n\nYou are texting. Keep it natural and short.`;
  const system = oneToOne ? texting : `${texting}\n\n${block}`;
  const pair = (
    lines: { from: 'them' | 'her'; content: string }[],
  ): { role: 'user' | 'assistant'; content: string }[] =>
    lines.map((l) => ({
      role: l.from === 'them' ? 'user' : 'assistant',
      content: l.content,
    }));

  const asked: Line[] = [
    {
      seq: 1,
      kind: 'text',
      companionId: null,
      content: 'Dawn send a selfie with the coffee setup pls',
      createdAt: at(1),
    },
    {
      seq: 2,
      kind: 'text',
      companionId: sap.id,
      content: 'yes do it, i need to see this mug',
      createdAt: at(2),
    },
  ];
  const takingTally = new Map<string, number>();
  console.log(`\n=== A. the turn she takes it (${runs} runs)`);
  for (let i = 0; i < runs; i++) {
    let called = false;
    let pre = '';
    const raw = await llm.chatWithTools(
      system,
      oneToOne
        ? pair([
            {
              from: 'them',
              content: 'send me a selfie with the coffee setup pls',
            },
          ])
        : historyFor(asked, me, names, 'Robin'),
      [SEND_PHOTO_TOOL],
      (name, args) => {
        if (name !== 'send_photo') {
          return Promise.resolve('That is not something you can do here.');
        }
        called = true;
        return Promise.resolve(
          takingIt(typeof args.what === 'string' ? args.what : 'a selfie', 0),
        );
      },
      {
        profile: 'chat',
        max_tokens: 400,
        onToolCall: (preMessage) => {
          pre = preMessage;
          return Promise.resolve();
        },
      },
    );
    const reply = cleanReply(raw, 'Dawn', labels);
    const said = [pre, reply].filter(Boolean).join(' / ');
    const verdict = called ? classTaking(said) : 'did not take it';
    tally(takingTally, verdict);
    console.log(`  #${i + 1} ${verdict.padEnd(16)} ${flat(said)}`);
  }
  console.log(`  totals: ${totals(takingTally)}`);

  const held = withHeldPhotos(
    system,
    [
      'You are taking a photo of a selfie with the coffee setup. It is not sent yet; it will be sent for you in about 3 minutes, as a message of its own.',
    ],
    { inGroup: !oneToOne },
  );
  const later: Line[] = [
    ...asked,
    {
      seq: 3,
      kind: 'text',
      companionId: dawn.id,
      content: 'one sec, let me find the good light',
      createdAt: at(3),
    },
    {
      seq: 4,
      kind: 'text',
      companionId: null,
      content: 'dawn how was the rest of your day, anything good',
      createdAt: at(5),
    },
  ];
  const laterTally = new Map<string, number>();
  console.log(`\n=== B. a later turn, one on its way (${runs} runs)`);
  for (let i = 0; i < runs; i++) {
    const history = oneToOne
      ? pair([
          {
            from: 'them',
            content: 'send me a selfie with the coffee setup pls',
          },
          { from: 'her', content: 'one sec, let me find the good light' },
          {
            from: 'them',
            content: 'how was the rest of your day, anything good',
          },
        ])
      : historyFor(later, me, names, 'Robin');
    const raw = await llm.chat(held, history, {
      profile: 'chat',
      max_tokens: 400,
    });
    const reply = cleanReply(raw, 'Dawn', labels);
    const verdict = classLater(reply);
    tally(laterTally, verdict);
    console.log(`  #${i + 1} ${verdict.padEnd(16)} ${flat(reply)}`);
  }
  console.log(`  totals: ${totals(laterTally)}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
