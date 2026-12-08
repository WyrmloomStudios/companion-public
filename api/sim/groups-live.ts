import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { circumstancesOf } from '../src/companions/companion-persona';
import {
  buildDirectorPrompt,
  buildGroupBlock,
  cleanReply,
  historyFor,
  Line,
  Member,
  toDirected,
  ONLY_YOURS,
  wroteTheRoom,
} from '../src/groups/groups';
import { LlmService } from '../src/llm/llm.service';

const T0 = new Date('2026-10-12T19:00:00Z');
const at = (m: number) => new Date(T0.getTime() + m * 60_000);

async function main() {
  const runs = Number(process.argv[2] ?? 3);
  const llm = new LlmService(new ConfigService());
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, ['Sap', 'Dawn', 'Blue']));
  const byName = new Map(rows.map((r) => [r.name, r]));
  const member = (name: string): Member => ({
    companionId: byName.get(name)!.id,
    name,
    joinedAt: at(0),
    joinedSeq: 0,
  });
  const members = ['Sap', 'Dawn', 'Blue'].map(member);
  const names = new Map(members.map((m) => [m.companionId, m.name]));
  const about = (name: string) => {
    const c = byName.get(name)!;
    return c.persona?.identity ?? c.whoIs.split(/(?<=\.)\s/)[0].slice(0, 160);
  };

  const scenes: { label: string; lines: Line[] }[] = [
    {
      label: 'a question for the group',
      lines: [
        {
          seq: 1,
          kind: 'text',
          companionId: null,
          content: 'ok who is up for a movie night friday',
          createdAt: at(1),
        },
      ],
    },
    {
      label: 'a line about work, after Dawn spoke',
      lines: [
        {
          seq: 1,
          kind: 'text',
          companionId: null,
          content: 'long day huh',
          createdAt: at(1),
        },
        {
          seq: 2,
          kind: 'text',
          companionId: byName.get('Dawn')!.id,
          content: 'twelve hours on the floor, i am dead',
          createdAt: at(2),
        },
        {
          seq: 3,
          kind: 'text',
          companionId: null,
          content: 'that sounds brutal, what happened?',
          createdAt: at(3),
        },
      ],
    },
    {
      label: 'a bare lol',
      lines: [
        {
          seq: 1,
          kind: 'text',
          companionId: byName.get('Sap')!.id,
          content: 'i just tripped over my own skis in the parking lot',
          createdAt: at(1),
        },
        {
          seq: 2,
          kind: 'text',
          companionId: null,
          content: 'lol',
          createdAt: at(2),
        },
      ],
    },
  ];

  for (const scene of scenes) {
    console.log(`\n=== ${scene.label}`);
    const transcript = scene.lines.map(
      (l) =>
        `${l.companionId ? names.get(l.companionId) : 'Robin'}: ${l.content}`,
    );
    for (let i = 0; i < runs; i++) {
      const raw = await llm.chat(
        '',
        [
          {
            role: 'user',
            content: buildDirectorPrompt({
              members: members.map((m) => ({
                name: m.name,
                about: about(m.name),
                recent: 0,
              })),
              transcript,
              userName: 'Robin',
            }),
          },
        ],
        {
          temperature: 0.4,
          max_tokens: 200,
          profile: 'appraisal',
          structured: true,
        },
      );
      const picked = toDirected(raw, members);
      console.log(
        `  director: ${picked ? picked.map((m) => m.name).join(', ') || '(nobody)' : `UNREADABLE ${raw.slice(0, 120)}`}`,
      );
    }

    for (const me of members) {
      const c = byName.get(me.name)!;
      const block = buildGroupBlock({
        me: me.name,
        userName: 'Robin',
        others: members
          .filter((m) => m !== me)
          .map((m) => ({
            name: m.name,
            knowsAs: 'someone from a group chat',
            feeling: 'you barely know them',
          })),
        privacy: 'realistic',
        second: false,
      });
      const system = `${circumstancesOf({ ...c, life: undefined })}\n\nYou are texting. Keep it natural and short.\n\n${block}`;
      const history = historyFor(scene.lines, me, names, 'Robin');
      const raw = await llm.chat(system, history, {
        profile: 'chat',
        max_tokens: 400,
      });
      let kept = cleanReply(raw, me.name, [
        ...members.filter((m) => m !== me).map((m) => m.name),
        'Robin',
      ]);
      let retried = '';
      if (wroteTheRoom(raw, kept)) {
        const again = await llm.chat(
          `${system}

${ONLY_YOURS}`,
          history,
          {
            profile: 'chat',
            max_tokens: 400,
          },
        );
        kept = cleanReply(again, me.name, [
          ...members.filter((m) => m !== me).map((m) => m.name),
          'Robin',
        ]);
        retried = ' [asked again]';
      }
      const flag =
        raw.trim() !== kept
          ? ` [cleaned from: ${raw.replace(/\s+/g, ' ').slice(0, 160)}]`
          : '';
      console.log(
        `  ${me.name}${retried || flag}: ${kept.replace(/\s+/g, ' ').slice(0, 220)}`,
      );
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
