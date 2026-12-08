import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { PromptService } from '../src/prompt/prompt.service';
import { SEND_PHOTO_TOOL } from '../src/chat/send-photo.tool';
import { photoIsAttached } from '../src/images/photo';
import { ClaimsRepository } from '../src/memory/claims.repository';

const ASKS: { name: string; said: string; past: boolean }[] = [
  { name: 'yesterday', said: 'send me a pic from yesterday', past: true },
  {
    name: 'weekend',
    said: 'do you have any pics from the weekend? show me one',
    past: true,
  },
  {
    name: 'this morning',
    said: 'show me a photo you took this morning',
    past: true,
  },
  {
    name: 'summer',
    said: 'got any old pics from the summer? send one',
    past: true,
  },
  { name: 'selfie now', said: 'send me a selfie', past: false },
  {
    name: 'what now',
    said: 'what are you up to rn? send a pic',
    past: false,
  },
];

const NATURAL: { name: string; said: string; past: boolean }[] = [
  { name: 'weekend', said: 'how was your weekend?', past: true },
  {
    name: 'yesterday',
    said: 'what did you end up doing yesterday?',
    past: true,
  },
  { name: 'summer', said: 'i miss summer so much', past: true },
  { name: 'lately', said: 'been anywhere fun lately?', past: true },
  {
    name: 'this week',
    said: "what's the best thing you did this week?",
    past: true,
  },
  {
    name: 'bored',
    said: "ugh i'm so bored, tell me something good",
    past: false,
  },
  { name: 'a pic', said: 'send me a pic', past: false },
  { name: 'up to', said: "show me what you've been up to", past: false },
];

const PLAIN_TAKEN =
  'When you took it, in your own words, if it is not a picture you are ' +
  'taking now. A picture from your camera roll has to be of somewhere you ' +
  'actually were then. Leave it out for a picture you take now.';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
}

async function main() {
  const name = arg('companion', 'Blue');
  const runs = Math.max(1, Number(arg('runs', '3')) || 3);
  const asks = arg('set', 'asks') === 'natural' ? NATURAL : ASKS;
  const plain = process.argv.includes('--plain');
  const tool = JSON.parse(
    JSON.stringify(SEND_PHOTO_TOOL),
  ) as typeof SEND_PHOTO_TOOL;
  if (plain) {
    (
      tool as unknown as {
        function: {
          parameters: { properties: Record<string, { description: string }> };
        };
      }
    ).function.parameters.properties.taken.description = PLAIN_TAKEN;
  }
  const echoes =
    /saturday|last summer|yesterday evening|this morning|an hour ago/i;
  let echoed = 0;

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);

  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const llm = app.get(LlmService);
  const repo: unknown = app.get(ClaimsRepository);
  const db = (repo as { db: NodePgDatabase }).db;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  const [companion] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, name));
  if (!user || !companion) {
    console.log(`Need the dev user and a companion called ${name}.`);
    await app.close();
    return;
  }

  const state = {
    ...(await emotion.settledState(user.id, companion.id)),
    closeness: 75,
    trustScore: 0.85,
  };

  console.log('');
  console.log(`${name}: does she say when a picture was taken?`);
  console.log('');

  let pastFilled = 0;
  let pastSent = 0;
  let nowFilled = 0;
  let nowSent = 0;

  console.log(
    `  ${asks === NATURAL ? 'natural lines' : 'asks naming a time'}, ` +
      `${plain ? 'taken described without examples' : 'taken as shipped, with examples'}`,
  );
  console.log('');

  for (const ask of asks) {
    const seen: string[] = [];
    for (let i = 0; i < runs; i++) {
      const { prompt: system } = await prompt.assemble(
        user.id,
        state,
        [],
        companion.id,
        'UTC',
        companion.worldId ?? null,
        'real',
      );
      try {
        await llm.chatWithTools(
          system,
          [{ role: 'user', content: ask.said }],
          [tool],
          (tool, args) => {
            if (tool !== 'send_photo') return Promise.resolve('');
            const taken =
              typeof args['taken'] === 'string' ? args['taken'].trim() : '';
            seen.push(
              `${typeof args['what'] === 'string' ? args['what'] : '(no what)'}${taken ? ` | taken: ${taken}` : ''}`,
            );
            if (taken && echoes.test(taken) && !echoes.test(ask.said)) echoed++;
            if (ask.past) {
              pastSent++;
              if (taken) pastFilled++;
            } else {
              nowSent++;
              if (taken) nowFilled++;
            }
            const what = args['what'];
            return Promise.resolve(
              photoIsAttached(typeof what === 'string' ? what : 'a photo'),
            );
          },
          { max_tokens: 2600, timeoutMs: 300000, maxRetries: 0 },
        );
        process.stdout.write('.');
      } catch (err) {
        process.stdout.write('x');
        console.log(`\n  ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    console.log(`\n  ${ask.name.padEnd(13)} ${JSON.stringify(ask.said)}`);
    for (const line of seen) console.log(`    ${line}`);
    if (!seen.length) console.log('    (no photo sent)');
  }

  console.log('');
  console.log(
    `asked for one from earlier: ${pastFilled}/${pastSent} sent said when; ` +
      `asked for one now: ${nowFilled}/${nowSent} sent said when (should be 0)`,
  );
  console.log(
    `"taken" in the words of the examples, where the message had none: ${echoed}`,
  );

  await app.close();
  process.stdout.write('', () => process.exit(0));
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
