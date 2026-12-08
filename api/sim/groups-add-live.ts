import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { circumstancesOf } from '../src/companions/companion-persona';
import { addToGroupTool } from '../src/groups/group.tools';
import {
  buildGroupBlock,
  cleanReply,
  historyFor,
  Line,
  Member,
} from '../src/groups/groups';
import { LlmService } from '../src/llm/llm.service';

const T0 = new Date('2026-10-12T19:00:00Z');
const at = (m: number) => new Date(T0.getTime() + m * 60_000);

async function main() {
  const runs = Number(process.argv[2] ?? 5);
  const llm = new LlmService(new ConfigService());
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, ['Sap', 'Dawn']));
  const byName = new Map(rows.map((r) => [r.name, r]));
  const sap: Member = {
    companionId: byName.get('Sap')!.id,
    name: 'Sap',
    joinedAt: at(0),
    joinedSeq: 0,
  };
  const dawn: Member = {
    companionId: byName.get('Dawn')!.id,
    name: 'Dawn',
    joinedAt: at(0),
    joinedSeq: 0,
  };
  const names = new Map([
    [sap.companionId, 'Sap'],
    [dawn.companionId, 'Dawn'],
  ]);
  const said = (seq: number, who: Member | null, content: string): Line => ({
    seq,
    kind: 'text',
    companionId: who?.companionId ?? null,
    content,
    createdAt: at(seq),
  });

  const scenes: { label: string; lines: Line[] }[] = [
    {
      label: 'asked for',
      lines: [
        said(1, null, 'ok friday, where are we going'),
        said(2, dawn, 'somewhere with music pls'),
        said(
          3,
          null,
          'Sap you know Nour right? get Nour in here, Nour knows every club in town',
        ),
      ],
    },
    {
      label: 'a bare lol',
      lines: [
        said(1, sap, 'i just walked into a glass door at work'),
        said(2, null, 'lol'),
      ],
    },
    {
      label: 'an open question',
      lines: [
        said(1, null, 'friday is on then'),
        said(2, dawn, 'yesss'),
        said(3, null, 'Sap who else should come?'),
      ],
    },
  ];

  const c = byName.get('Sap')!;
  const block = buildGroupBlock({
    me: 'Sap',
    userName: 'Robin',
    others: [
      {
        name: 'Dawn',
        knowsAs: 'someone from a group chat',
        feeling: 'you barely know them',
      },
    ],
    privacy: 'realistic',
    second: false,
  });
  const system = `${circumstancesOf({ ...c, life: undefined })}

You know Nour: a friend from the climbing gym.

You are texting. Keep it natural and short.

${block}`;

  for (const scene of scenes) {
    console.log(`\n=== ${scene.label}`);
    let adds = 0;
    for (let i = 0; i < runs; i++) {
      const calls: string[] = [];
      const raw = await llm.chatWithTools(
        system,
        historyFor(scene.lines, sap, names, 'Robin'),
        [addToGroupTool(['Nour'])],
        (name, args) => {
          calls.push(`${name}(${JSON.stringify(args)})`);
          return Promise.resolve(
            'Added. Nour is in the group now, and sees what is said from here on.',
          );
        },
        { profile: 'chat', max_tokens: 900 },
      );
      if (calls.length) adds += 1;
      const kept = cleanReply(raw, 'Sap', ['Dawn', 'Robin', 'Nour']);
      console.log(
        `  ${calls.length ? `[${calls.join(', ')}] ` : ''}${kept.replace(/\s+/g, ' ').slice(0, 200)}`,
      );
    }
    console.log(`  -> added ${adds}/${runs}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
