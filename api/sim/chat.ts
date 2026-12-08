import 'dotenv/config';
import OpenAI from 'openai';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq, sql } from 'drizzle-orm';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as readline from 'node:readline/promises';

import { db } from '../db';
import { companions, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { ChatHandlerService } from '../src/chat/chat.service';
import { MessageRepository } from '../src/database/message.repository';
import {
  FACT_LOOKUP_TOOL,
  STEP_AWAY_TOOL,
} from '../src/chat/conversation.tools';
import {
  latestPicture,
  LOOK_AT_PHOTO_TOOL,
} from '../src/chat/look-at-photo.tool';
import { withAttachmentNotes } from '../src/chat/attachments';
import { recentForAppraisal } from '../src/appraisal/appraisal.prompt';
import { CuriosityService } from '../src/curiosity/curiosity.service';
import { EmotionState } from '../src/emotion/emotion.engine';
import { EmotionService } from '../src/emotion/emotion.service';
import { ExaService } from '../src/exa/exa.service';
import { decideSilence, isStruggling } from '../src/chat/silence';
import { readStaleness } from '../src/chat/staleness';
import { alreadyRaised } from '../src/chat/steer';
import { slowest, TurnTimer } from '../src/chat/turn-timing';
import { mayMute, MUTE_TOOL } from '../src/mute/mute';
import { MuteService } from '../src/mute/mute.service';
import { temperamentFor } from '../src/emotion/temperament';
import { SentimentService } from '../src/sentiment/sentiment.service';
import { InitiationReason } from '../src/initiation/initiation.decide';
import { forStrictProviders, LlmService } from '../src/llm/llm.service';
import { buildInitiationBlock } from '../src/prompt/prompt.blocks';
import { PromptService } from '../src/prompt/prompt.service';
import { MessageAttachment } from '../src/database/message.repository';
import { randomUUID } from 'node:crypto';
import { buildSendLinkTool, LinkContext } from '../src/chat/send-link.tool';
import { userLinkAttachments } from '../src/chat/user-links';
import { DRIVE_KINDS, DriveKind } from '../src/drives/drives';
import { DrivesRepository } from '../src/drives/drives.repository';
import { FoundSeed } from '../src/found/found.repository';
import { oembedFor } from '../src/links/oembed';

const argv = process.argv.slice(2);

const valuesOf = (name: string): string[] =>
  argv.flatMap((a, i) => {
    if (a.startsWith(`--${name}=`)) return [a.slice(name.length + 3)];
    const next = argv[i + 1];
    return a === `--${name}` && next !== undefined && !next.startsWith('--')
      ? [next]
      : [];
  });
const arg = (name: string): string | undefined => valuesOf(name)[0];
const args = (name: string): string[] => valuesOf(name);
const flag = (name: string) => argv.includes(`--${name}`);
const REASONING = (() => {
  const at = argv.findIndex((a) => a.startsWith('--reasoning'));
  if (at < 0) return undefined;
  return argv[at].includes('=') ? argv[at].split('=')[1] : argv[at + 1];
})();
const STREAM = argv.includes('--stream');

const PHOTO = arg('photo');

function attachPhoto(): MessageAttachment[] {
  if (!PHOTO) return [];

  const from = resolve(process.cwd(), PHOTO);
  const bytes = readFileSync(from);
  const ext = (from.split('.').pop() ?? 'jpg').toLowerCase();
  const stored = `${randomUUID()}.${ext}`;
  const root = resolve(process.cwd(), 'dev', 'uploads');

  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, stored), bytes);

  console.log(
    dim(
      `  (sending ${from}, ${(bytes.length / 1024).toFixed(1)} KB, as ${stored})`,
    ),
  );

  return [
    {
      url: `http://localhost:3000/dev/files/${stored}`,
      name: PHOTO.split(/[\\/]/).pop() ?? stored,
      size: bytes.length,
      isImage: true,
      isVideo: false,
    },
  ];
}

const STATES: Record<string, Partial<EmotionState>> = {
  playful: { playfulness: 90, energy: 85, warmth: 80 },
  lonely: { warmth: 80, energy: 25, valence: 30 },
};
const STANDINGS: Record<string, Partial<EmotionState>> = {
  stranger: { closeness: 0, trustScore: 0.5, interactionCount: 0 },
  friend: { closeness: 50, trustScore: 0.7, interactionCount: 200 },
  close: { closeness: 70, trustScore: 0.85, interactionCount: 600 },
  partner: { closeness: 90, trustScore: 0.95, interactionCount: 1500 },

  estranged: {
    trustScore: 0,
    interactionCount: 60,
    guard: 95,
    warmth: 5,
    frustration: 85,
  },
};

const CANNED_SEARCH = [
  {
    title: 'Ten slow records for a quiet evening',
    url: 'https://example.invalid/records',
    highlights: [
      'A piano album recorded in one take in an empty church. A late-night radio session of covers, mostly guitar and voice. An ambient record made from field recordings of rain.',
    ],
    image: null,
    favicon: null,
  },
  {
    title: 'Forum: what do you put on when the week has been loud',
    url: 'https://example.invalid/forum',
    highlights: [
      'Anything without drums. Film scores work for me. One long track on repeat rather than a playlist.',
    ],
    image: null,
    favicon: null,
  },
];

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;

function overrides(state: EmotionState): EmotionState {
  const mood = arg('state');
  const standing = arg('standing');
  const hurt = arg('hurt-hours');
  const closeness = arg('closeness');
  return {
    ...state,
    ...(mood ? STATES[mood] : {}),
    ...(standing ? STANDINGS[standing] : {}),

    ...(closeness ? { closeness: Number(closeness) } : {}),

    ...(hurt ? { hurtAge: Number(hurt) * 60 * 60 * 1000 } : {}),
  };
}

async function main() {
  for (const [name, table] of [
    ['state', STATES],
    ['standing', STANDINGS],
  ] as const) {
    const value = arg(name);
    if (value && !(value in table)) {
      console.log(
        `Unknown --${name} ${value}. Try: ${Object.keys(table).join(', ')}`,
      );
      return;
    }
  }
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);

  {
    const journal = JSON.parse(
      readFileSync(resolve(__dirname, '../drizzle/meta/_journal.json'), 'utf8'),
    ) as { entries: unknown[] };
    const applied = await db
      .execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`)
      .then((r) => Number((r.rows[0] as { n: number }).n))
      .catch(() => 0);
    if (applied < journal.entries.length) {
      console.log(
        yellow(
          `Your database has ${applied} of ${journal.entries.length} migrations. Run \`npm run db:migrate\` first, or new features will fail with "Failed query".`,
        ),
      );
      await app.close();
      return;
    }
  }

  const chat = app.get(ChatHandlerService);
  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const llm = app.get(LlmService);
  const exa = app.get(ExaService);
  const curiosity = app.get(CuriosityService, { strict: false });

  const email = arg('user') ?? 'dev@example.com';
  const [user] = await db.select().from(users).where(eq(users.email, email));
  const roster = await db.select().from(companions);
  const wanted = arg('companion');
  if (!wanted) {
    console.log(
      dim(`(no --companion given; talking to ${roster[0]?.name ?? 'nobody'})`),
    );
  }
  const found = wanted
    ? roster.find((c) => c.name.toLowerCase() === wanted.toLowerCase())
    : roster[0];
  if (!user || !found) {
    console.log(
      !user
        ? `No user ${email}. Run db:seed.`
        : `No companion named "${wanted}". Try: ${roster.map((c) => c.name).join(', ')}`,
    );
    await app.close();
    return;
  }

  const companion = found;

  const timezone =
    arg('tz') ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';

  if (flag('canned-search')) {
    Object.defineProperty(exa, 'available', { get: () => true });
    exa.search = () => Promise.resolve(CANNED_SEARCH);
  }

  const pretendDrives = argv.flatMap((a, i) =>
    a === '--drive'
      ? [argv[i + 1]]
      : a.startsWith('--drive=')
        ? [a.slice(8)]
        : [],
  );
  if (pretendDrives.length) {
    const repo = app.get(DrivesRepository, { strict: false });
    const given = pretendDrives.map((spec) => {
      const [kind, ache] = spec.split('=');
      if (
        !DRIVE_KINDS.includes(kind as DriveKind) ||
        !Number.isFinite(Number(ache))
      )
        throw new Error(`--drive wants KIND=ACHE, not ${spec}`);
      return { kind: kind as DriveKind, ache: Number(ache) };
    });
    repo.load = () =>
      Promise.resolve(
        given.map(({ kind, ache }) => ({
          kind,
          strength: 100,
          satisfied: 100 - ache,
          satisfiedAt: new Date(),
          paceMs: null,
          fedAt: null,
          starvedAt: null,
          fed: 0,
          starved: 0,
          why: '',
          saidAt: null,
          shownAt: null,
        })),
      );
    repo.markShown = () => Promise.resolve();
  }
  const internals = chat as unknown as {
    lifeTools(): OpenAI.Chat.ChatCompletionTool[];
    executeTool(
      name: string,
      args: Record<string, unknown>,
      emit: () => void,
      around: unknown,
      scope: { userId: string; companionId: string },
      photo?: unknown,
      seeing?: unknown,
      link?: LinkContext,
    ): Promise<string>;
    whatSheHasAround(userId: string, companionId: string): Promise<unknown>;
  };

  const pending = attachPhoto();

  const mutes = app.get(MuteService, { strict: false });
  const tools = [
    ...internals.lifeTools(),
    FACT_LOOKUP_TOOL,
    STEP_AWAY_TOOL,

    ...(PHOTO ? [LOOK_AT_PHOTO_TOOL] : []),
  ];

  const offered = [...tools, ...(exa.available ? [buildSendLinkTool()] : [])];

  const linking: { found: FoundSeed | null; tries: number } = {
    found: null,
    tries: 0,
  };
  const linkContext: LinkContext = {
    companionName: companion.name,
    persona: '',
    holding: () => linking.found !== null,
    tried: () => linking.tries > 0,
    attempt: () => {
      linking.tries += 1;
    },
    attach: (seed) => {
      linking.found ??= seed;
    },
    known: () => [],
  };

  console.log('');
  console.log(
    `Talking to ${companion.name}  ${dim(`(as ${email}, your time zone ${timezone}${REASONING ? `, reasoning ${REASONING}` : ''}${STREAM ? ', streamed like a call: no tools' : ''})`)}`,
  );
  console.log(
    dim(
      `tools: ${offered
        .map((t) => (t.type === 'function' ? t.function.name : t.type))
        .join(', ')}`,
    ),
  );

  const sentiment: { apiKey: string | null; ready: boolean } = app.get(
    SentimentService as never,
    { strict: false },
  );
  console.log(
    dim(
      `sentiment: ${sentiment.apiKey ? (sentiment.ready ? 'on' : 'key set, but the model did not warm up') : 'OFF (HF_API_KEY not set) -- desire comes only from the appraiser calling a message flirtation'}`,
    ),
  );
  console.log(
    dim(
      'The chat is not saved, but a life detail they settle is -- that is how they remember it -- and so is a mute. /initiate, /prompt, /unmute, /quit.\n',
    ),
  );

  const history: {
    role: string;
    content: string;
    attachments?: MessageAttachment[];
  }[] = (
    await app.get(MessageRepository).findMessages(user.id, companion.id, 20)
  ).map((m) => ({ role: m.role, content: m.content }));
  if (history.length) {
    console.log(dim(`(${history.length} recent messages loaded as context)\n`));
  }

  const A_LULL = [
    { role: 'user', content: 'haha fair enough' },
    { role: 'assistant', content: 'right?' },
  ];
  let lastPrompt = '';

  const show = (text: string) => {
    for (const bubble of text.split(/\n+/).filter((b) => b.trim())) {
      console.log(`${cyan(`${companion.name}:`)} ${bubble.trim()}`);
    }
  };

  let silences = 0;

  async function streamed(system: string, said: string, timer: TurnTimer) {
    const sent = Date.now();
    let thinking: number | null = null;
    let firstWord: number | null = null;
    let firstSentence: number | null = null;
    let text = '';
    for await (const piece of llm.chatStream(
      system,
      [...history, { role: 'user', content: said }],
      {
        reasoning: REASONING,
        max_tokens: 2600,
        onThinking: () => {
          thinking ??= Date.now() - sent;
        },
      },
    )) {
      firstWord ??= Date.now() - sent;
      text += piece;

      if (firstSentence === null && /\S{2,}.*[.!?\n]/s.test(text)) {
        firstSentence = Date.now() - sent;
      }
    }
    const done = Date.now() - sent;
    timer.mark('model');
    history.push(
      { role: 'user', content: said },
      { role: 'assistant', content: text },
    );
    show(text || '(nothing came back)');
    const s = (ms: number | null) =>
      ms === null ? '-' : `${(ms / 1000).toFixed(2)}s`;
    console.log(
      dim(
        `  [stream${REASONING ? ` @${REASONING}` : ''}: thinking from ${s(thinking)} · first word ${s(firstWord)} · first sentence ${s(firstSentence ?? (text ? done : null))} · done ${s(done)}]`,
      ),
    );
    console.log(dim(`  [timing: ${timer.summary()}]`));
  }

  async function reply(said: string) {
    const spoken: string[] = [];

    const timer = new TurnTimer();

    const recent = recentForAppraisal(
      history as { role: 'user' | 'assistant'; content: string }[],
    );

    if (
      await curiosity.noticeDeclined(user.id, companion.id, [
        ...history,
        { role: 'user', content: said },
      ])
    ) {
      console.log(dim('  [let go of a question nobody picked up]'));
    }
    const draft = await emotion.prepareMessage(
      user.id,
      companion.id,
      said,
      recent,
      new AbortController().signal,
      {
        sinceTheySpokeMs: arg('since-hours')
          ? Number(arg('since-hours')) * 60 * 60 * 1000
          : null,
      },
    );
    const { appraisal, signals, state: live, rival } = draft.value;
    await draft.discard();
    timer.mark('appraise');
    timer.detail('appraise', draft.value.timing ?? {});

    let muted = await mutes.isMuted(user.id, companion.id).catch(() => false);
    if (muted && isStruggling(signals)) {
      await mutes.unmute(user.id, companion.id);
      console.log(
        dim(
          '  (muted, but they are struggling: it got through, and the mute is lifted)',
        ),
      );
      muted = false;
    }

    const quietBecause = decideSilence({
      muted,
      state: overrides(live),
      signals,
      appraisal,
      temperament: temperamentFor(
        companion.name,
        await emotion.getConfig(user.id, companion.id),
      ),
      consecutiveSilences: silences,
      roll: Math.random(),
    });
    if (quietBecause) {
      silences += 1;
      history.push({ role: 'user', content: said });
      console.log(dim(`  (read, no reply: ${quietBecause})`));
      return;
    }
    silences = 0;

    const state = overrides(live);

    const pasted = /https?:\/\//i.test(said)
      ? await userLinkAttachments(said, (link) => oembedFor(link))
      : [];
    for (const a of pasted)
      console.log(dim(`  (they sent a link: ${a.title ?? a.url})`));
    const sending = [...pending.splice(0), ...pasted];
    const asAssembled = [
      ...history,
      { role: 'user', content: said, attachments: sending },
    ];
    const seeing = latestPicture(asAssembled);
    const staleness = readStaleness(asAssembled);

    const { prompt: system, timing: promptTiming } = await prompt.assemble(
      user.id,
      state,
      [],
      companion.id,
      timezone,
      companion.worldId,
      appraisal.ask,
      false,

      staleness.stale,
      (question: string) => alreadyRaised(question, asAssembled),
      {
        sinceTheySpokeMs: arg('since-hours')
          ? Number(arg('since-hours')) * 60 * 60 * 1000
          : null,
        distress: signals.distress,
        desire: signals.desire,
      },
    );
    timer.mark('prompt');
    timer.detail('prompt', slowest(promptTiming, 3));
    lastPrompt = system;
    console.log(
      dim(
        `  [appraisal (${appraisal.source}): ask=${appraisal.ask}, bid=${appraisal.bid}, repair=${appraisal.repair ?? 'none'}, desire=${Math.round(signals.desire)}, ` +
          (appraisal.target === 'third_party'
            ? `about=${appraisal.about ?? 'none'}, leaning=${appraisal.leaning ?? 'none'}, rival=${(rival ?? 0).toFixed(2)}, `
            : '') +
          (appraisal.reassurance === 'addresses_rival'
            ? 'reassurance=addresses_rival, '
            : '') +
          (live.rivalAge !== null && live.rivalAge !== undefined
            ? `suspicion open ${Math.round(live.rivalAge / 3600000)}h, `
            : '') +
          `warmth ${(live.warmth - draft.value.prev.warmth).toFixed(1)}, hurt ${live.hurtAge === null || live.hurtAge === undefined ? 'none open' : 'open'} -> ` +
          `wanting ${/^WHAT YOU HAVE BEEN WANTING:/m.test(system) ? 'in prompt' : 'not in prompt'}` +
          `; ${staleness.stale ? `RUN OUT (${staleness.why}) -> may raise` : `going (${staleness.why})`}]`,
      ),
    );

    const around = await internals.whatSheHasAround(user.id, companion.id);
    if (STREAM) {
      await streamed(system, said, timer);
      return;
    }

    linking.found = null;
    linking.tries = 0;
    const modelRounds: number[] = [];
    const text = await llm.chatWithTools(
      system,

      [...history, { role: 'user', content: said, attachments: sending }].map(
        (turn) => withAttachmentNotes(turn),
      ),

      mayMute(state, signals, appraisal) ? [...offered, MUTE_TOOL] : offered,
      async (name, toolArgs) => {
        console.log(yellow(`  -> ${name} ${JSON.stringify(toolArgs)}`));
        const toolStarted = Date.now();
        const linkBefore = linking.found;
        const answer =
          name === 'step_away'
            ? `You were away briefly doing: ${typeof toolArgs['activity'] === 'string' ? toolArgs['activity'] : 'something'}. Now respond as if you just got back.`
            : await internals.executeTool(
                name,
                toolArgs,
                () => undefined,
                around,
                {
                  userId: user.id,
                  companionId: companion.id,
                },
                undefined,
                seeing,
                linkContext,
              );
        timer.tool(Date.now() - toolStarted);
        if (linking.found && linking.found !== linkBefore)
          console.log(
            yellow(
              `     [link to send: ${linking.found.title} -- ${linking.found.link.url}]`,
            ),
          );
        console.log(
          dim(
            `     ${answer.replace(/\s+/g, ' ').slice(0, 260)}${answer.length > 260 ? '...' : ''}`,
          ),
        );
        return answer;
      },
      {
        max_tokens: 2600,
        reasoning: REASONING,
        timeoutMs: 300000,
        maxRetries: 0,
        onRound: (_round, ms) => modelRounds.push(ms),
        onToolCall: (pre) => {
          timer.shown();
          show(pre);
          spoken.push(pre);
          return Promise.resolve();
        },
      },
    );

    if (text) spoken.push(text);
    history.push(
      { role: 'user', content: said },
      { role: 'assistant', content: spoken.join('\n') },
    );
    timer.mark('model');
    if (modelRounds.length > 1) {
      timer.detail(
        'model',
        Object.fromEntries(modelRounds.map((ms, i) => [`round ${i + 1}`, ms])),
      );
    }
    if (text) {
      timer.shown();
      show(text);
    } else if (!spoken.length) show('(nothing came back)');

    console.log(dim(`  [timing: ${timer.summary()}]`));
  }

  async function initiate() {
    const state = overrides(await emotion.settledState(user.id, companion.id));
    const { prompt: system } = await prompt.assemble(
      user.id,
      state,
      [],
      companion.id,
      timezone,
      null,
      'none',
      true,
    );
    lastPrompt = system;
    console.log(
      dim(
        `  [texting first: closeness ${Math.round(state.closeness)}; no tools on this path, as in production]`,
      ),
    );
    const why = buildInitiationBlock(
      arg('about') ?? 'nothing in particular',
      Number(arg('gap-hours') ?? 6) * 60 * 60 * 1000,
      (arg('reason') ?? 'check_in') as InitiationReason,
    );
    const context = history.some((m) => m.role === 'user')
      ? history
      : [...A_LULL, ...history];
    const sent = forStrictProviders([
      ...context,
      { role: 'system', content: why },
    ]);
    console.log(
      dim(
        `  [sending: system prompt, then ${sent.map((m) => m.role).join(', ')}` +
          `${context === history ? '' : ' (no user message in history, so a stand-in exchange was added)'}]`,
      ),
    );
    const text = await llm.chat(
      system,
      [...context, { role: 'system', content: why }],
      {
        max_tokens: 2600,
        reasoning: REASONING,
        timeoutMs: 300000,
      },
    );
    history.push({ role: 'assistant', content: text });
    show(text || '(nothing came back)');
  }

  const run = async (line: string): Promise<boolean> => {
    const said = line.trim();
    if (!said) return true;
    if (said === '/quit') return false;
    if (said === '/unmute') {
      await mutes.unmute(user.id, companion.id);
      console.log(dim('(unmuted)'));
      return true;
    }
    if (said === '/prompt') {
      console.log(dim(lastPrompt || '(no prompt yet)'));
      return true;
    }
    try {
      if (said === '/initiate') await initiate();
      else await reply(said);
    } catch (err) {
      console.log(
        yellow(`  failed: ${err instanceof Error ? err.message : String(err)}`),
      );
    }
    console.log('');
    return true;
  };

  if (flag('initiate')) await run('/initiate');

  const scripted = args('say');
  if (scripted.length) {
    for (const said of scripted) {
      console.log(`you: ${said}`);
      await run(said);
    }
  } else {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    for (;;) {
      const line = await rl.question('you: ');
      if (!(await run(line))) break;
    }
    rl.close();
  }

  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
