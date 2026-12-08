import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Collection, Where } from 'chromadb';
import { DefaultEmbeddingFunction } from '@chroma-core/default-embed';
import { withAttachmentNotes } from '../chat/attachments';
import { MessageAttachment } from '../database/message.repository';
import { LlmService } from '../llm/llm.service';
import { asRecord, extractJson } from '../common/untrusted';
import {
  BetweenItem,
  buildBetweenPrompt,
  readBetween,
} from '../between/between';
import type { PlacedBetween } from '../between/between.repository';
import { Learned, toLearnedList } from '../knowledge/knowledge';
import { isAboutThem, isAViewNotAFact } from './claims';
import {
  beforeAnyScene,
  groupClaimsOpening,
  groupClaimsTranscript,
} from './group-claims';
import { sceneStartsAt } from './scene';
import chromaClient from '../cdb';

function dayOf(value: unknown): string {
  const when =
    value instanceof Date
      ? value
      : typeof value === 'string' || typeof value === 'number'
        ? new Date(value)
        : new Date(NaN);

  const usable = Number.isFinite(when.getTime()) ? when : new Date();

  return usable.toISOString().slice(0, 10);
}

interface RawMessage {
  role: string;
  content: string;

  attachments?: MessageAttachment[] | null;
  timestamp: Date;
}

export interface CompressedMemory {
  summary: string;
  facts: string[];

  claims: ExtractedClaim[];

  between?: PlacedBetween | null;

  learned: Learned[] | null;
}

export interface ExtractedClaim {
  subject: string;
  claim: string;

  verdict: 'new' | 'same' | 'corrects';

  correctsIndex?: number;
}

export interface MemoryScope {
  userId: string;
  companionId: string;

  conversationId: string;

  origin?: MemoryOrigin;
}

export type MemoryOrigin = 'direct' | 'group';

export function pairFilter(
  userId: string,
  companionId: string,
  origin?: MemoryOrigin,
): Where {
  return {
    $and: [
      { userId: { $eq: userId } },
      { companionId: { $eq: companionId } },
      ...(origin ? [{ origin: { $eq: origin } }] : []),
    ],
  };
}

@Injectable()
export class MemoryService implements OnModuleInit {
  private readonly logger = new Logger(MemoryService.name);

  private readonly embedder = new DefaultEmbeddingFunction();

  private episodeCollection: Collection;

  private factCollection: Collection;

  constructor(private readonly llm: LlmService) {}

  async onModuleInit(): Promise<void> {
    this.logger.log('Initialising ChromaDB collections…');

    try {
      [this.episodeCollection, this.factCollection] = await Promise.all([
        chromaClient.getOrCreateCollection({
          name: 'conversation_episodes',
          embeddingFunction: this.embedder,
          metadata: {
            description: 'Compressed summaries of past conversations',
          },
        }),
        chromaClient.getOrCreateCollection({
          name: 'user_facts',
          embeddingFunction: this.embedder,
          metadata: { description: 'Extracted facts about each user' },
        }),
      ]);

      const [episodeCount, factCount] = await Promise.all([
        this.episodeCollection.count(),
        this.factCollection.count(),
      ]);

      this.logger.log(
        `ChromaDB ready — episodes: ${episodeCount}, facts: ${factCount}`,
      );
    } catch (err) {
      this.logger.error(
        `ChromaDB init failed: ${err instanceof Error ? err.message : String(err)} — memory features will be unavailable`,
        err instanceof Error ? err.stack : undefined,
      );
    }
  }

  async retrieve(
    scope: Pick<MemoryScope, 'userId' | 'companionId'>,
    currentMessage: string,

    options: { maxResults: number; origin?: MemoryOrigin },
  ): Promise<string[]> {
    const { userId, companionId } = scope;

    if (!this.episodeCollection || !this.factCollection) {
      this.logger.warn(
        `retrieve(${userId}): ChromaDB collections not initialised — skipping memory`,
      );
      return [];
    }

    const querySnippet = currentMessage.slice(0, 60).replace(/\n/g, ' ');
    this.logger.debug(
      `retrieve(${userId}): querying "${querySnippet}…" maxResults=${options.maxResults}`,
    );

    const resultsPerCollection = Math.ceil(options.maxResults / 2);

    const queryVector = await this.embedOnce(currentMessage);

    const [episodeResults, factResults] = await Promise.all([
      this.queryCollection(
        this.episodeCollection,
        'conversation_episodes',

        pairFilter(userId, companionId, options.origin),
        `${userId}/${companionId}`,
        currentMessage,
        resultsPerCollection,
        queryVector,
      ),
      this.queryCollection(
        this.factCollection,
        'user_facts',

        pairFilter(userId, companionId, options.origin),
        `${userId}/${companionId}`,
        currentMessage,
        resultsPerCollection,
        queryVector,
      ),
    ]);

    const merged = [...factResults, ...episodeResults];

    const seen = new Set<string>();
    const unique: string[] = [];

    for (const memory of merged) {
      if (!seen.has(memory)) {
        seen.add(memory);
        unique.push(memory);
      }
      if (unique.length >= options.maxResults) break;
    }

    this.logger.debug(
      `retrieve(${userId}): returned ${unique.length} memories (${factResults.length} facts, ${episodeResults.length} episodes)`,
    );

    return unique;
  }

  async compress(
    messages: RawMessage[],

    known: readonly string[] = [],

    persona = '',

    alreadyKnows: readonly string[] = [],

    lookedUp: readonly string[] = [],

    before: readonly { role: string; content: string }[] = [],

    between?: {
      known: readonly BetweenItem[];
      userName: string | null;
      companionName: string;
    },
  ): Promise<CompressedMemory> {
    messages = messages.map((message) => ({
      ...message,
      content: withAttachmentNotes(message, 'transcript').content,
    }));

    const withLookback = [...before, ...messages];

    const [marked, read] = await Promise.all([
      Promise.resolve(sceneStartsAt(withLookback)),
      this.readsAsFiction(withLookback as RawMessage[]).catch(() => null),
    ]);

    const sceneAt =
      marked === null ? read : read === null ? marked : Math.min(marked, read);

    const cutFrom =
      sceneAt === null ? messages.length : Math.max(0, sceneAt - before.length);

    const real = messages.slice(0, cutFrom);

    if (real.length < messages.length) {
      this.logger.log(
        `Scene detected at message ${real.length} of ${messages.length}; ` +
          `extracting facts from the ${real.length} before it only`,
      );
    }

    const [summary, facts, claims, learned, ours] = await Promise.all([
      this.summariseChunk(messages),

      real.length ? this.extractFacts(real) : Promise.resolve([]),
      real.length
        ? this.extractSelfClaims(real, known, persona)
        : Promise.resolve([]),
      real.length
        ? this.extractLearned(real, alreadyKnows, lookedUp)
        : Promise.resolve([]),

      real.length && between
        ? this.extractBetween(real, between).catch((err: unknown) => {
            this.logger.warn(
              `Could not read what is between them: ${err instanceof Error ? err.message : String(err)}`,
            );
            return null;
          })
        : Promise.resolve(null),
    ]);

    return { summary, facts, claims, learned, between: ours };
  }

  async store(
    scope: MemoryScope,
    chunkId: string,
    payload: CompressedMemory,
  ): Promise<void> {
    const { userId, companionId, conversationId } = scope;
    const { summary, facts } = payload;
    const origin: MemoryOrigin = scope.origin ?? 'direct';

    if (!this.episodeCollection || !this.factCollection) {
      throw new Error(
        `ChromaDB collections are not initialised — cannot store ${chunkId} for user ${userId}`,
      );
    }

    const episodeCollection = this.episodeCollection;
    const factCollection = this.factCollection;
    const storeOps: Promise<void>[] = [];

    const provenance = {
      userId,
      companionId,
      conversationId,
      origin,
    };

    if (summary) {
      storeOps.push(
        episodeCollection
          .upsert({
            ids: [`episode_${chunkId}`],
            documents: [summary],
            metadatas: [
              { ...provenance, chunkId, storedAt: new Date().toISOString() },
            ],
          })
          .then(() => {
            this.logger.debug(
              `Stored episode for user ${userId} / companion ${companionId}`,
            );
          }),
      );
    } else {
      storeOps.push(
        episodeCollection
          .delete({ ids: [`episode_${chunkId}`] })
          .then(() => {}),
      );
    }

    storeOps.push(
      (async () => {
        if (facts.length > 0) {
          await factCollection.upsert({
            ids: facts.map(
              (_fact, factIndex) => `fact_${chunkId}_${factIndex}`,
            ),
            documents: facts,
            metadatas: facts.map((_fact, factIndex) => ({
              ...provenance,
              chunkId,
              factIndex,
              storedAt: new Date().toISOString(),
            })),
          });
        }

        await factCollection.delete({
          where: {
            $and: [
              { chunkId: { $eq: chunkId } },
              { factIndex: { $gte: facts.length } },
            ],
          },
        });

        if (facts.length > 0) {
          this.logger.debug(`Stored ${facts.length} facts for user ${userId}`);
        }
      })(),
    );

    if (!summary && facts.length === 0) {
      this.logger.debug(
        `store(${userId}): nothing worth storing for ${chunkId}`,
      );
    }

    const outcomes = await Promise.allSettled(storeOps);

    const reasons = outcomes.flatMap((o) =>
      o.status === 'rejected' ? [o.reason as unknown] : [],
    );

    if (reasons.length > 0) {
      throw new AggregateError(
        reasons,
        `Failed to store ${reasons.length}/${outcomes.length} memory writes for ${chunkId}`,
      );
    }
  }

  async forgetConversation(
    userId: string,
    conversationId: string,
  ): Promise<void> {
    if (!this.episodeCollection || !this.factCollection) {
      throw new Error(
        `ChromaDB collections are not initialised — cannot forget conversation ${conversationId}`,
      );
    }

    const where: Where = {
      $and: [
        { userId: { $eq: userId } },
        { conversationId: { $eq: conversationId } },
      ],
    };

    const outcomes = await Promise.allSettled([
      this.episodeCollection.delete({ where }),
      this.factCollection.delete({ where }),
    ]);

    const reasons = outcomes.flatMap((o) =>
      o.status === 'rejected' ? [o.reason as unknown] : [],
    );

    if (reasons.length > 0) {
      throw new AggregateError(
        reasons,
        `Failed to forget ${reasons.length}/${outcomes.length} memory collections for conversation ${conversationId}`,
      );
    }

    this.logger.log(
      `Forgot all memories for conversation ${conversationId} (user ${userId})`,
    );
  }

  async forgetPair(userId: string, companionId: string): Promise<void> {
    if (!this.episodeCollection || !this.factCollection) {
      throw new Error(
        `ChromaDB collections are not initialised — cannot forget ${userId}:${companionId}`,
      );
    }

    const where: Where = {
      $and: [
        { userId: { $eq: userId } },
        { companionId: { $eq: companionId } },
      ],
    };

    const outcomes = await Promise.allSettled([
      this.episodeCollection.delete({ where }),
      this.factCollection.delete({ where }),
    ]);

    const reasons = outcomes.flatMap((o) =>
      o.status === 'rejected' ? [o.reason as unknown] : [],
    );

    if (reasons.length > 0) {
      throw new AggregateError(
        reasons,
        `Failed to forget ${reasons.length}/${outcomes.length} memory collections for ${userId}:${companionId}`,
      );
    }

    this.logger.log(
      `Forgot all memories of user ${userId} for companion ${companionId}`,
    );
  }

  async forgetUser(userId: string): Promise<void> {
    if (!this.episodeCollection || !this.factCollection) {
      throw new Error(
        `ChromaDB collections are not initialised — cannot forget user ${userId}`,
      );
    }

    const where: Where = { userId: { $eq: userId } };

    const outcomes = await Promise.allSettled([
      this.episodeCollection.delete({ where }),
      this.factCollection.delete({ where }),
    ]);

    const reasons = outcomes.flatMap((o) =>
      o.status === 'rejected' ? [o.reason as unknown] : [],
    );

    if (reasons.length > 0) {
      throw new AggregateError(
        reasons,
        `Failed to forget ${reasons.length}/${outcomes.length} memory collections for user ${userId}`,
      );
    }

    this.logger.log(`Forgot all memories of user ${userId}`);
  }

  private async readsAsFiction(messages: RawMessage[]): Promise<number | null> {
    if (messages.length === 0) return null;

    const numbered = messages
      .map(
        (m, i) =>
          `${i + 1}. ${m.role === 'user' ? 'User' : 'Companion'}: ${m.content}`,
      )
      .join('\n');

    const prompt = `Two people are talking. Answer ONE question about them.

Are they ACTING OUT A SCENE together -- playing characters, telling a story
between them, running a game -- or are they talking about their actual lives?

${numbered}

Playing a scene looks like: characters who are not them, a place neither of
them is, events that did not happen, an interrogation or a quest or a bit.
It does not have to be announced, and often is not.

Talking about their lives looks like: their day, their work, their family,
what they watched, how they feel. **Somebody describing a dream, a film, a
book or something that happened to a friend is still talking about their own
life** -- they really had the dream. That is not a scene.

Answer with JSON and nothing else:
  {"scene": false}
  {"scene": true, "from": N}

N is the number printed beside the first line that is part of the scene.
Copy the number you can see; do not count the lines yourself.

If you are not sure, answer {"scene": false}.`;

    const raw = await this.llm
      .chat('', [{ role: 'user', content: prompt }], {
        temperature: 0,
        max_tokens: 60,
        profile: 'appraisal' as const,
        structured: true,
      })
      .catch(() => '');

    const parsed = asRecord(extractJson(raw, 'object'));
    if (!parsed || parsed.scene !== true) return null;

    const from = parsed.from;
    if (typeof from !== 'number' || !Number.isInteger(from)) return null;
    if (from < 1 || from > messages.length) return null;

    return from - 1;
  }

  private async summariseChunk(messages: RawMessage[]): Promise<string> {
    const transcript = this.formatTranscript(messages);

    const prompt = `You are summarising a conversation for long-term memory storage.
Write a concise summary of what happened in the conversation below.
Focus on: the emotional tone, key topics discussed, and any notable moments.
Write in past tense. Do not include greetings or filler.

Record what was said and what was settled. Do not record what anybody now
privately believes -- you cannot see that, and this summary is read back
later as though it were true.

That matters most where somebody gave way. "Fine, you're right" is a thing
they said, and it is all you know: ending an argument is not the same as
changing your mind, and nothing in the words tells you which happened. This
applies to any assent you find, including when whatever it was about is not
in the excerpt you have been given.

  Write this:  They disagreed about X and left it there.
  Write this:  One of them said "fine, you're right" and stopped pushing it.
  Write this:  One of them said the new figures had changed their mind about X.
  Write this:  They agreed to meet on Thursday.
  Not this:    They agreed X was better.
  Not this:    One of them came round to X.

The first four are an observable statement, a reported reason, or a plan they
made. The last two are a conclusion about what somebody thinks, which is the
one thing you are not in a position to write down.

Conversation:
${transcript}

Summary:`;

    const summary = await this.llm.chat(
      '',
      [{ role: 'user', content: prompt }],
      {
        temperature: 0.3,
        max_tokens: 500,

        profile: 'appraisal' as const,
      },
    );
    return summary.trim();
  }

  private extractSelfClaims(
    messages: RawMessage[],
    known: readonly string[],
    persona = '',
  ): Promise<ExtractedClaim[]> {
    return this.claimsFrom({
      transcript: this.formatTranscript(messages),
      known,
      persona,
      opening:
        'You are reading a conversation and noting what the ASSISTANT said about themselves.',
    });
  }

  extractGroupClaims(input: {
    lines: readonly { who: string | null; content: string }[];
    me: string;
    others: readonly string[];
    userName: string;
    known: readonly string[];
    persona?: string;
  }): Promise<ExtractedClaim[]> {
    return this.claimsFrom({
      transcript: groupClaimsTranscript(beforeAnyScene(input.lines)),
      known: input.known,
      persona: input.persona ?? '',
      opening: groupClaimsOpening(input),
    });
  }

  private async claimsFrom(input: {
    transcript: string;
    known: readonly string[];
    persona: string;

    opening: string;
  }): Promise<ExtractedClaim[]> {
    const { transcript, known, persona } = input;

    const alreadyKnown = known.length
      ? known.map((claim, i) => `  ${i + 1}. ${claim}`).join('\n')
      : '  (nothing yet)';

    const prompt = `${input.opening}

Return a JSON array of objects:
  {"subject": "...", "claim": "...", "verdict": "new"}
  {"subject": "...", "claim": "...", "verdict": "same", "correctsIndex": N}
  {"subject": "...", "claim": "...", "verdict": "corrects", "correctsIndex": N}

  subject: one or two words for what it is about. "sibling", "hometown", "job", "pet".
  claim:   one short sentence in the SECOND PERSON, addressed to the assistant,
           and it MUST start with "You" -- never "Your". The assistant is the
           subject of the sentence, always. Write "You have a sister called
           Ruth", not "Your sister is called Ruth"; write "You live in a tiny
           flat", not "Your flat is tiny". Anything starting "Your" is thrown
           away unread, because a sentence about their boss or their sister
           is a sentence about that person.
  verdict: how it relates to what is ALREADY KNOWN below.
    same     - already known, in different words. Give the index. It will be dropped.
    corrects - contradicts or replaces known claim N, because they said so. Give the index.
    new      - neither. Something they had not said before.

  Two facts on one subject are often BOTH true and both new: two siblings,
  two jobs over time, two pets. Only use "corrects" when the new one cannot
  be true alongside the old one, or when the assistant explicitly revised it.

  "same" is about the underlying fact, NOT the wording. Different words,
  fewer details, or a passing mention of something already known is still
  "same". Ask whether a reader of the known list would learn anything new.

    known 1. You have a younger brother called Tom.
    the assistant says "seeing my brother tom this weekend"
      -> same, index 1. Nothing new about Tom; the weekend is not durable.
    the assistant says "my brother tom just turned thirty"
      -> new. Tom's age was not known.
    the assistant says "no, an older sister too. ruth"
      -> new. A second sibling, not a revision of the first.

Only include CONCRETE, DURABLE details the assistant asserted about their own
life: names, numbers, places, relationships, possessions, history. These are
things that would be a contradiction to reverse later.

Do NOT include:
  - anything the USER said about themselves
  - anything the USER asserted about the assistant; only what the assistant claimed
  - ANYTHING ABOUT SOMEBODY ELSE'S LIFE. Their boss, their sister, their
    neighbour, a friend. "My boss has three kids" is a fact about the boss.
    That somebody HAS a boss or a sister is theirs and belongs here; what
    that person's own life contains does not, and a biography that collects
    everyone they have ever mentioned has no room left for them.
  - moods, feelings or opinions ("you like autumn", "you were tired")
  - vague statements with nothing checkable in them
  - anything the assistant only asked about or speculated on
  - ANYTHING SAID INSIDE A GAME, STORY OR ROLEPLAY the people in it are
    playing. If they agreed to act out a scene, nothing anyone says in
    character is a fact about anybody. Look for the agreement to play
    ("you be the X"), not for how sincere the line sounds.

Good:   {"subject": "sibling", "claim": "You have a younger brother called Tom.", "verdict": "new"}
Good:   {"subject": "job", "claim": "You work night shifts at a hospital.", "verdict": "new"}
Bad:    {"subject": "mood", "claim": "You were feeling low."}
Bad:    {"subject": "boss", "claim": "Your boss has three children."}
        -- the boss's family, not theirs. They said it; it is still not about
        them. "You have a boss" would be about them, and is too dull to keep.
Bad:    {"subject": "career", "claim": "You have been on the force nineteen years."}
        -- said while playing a detective. In character is not a biography.

If there are none, return an empty array: []

${
  persona
    ? `WHO THE ASSISTANT IS. This is settled, and it is not something the
conversation can change:

${persona}

A claim that cannot be squared with the above is not a durable detail about
them -- it is the conversation having drifted, and writing it down makes the
drift permanent. Leave those out entirely. Adding to this is fine and is most
of what you will find; contradicting it is not.

`
    : ''
}ALREADY KNOWN about the assistant:
${alreadyKnown}

Conversation:
${transcript}

Claims (JSON array only, no explanation):`;

    const rawResponse = await this.llm.chat(
      '',
      [{ role: 'user', content: prompt }],
      {
        temperature: 0.1,
        max_tokens: 500,
        profile: 'appraisal' as const,
        structured: true,
      },
    );

    try {
      const jsonMatch = rawResponse.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return [];

      const parsed: unknown = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(parsed)) return [];

      const VERDICTS = ['new', 'same', 'corrects'] as const;

      return parsed
        .filter(
          (row): row is Record<string, unknown> =>
            typeof row === 'object' && row !== null,
        )
        .filter(
          (row) =>
            typeof row.subject === 'string' &&
            typeof row.claim === 'string' &&
            row.claim.trim().length > 0,
        )
        .map((row): ExtractedClaim => {
          const verdict = VERDICTS.find((v) => v === row.verdict);
          const index =
            typeof row.correctsIndex === 'number' &&
            Number.isInteger(row.correctsIndex) &&
            row.correctsIndex >= 1 &&
            row.correctsIndex <= known.length
              ? row.correctsIndex
              : undefined;

          return {
            subject: row.subject as string,
            claim: row.claim as string,

            verdict: verdict ?? 'new',
            correctsIndex: index,
          };
        })

        .filter((claim) => isAboutThem(claim.claim))

        .filter((claim) => !isAViewNotAFact(claim.claim))

        .map((claim) =>
          claim.verdict !== 'new' && claim.correctsIndex === undefined
            ? { ...claim, verdict: 'new' as const }
            : claim,
        );
    } catch (err) {
      this.logger.warn(
        `Claim extraction returned unparseable JSON, storing none: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }

  private async extractLearned(
    messages: RawMessage[],
    alreadyKnows: readonly string[],
    lookedUp: readonly string[] = [],
  ): Promise<Learned[] | null> {
    const transcript = this.formatTranscript(messages);

    const searched = lookedUp.length
      ? lookedUp.map((query) => `  - ${query}`).join('\n')
      : '  (nothing)';

    const when = dayOf(messages[messages.length - 1]?.timestamp);

    const known = alreadyKnows.length
      ? alreadyKnows.map((fact, i) => `  ${i + 1}. ${fact}`).join('\n')
      : '  (nothing yet)';

    const prompt = `You are reading a conversation and noting what the ASSISTANT learned about THE WORLD.

Return a JSON array of objects:
  {"subject": "...", "fact": "...", "source": "told", "shelf": "never"}

Add "correctsIndex": N only when a finding REPLACES one of the facts under
ALREADY KNOWS -- the bridge has reopened, the match was rescheduled, the shop
has moved. N is **the number printed beside that fact in the list**, counting
from 1. Copy the number you can see; do not count the lines yourself.

    ALREADY KNOWS:
      1. Arsenal beat United three-one.
      2. The Elm Street bridge is shut until March.

    they are told the bridge reopened early
      -> {"subject": "the Elm Street bridge", "fact": "The Elm Street bridge
          has reopened.", "source": "told", "shelf": "never",
          "correctsIndex": 2}
    they are told Arsenal won again, two nil
      -> no correctsIndex. Two results in the same season are both true, and
         retiring the first loses something nothing puts back.

Getting this wrong retires something true, so leave it out when unsure.

  subject: one or two words for what it is about. "football", "the bridge", "Dune".
  fact:    one plain sentence in the THIRD PERSON, as the assistant would
           think it later: "Arsenal beat United three-one on Saturday."
  shelf:   how long this stays worth repeating as CURRENT. Most facts are
           "never" -- a result does not become false, it just stops being
           news. Use the others only where being out of date would make the
           assistant wrong rather than merely behind:
             days   - what is on tonight, who is playing this weekend
             weeks  - what is in cinemas, a shop's opening times
             months - a road closed until spring, a season's fixtures
             never  - results, releases, facts about people and places
  source:  told      - the USER told them. Most of them are this.
           lived     - the ASSISTANT was there: something they saw for
                       themselves that is a fact about the world.
           looked_up - it answers one of the SEARCHES below. Only use this
                       for those; you cannot tell from a sentence alone
                       whether somebody looked something up.

The bar is what a person would still KNOW next week, not what was discussed.
Things they could bring up later, or would be annoyed to be told twice.

Do NOT include:
  - anything about the ASSISTANT themselves - their job, their family, their
    mood, their plans. That is recorded elsewhere.
  - anything about the USER - their name, their job, their sister, their dog.
    That is also recorded elsewhere. This is the world, not the two of them.
  - anything in ALREADY KNOWS below, in any wording, unless it CONTRADICTS
    one of them -- that is a correction, and the one case where repeating a
    subject is right
  - the weather, or what either of them was doing while they talked
  - what somebody thinks about a thing, as opposed to the thing
  - ANYTHING SAID INSIDE A GAME, STORY OR ROLEPLAY the two of them are
    playing. If they agreed to act out a scene, nothing said in character is
    a fact about anything. Look for the agreement to play ("you be the X"),
    not for how sincere the line sounds. Most scenes are cut out before you
    see them; this is a backstop for the ones that were not, and it is known
    to be a weak one.

Good:  {"subject": "football", "fact": "Arsenal beat United three-one on Saturday.", "source": "told", "shelf": "never"}
       -- a result is true forever. It only stops being news.
Good:  {"subject": "the Elm Street bridge", "fact": "The Elm Street bridge is shut until March.", "source": "told", "shelf": "months"}
       -- true now, wrong in April, and wrong in a way that matters.
Good:  {"subject": "Dune", "fact": "The third Dune film came out on the 12th.", "source": "told", "shelf": "never"}
       -- it came out, and it stays come out. "It is only in cinemas" would
          be "weeks"; the release itself is permanent.
Bad:   {"subject": "sister", "fact": "Their sister is unwell."}
       -- about the user, not about the world.
Bad:   {"subject": "weather", "fact": "It was raining on Tuesday."}
       -- nobody still knows this next week.

Dates must survive being read later. The conversation below happened on
${when}, and "last night" or "on Saturday" means
nothing to somebody reading it in six months -- so write the date itself when
the conversation makes it clear, and leave time out entirely when it does not.
"Arsenal won on the 20th" keeps. "Arsenal won last night" quietly becomes a
lie.

Write down ONLY what was actually said. Do not complete it, tidy it up or
fill in the part nobody mentioned. "Arsenal put three past United" says what
Arsenal scored and says nothing about United, so "Arsenal beat United
three-nil" is a different fact and a wrong one. If a detail was not stated,
leave it out. A half-known fact is still worth having; a confidently wrong
one is worse than not knowing at all, because the assistant will say the user
told them so.

Write about the world. A sentence that begins "You" or "Your" is addressed to
the assistant, which means it belongs somewhere else, and will be discarded.

SEARCHES THE ASSISTANT RAN during this conversation. A fact that answers one
of these has source "looked_up". If this list says (nothing), then no fact
here has that source:
${searched}

ALREADY KNOWS:
${known}

Conversation:
${transcript}

Learned (JSON array only, no explanation):`;

    const rawResponse = await this.llm.chat(
      '',
      [{ role: 'user', content: prompt }],
      {
        temperature: 0.1,
        max_tokens: 500,
        profile: 'appraisal' as const,
        structured: true,
      },
    );

    try {
      const jsonMatch = rawResponse.match(/\[[\s\S]*\]/);

      if (!jsonMatch) return null;

      return toLearnedList(JSON.parse(jsonMatch[0]), alreadyKnows.length);
    } catch (err) {
      this.logger.warn(
        `Learned extraction returned unparseable JSON, keeping what the batch already had: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  private async extractFacts(messages: RawMessage[]): Promise<string[]> {
    const transcript = this.formatTranscript(messages);

    const prompt = `You are extracting long-term facts about a user from a conversation.
Return a JSON array of short, plain-English fact strings about the USER only.
Only include facts that would still be relevant in future conversations.
Examples: "User's name is Alex", "User has a dog named Milo", "User works night shifts".

Do NOT include anything said inside a game, story or roleplay the two of them
are playing. If they agreed to act out a scene, nothing said in character is a
fact about anybody. This is a backstop and it is known to be a weak one --
most scenes are cut out before you see them -- so apply it to whatever is
left rather than relying on it.

A fact needs the USER to have asserted it about themselves. What the
assistant said, agreed with or went along with is not evidence about the
user, and neither is what the user got the assistant to say. Record the
user's own preferences and opinions where they stated them -- those are
theirs. Do not record a shared view, a settled argument, or anybody having
been persuaded:

  Yes: User prefers Manhattan to Brooklyn.
  No:  The user persuaded the assistant that Manhattan is better.
  No:  They agree Manhattan is better.
  No:  The assistant came round to the view the user holds on Manhattan.

If there are no meaningful facts, return an empty array: []

Conversation:
${transcript}

Facts (JSON array only, no explanation):`;

    const rawResponse = await this.llm.chat(
      '',
      [{ role: 'user', content: prompt }],
      {
        temperature: 0.1,
        max_tokens: 500,

        profile: 'appraisal' as const,
        structured: true,
      },
    );

    try {
      const jsonMatch = rawResponse.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return [];

      const parsed: unknown = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(parsed)) return [];

      return parsed.filter(
        (fact): fact is string =>
          typeof fact === 'string' && fact.trim().length > 0,
      );
    } catch (err) {
      this.logger.warn(
        `Fact extraction returned unparseable JSON, storing none: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }

  private async embedOnce(text: string): Promise<number[] | null> {
    try {
      const [vector] = await this.embedder.generate([text]);

      return vector ?? null;
    } catch (err) {
      this.logger.warn(
        `Could not embed the query, falling back to text: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );

      return null;
    }
  }

  private async queryCollection(
    collection: Collection,
    collectionName: string,
    where: Where,
    scopeLabel: string,
    query: string,
    maxResults: number,
    queryVector?: number[] | null,
  ): Promise<string[]> {
    try {
      const results = await collection.query({
        ...(queryVector
          ? { queryEmbeddings: [queryVector] }
          : { queryTexts: [query] }),
        nResults: maxResults,
        where,
      });

      const docs = (results.documents[0] ?? []).filter(
        (document): document is string => document !== null,
      );

      this.logger.debug(
        `queryCollection(${collectionName}, ${scopeLabel}): ${docs.length} results`,
      );

      return docs;
    } catch (err) {
      this.logger.warn(
        `Memory query failed [${collectionName}, scope=${scopeLabel}]: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }

  private async extractBetween(
    real: RawMessage[],
    input: {
      known: readonly BetweenItem[];
      userName: string | null;
      companionName: string;
    },
  ): Promise<PlacedBetween> {
    const lines = real.map((m) => ({ role: m.role, content: m.content }));
    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: buildBetweenPrompt({ lines, ...input }),
        },
      ],
      {
        temperature: 0.1,
        max_tokens: 600,
        profile: 'appraisal' as const,
        structured: true,
      },
    );
    const found = readBetween(extractJson(raw, 'object'), {
      lines,
      ...input,
    });

    const place = (line: number) => {
      const message = real[line - 1] as RawMessage & { seq?: unknown };
      return {
        at: new Date(message.timestamp),
        seq: typeof message.seq === 'number' ? message.seq : null,
        role: message.role,
      };
    };

    return {
      used: found.used.map((u) => {
        const { at, seq } = place(u.line);
        return { itemId: input.known[u.known].id, at, seq };
      }),
      added: found.added.map((a) => {
        const { at, seq, role } = place(a.line);
        return {
          kind: a.kind,
          words: a.words,
          about: a.about,
          coinedBy:
            role === 'user' ? ('user' as const) : ('companion' as const),
          take: a.take,
          at,
          seq,
        };
      }),
      takes: found.takes.map((t) => ({
        itemId: input.known[t.known].id,
        take: t.take,
      })),
    };
  }

  private formatTranscript(messages: RawMessage[]): string {
    return messages
      .map(
        (message) =>
          `${message.role === 'user' ? 'User' : 'Companion'}: ${message.content}`,
      )
      .join('\n');
  }
}
