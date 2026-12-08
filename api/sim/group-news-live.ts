import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../db/schema';
import { groupMessages, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { DB_TOKEN } from '../src/database/database.tokens';
import {
  blockedFromNews,
  decideGroupNews,
  groupBlockedBy,
  GroupNewsInput,
  newsGoesTo,
} from '../src/groups/group-news';
import { GroupNewsService } from '../src/groups/group-news.service';
import { GroupsRepository } from '../src/groups/groups.repository';

const args = process.argv.slice(2);
const flag = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const drop = args.includes('--drop');

const ahead = Number(flag('ahead') ?? 0);
const onlyEmail = flag('user') ?? 'dev@example.com';

const hours = (ms: number | null) =>
  ms === null ? 'never' : `${(ms / 3_600_000).toFixed(1)}h ago`;

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: new Logger(),
  });
  try {
    const db = app.get<NodePgDatabase<typeof schema>>(DB_TOKEN);
    const news = app.get(GroupNewsService);
    const groups = app.get(GroupsRepository);
    const inner = news as unknown as {
      gather(
        pair: {
          userId: string;
          companionId: string;
          companionName: string;
          timezone: string;
        },
        now: Date,
      ): Promise<GroupNewsInput>;
      userLastDmAt(userId: string, companionId: string): Promise<Date | null>;
    };

    const [who] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, onlyEmail));
    if (!who) throw new Error(`no account ${onlyEmail}`);
    news.clock = () => new Date(Date.now() + ahead * 3_600_000);
    const now = news.clock();
    if (ahead) console.log(`(as if ${ahead}h from now)`);
    const pairs = (await groups.pairsInGroups()).filter(
      (p) => p.userId === who.id,
    );
    console.log(`\n${pairs.length} companion(s) in groups with ${onlyEmail}\n`);

    for (const pair of pairs) {
      const [dmAt, groupAt] = await Promise.all([
        inner.userLastDmAt(pair.userId, pair.companionId),
        groups.userLastTextWith(pair.userId, pair.companionId),
      ]);
      const where = newsGoesTo(dmAt, groupAt);
      const input = await inner.gather(pair, now);
      const blocked = blockedFromNews(input);
      const would = decideGroupNews(input, () => 0);
      console.log(`== ${pair.companionName}`);
      console.log(
        `   news goes: ${where}  (user wrote to her ${hours(dmAt ? now.getTime() - dmAt.getTime() : null)}, in a group ${hours(groupAt ? now.getTime() - groupAt.getTime() : null)})`,
      );
      console.log(
        `   her day untold: ${input.untold.map((e) => `${e.activity} (${e.emotionalWeight})`).join('; ') || 'nothing'}; life: ${input.untoldLife.map((c) => c.what).join('; ') || 'nothing'}`,
      );
      console.log(
        `   hour ${input.companionHour} (theirs ${input.hourForThem}), resting ${String(input.companionIsResting)}, muted ${String(input.muted)}, last reached out ${hours(input.sinceLastInitiationMs)}`,
      );
      console.log(
        `   ${blocked ? `blocked: ${blocked}` : would ? `would drop: ${would.reason} -- ${would.because}` : 'nothing worth a message'}`,
      );
      const standings = await groups.standingsOf(
        pair.userId,
        pair.companionId,
        now,
      );
      for (const g of standings) {
        const why = groupBlockedBy(g);
        console.log(
          `   group ${g.groupId.slice(0, 8)}: last line ${hours(g.sinceLastLineMs)}, user wrote ${hours(g.sinceUserWroteMs)}, news ${hours(g.sinceNewsMs)} -> ${why ?? 'open'}`,
        );
      }
    }

    if (drop) {
      news.roll = () => () => 0;
      console.log('\n-- dropping, roll forced to yes --');
      const sent = await news.sweep(news.clock());
      console.log(`sent: ${sent}`);
      if (sent) {
        await new Promise((r) => setTimeout(r, 45_000));
        for (const pair of pairs) {
          for (const g of await groups.standingsOf(
            pair.userId,
            pair.companionId,
            new Date(),
          )) {
            const rows = await db
              .select({
                content: groupMessages.content,
                companionId: groupMessages.companionId,
                kind: groupMessages.kind,
              })
              .from(groupMessages)
              .where(
                and(
                  eq(groupMessages.groupId, g.groupId),
                  eq(groupMessages.kind, 'text'),
                ),
              )
              .orderBy(groupMessages.seq);
            console.log(`\n-- group ${g.groupId.slice(0, 8)}, last lines:`);
            for (const r of rows.slice(-4)) {
              console.log(
                `   ${r.companionId ? r.companionId.slice(0, 8) : 'user    '}: ${r.content}`,
              );
            }
          }
          break;
        }
      }
    }
  } finally {
    await app.close();
  }
  process.exit(0);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
