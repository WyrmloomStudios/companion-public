import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';

import { db } from '../db';
import { companions, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { withAttachmentNotes } from '../src/chat/attachments';
import { toLinkRequest } from '../src/chat/send-link.tool';
import { userLinkAttachments } from '../src/chat/user-links';
import { circumstancesOf } from '../src/companions/companion-persona';
import { FinderService } from '../src/found/finder.service';
import { currentAt } from '../src/life/life';
import { LifeRepository } from '../src/life/life.repository';
import { parseShareable } from '../src/links/links';
import { oembedFor } from '../src/links/oembed';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const at = argv.findIndex(
    (a) => a === `--${name}` || a.startsWith(`--${name}=`),
  );
  if (at === -1) return undefined;
  if (argv[at].includes('=')) return argv[at].split('=')[1];
  return argv[at + 1];
};

async function paste(text: string): Promise<void> {
  const attachments = await userLinkAttachments(text, (link) => {
    console.log(`  ${link.provider} ${link.url} (${link.host})`);
    return oembedFor(link);
  });
  if (!attachments.length) {
    console.log('no links in that');
    return;
  }
  for (const a of attachments) {
    console.log(
      `\n  stored: ${JSON.stringify({ kind: a.kind, url: a.url, name: a.name, title: a.title, thumbnail: a.thumbnail, provider: a.provider, embedId: a.embedId })}`,
    );
  }
  const note = withAttachmentNotes({
    role: 'user',
    content: text,
    attachments,
  });
  console.log(`\n  the model reads: ${note.content}`);
}

async function main() {
  const bracketed = argv.filter((a) => a.startsWith('['));
  if (bracketed.length)
    console.log(
      `(ignoring ${bracketed.join(' ')}: square brackets mean "optional" in the usage, not part of the flag)\n`,
    );

  const pasted = arg('paste');
  if (pasted) {
    for (const raw of pasted.split(/\s+/)) {
      const link = parseShareable(raw);
      if (link === null && /^https?:/i.test(raw))
        console.log(`  refused: ${raw}`);
    }
    await paste(pasted);
    return;
  }

  const lookingFor = arg('for');
  if (!lookingFor) {
    console.log('say --for "..." or --paste "..."');
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  try {
    const email = arg('user') ?? 'dev@example.com';
    const [user] = await db.select().from(users).where(eq(users.email, email));
    if (!user) throw new Error(`no user ${email}`);
    const name = arg('companion');
    const [companion] = name
      ? await db.select().from(companions).where(eq(companions.name, name))
      : await db.select().from(companions).limit(1);
    if (!companion) throw new Error(`no companion ${name ?? ''}`);

    const finder = app.get(FinderService);
    const living = await app
      .get(LifeRepository, { strict: false })
      .load(user.id, companion.id)
      .then((l) => currentAt(l, new Date()).map((f) => f.detail))
      .catch(() => undefined);

    const asked = toLinkRequest({
      looking_for: lookingFor,
      kind: arg('kind') ?? 'other',
      why: arg('why') ?? `I wanted them to have this.`,
    });
    if ('refused' in asked) {
      console.log(`refused: ${asked.refused}`);
      return;
    }
    console.log(
      `\nsearching: "${asked.query.query}" (${asked.query.kind})\n  because: ${asked.query.because}\n`,
    );

    const found = await finder.lookFor({
      userId: user.id,
      companionId: companion.id,
      companionName: companion.name,
      persona: circumstancesOf({
        name: companion.name,
        whoIs: companion.whoIs ?? '',
        persona: companion.persona ?? null,
        gender: companion.gender,
        pronouns: companion.pronouns,
        life: living,
      }),
      query: asked.query,
      why: asked.query.because,
      charge: { kind: 'asked', tool: 'sim:link' },
      onCandidates: (candidates) => {
        console.log(
          candidates.length
            ? `could send (${candidates.length}):`
            : 'nothing the client could show came back',
        );
        candidates.forEach((c, i) =>
          console.log(
            `  [${i + 1}] ${c.title} -- ${c.link.host}${c.link.provider !== 'other' ? ' (plays inline)' : ''}\n      ${c.link.url}`,
          ),
        );
      },
    });
    if (!found.seed) {
      console.log(`\nnothing sent: ${found.why}`);
      return;
    }
    const s = found.seed;
    console.log(
      `\nwould send: ${s.title}\n  ${s.link.url}${s.thumbnail ? `\n  thumbnail ${s.thumbnail}` : ''}\n\n(nothing written; the search was real and charged to asked)`,
    );
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
