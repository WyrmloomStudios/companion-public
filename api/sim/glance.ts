import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq, sql } from 'drizzle-orm';
import { mkdirSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

import { db } from '../db';
import { companions, conversations, messages, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { ChatHandlerService } from '../src/chat/chat.service';
import { LlmService } from '../src/llm/llm.service';

const WHICH = process.argv[2] ?? 'test_image_writing.jpg';

const SAW = process.env.GLANCE_SAW?.trim() || null;

async function main(): Promise<void> {
  const [person] = await db.select({ id: users.id }).from(users).limit(1);
  const [companion] = await db
    .select({ id: companions.id, name: companions.name })
    .from(companions)
    .where(eq(companions.name, process.argv[3] ?? 'Blue'));
  if (!person || !companion) throw new Error('no user or companion');

  const [conversation] = await db
    .insert(conversations)
    .values({ userId: person.id, companionId: companion.id })
    .onConflictDoNothing()
    .returning({ id: conversations.id });

  const conversationId =
    conversation?.id ??
    (
      await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.userId, person.id))
        .limit(1)
    )[0].id;

  const stored = `${randomUUID()}.jpg`;
  const root = resolve(process.cwd(), 'dev', 'uploads');
  mkdirSync(root, { recursive: true });
  copyFileSync(resolve(process.cwd(), 'test', WHICH), join(root, stored));

  const [row] = await db
    .insert(messages)
    .values({
      conversationId,
      role: 'user',
      content: 'look at this',
      attachments: [
        {
          url: `http://localhost:3000/dev/files/${stored}`,
          name: WHICH,
          size: 0,
          isImage: true,
          isVideo: false,
        },
      ],
    })
    .returning({ id: messages.id, seq: messages.seq });

  console.log(`\nmessage ${row.id} (seq ${row.seq}) carries ${stored}`);
  console.log('description before: (none)\n');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'debug'],
  });
  Logger.overrideLogger(['error', 'warn', 'debug']);
  const chat = app.get(ChatHandlerService);

  if (SAW) {
    app.get(LlmService).see = () => Promise.resolve(SAW);
    console.log(`standing in for the model: ${SAW}\n`);
  }

  const session = {
    userId: person.id,
    companionId: companion.id,
    conversationId,
    recent: [
      {
        role: 'user',
        content: 'look at this',
        timestamp: new Date(),
        seq: row.seq,
        attachments: [
          {
            url: `http://localhost:3000/dev/files/${stored}`,
            name: WHICH,
            size: 0,
            isImage: true,
            isVideo: false,
          },
        ],
      },
    ],
  };

  const started = Date.now();
  let refused: string | null = null;
  try {
    await (chat as unknown as { glance(s: unknown): Promise<void> }).glance(
      session,
    );
  } catch (err: unknown) {
    refused = err instanceof Error ? err.message : String(err);
  }
  const took = Date.now() - started;

  const after = await db.execute(sql`
    select attachments from messages where id = ${row.id}`);
  const held = (after.rows[0] as { attachments?: { description?: string }[] })
    .attachments;

  const buffered = session.recent[0].attachments[0] as {
    description?: string;
  };

  console.log(`\nglance took ${took}ms`);
  console.log(`  row:    ${held?.[0]?.description ?? '(still none)'}`);
  console.log(`  buffer: ${buffered.description ?? '(still none)'}`);

  const rowOk = Boolean(held?.[0]?.description);
  const bufferOk = Boolean(buffered.description);

  if (refused && !rowOk) {
    console.log(
      `\nThe model refused: ${refused}\n\n` +
        'So this run says nothing about the write path. Give it an answer ' +
        'instead and it will:\n\n' +
        `    GLANCE_SAW="a plate of pasta" npm run sim:glance`,
    );
  } else if (rowOk && bufferOk) {
    console.log('\nBoth halves work on real data.');
  } else if (rowOk) {
    console.log(
      '\nThe row was written and the buffer was not -- so the next prompt ' +
        'still says "(they sent a photo)" and the next turn glances again. ' +
        'This is the second version of this bug.',
    );
  } else {
    console.log(
      '\nNothing was written at all -- the first version of this bug.',
    );
  }

  await app.close();
  process.exit(0);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
