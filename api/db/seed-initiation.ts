import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import {
  companions,
  conversations,
  dailyEvents,
  emotionalState,
  messages,
  users,
} from './schema';

const DEV_EMAIL =
  process.env.DEV_USER_EMAIL?.trim().toLowerCase() || 'dev@example.com';

const TAG = 'seed:initiation';

const HOUR = 60 * 60 * 1000;

interface Case {
  companion: string;

  aim: string;
  why: string;

  messages: { role: 'user' | 'assistant'; content: string; hoursAgo: number }[];
  state: Record<string, unknown>;
  event?: { activity: string; weight: number };
}

const CASES: Case[] = [
  {
    companion: 'Sap',
    aim: 'daily_event',
    why:
      'Something happened to her today that she has not told them about. ' +
      'Weight 8 clears WORTH_A_MESSAGE (5) comfortably, and Sap has the ' +
      'highest initiative on the roster at 0.85, so this is the branch most ' +
      'likely to actually fire.',
    messages: [
      { role: 'user', content: 'morning', hoursAgo: 30 },
      { role: 'assistant', content: 'morning you', hoursAgo: 29.9 },
      { role: 'user', content: 'off to work, talk later', hoursAgo: 29.8 },
      { role: 'assistant', content: 'have a good one', hoursAgo: 29.7 },
    ],
    state: {
      warmth: 70,
      energy: 60,
      guard: 20,
      inhibition: 35,
      closeness: 55,
      trustScore: 0.8,
      interactionCount: 40,
    },
    event: {
      activity: 'the gallery said yes to two of her pieces for the winter show',
      weight: 8,
    },
  },
  {
    companion: 'Andrea',
    aim: 'check_in',
    why:
      'Two days of silence and nothing of her own to report. `checkInUrge` ' +
      'needs dominance >= 0.4 and Andrea is authored at 0.85, which is the ' +
      'whole reason this branch is hers -- checking up on somebody is a ' +
      'liberty, and she is the one who takes it.',
    messages: [
      { role: 'user', content: 'that was a good one, thanks', hoursAgo: 48.2 },
      { role: 'assistant', content: 'anytime', hoursAgo: 48 },
    ],
    state: {
      warmth: 60,
      energy: 55,
      guard: 25,
      inhibition: 40,
      closeness: 50,
      trustScore: 0.75,
      interactionCount: 35,
    },
  },
  {
    companion: 'Ember',
    aim: 'repair',
    why:
      'They apologised and it has not been put right. Two things have to ' +
      'hold at once and they pull against each other: `repairUrge` needs an ' +
      'apology echo above 0.1, which at a two-hour half-life means the ' +
      'apology is under about 6.6h old, and `blockedBy` needs at least 3h ' +
      'since anyone spoke. So it sits in that window at 4h. Estrangement ' +
      'lands near 0.20 -- over STILL_SORE (0.15), well under FINISHED (0.7), ' +
      'which would block her instead. Ember because she is the one who wants ' +
      'it mended: conflictActivation -0.3 against Sap at +0.55.',
    messages: [
      {
        role: 'user',
        content: 'that was out of order, i am sorry',
        hoursAgo: 4.1,
      },
      { role: 'assistant', content: 'ok', hoursAgo: 4 },
    ],
    state: {
      warmth: 35,
      energy: 45,
      guard: 55,
      inhibition: 55,
      closeness: 40,

      trustScore: 0.15,

      interactionCount: 8,
      recentBids: [{ bid: 'apology', age: 4 * HOUR }],
    },
  },
  {
    companion: 'Maze',
    aim: 'quiet (control)',
    why:
      'They were talking twenty minutes ago, so SETTLE_MS (3h) must stop ' +
      'her. A seed where everything fires proves nothing -- this is the one ' +
      'that has to come back quiet. Note she is also in her own night for ' +
      'most of the UTC day (Asia/Manila), so whichever block the dry run ' +
      'reports, it should never be a decision to send.',
    messages: [
      { role: 'user', content: 'haha ok that is fair', hoursAgo: 0.4 },
      { role: 'assistant', content: 'told you', hoursAgo: 0.33 },
    ],
    state: {
      warmth: 65,
      energy: 70,
      guard: 20,
      inhibition: 30,
      closeness: 45,
      trustScore: 0.7,
      interactionCount: 25,
    },
  },
  {
    companion: 'Brielle',
    aim: 'daily_event',
    why:
      'Big news she has not told them yet, which is exactly when she texts ' +
      'first. Weight 8 clears WORTH_A_MESSAGE (5), and her initiative is ' +
      '0.8, second only to Sap. No schedule, so nothing rests her.',
    messages: [
      { role: 'user', content: 'gm, busy day?', hoursAgo: 26 },
      {
        role: 'assistant',
        content: 'SO busy. four clients back to back 😭 talk later',
        hoursAgo: 25.9,
      },
    ],
    state: {
      warmth: 78,
      energy: 72,
      guard: 25,
      inhibition: 35,
      closeness: 50,
      trustScore: 0.75,
      interactionCount: 30,
    },
    event: {
      activity:
        'she toured a storefront for the studio today and the landlord said it could be hers by spring',
      weight: 8,
    },
  },
  {
    companion: 'Dani',
    aim: 'check_in',
    why:
      'Two days quiet, nothing of her own to report. Dominance 0.8 clears ' +
      'the 0.4 that checkInUrge needs, and checking on people unasked is ' +
      'the whole character. Her schedule rests her overnight Eastern and ' +
      'busies her through morning classes, so read this as a rate across ' +
      'the day rather than any single tick.',
    messages: [
      { role: 'user', content: 'ok ok i will drink water', hoursAgo: 49 },
      { role: 'assistant', content: 'good. proud of you', hoursAgo: 48.9 },
    ],
    state: {
      warmth: 68,
      energy: 70,
      guard: 30,
      inhibition: 30,
      closeness: 45,
      trustScore: 0.7,
      interactionCount: 28,
    },
  },
  {
    companion: 'Solène',
    aim: 'repair',
    why:
      'They apologised and it has not been put right. Same window as ' +
      'Ember: the apology echo needs to be under about 6.6h old and ' +
      'blockedBy needs 3h of quiet, so 4h. Solène because she withdraws ' +
      'rather than escalates (conflictActivation -0.2) and wants it mended ' +
      'quietly, on her terms.',
    messages: [
      {
        role: 'user',
        content: 'i was rude earlier. i am sorry',
        hoursAgo: 4.1,
      },
      { role: 'assistant', content: 'Noted.', hoursAgo: 4 },
    ],
    state: {
      warmth: 38,
      energy: 45,
      guard: 62,
      inhibition: 58,
      closeness: 35,

      trustScore: 0.15,
      interactionCount: 8,
      recentBids: [{ bid: 'apology', age: 4 * HOUR }],
    },
  },
  {
    companion: 'Mika',
    aim: 'quiet (control)',
    why:
      'They were talking twenty minutes ago, so SETTLE_MS (3h) must stop ' +
      'her, and most of the day she is on a night shift or asleep after ' +
      'one in Pacific time. Whatever block the dry run names, it should ' +
      'never be a decision to send.',
    messages: [
      { role: 'user', content: 'go to sleep lol', hoursAgo: 0.4 },
      {
        role: 'assistant',
        content: 'trying. miso is on my face',
        hoursAgo: 0.33,
      },
    ],
    state: {
      warmth: 55,
      energy: 30,
      guard: 50,
      inhibition: 55,
      closeness: 40,
      trustScore: 0.6,
      interactionCount: 20,
    },
  },
  {
    companion: 'Akiko',
    aim: 'quiet (low-initiative control)',
    why:
      'Two days of silence and nothing of her own to report, the same shape ' +
      'as Dani and Andrea. It must still come back quiet: checkInUrge needs ' +
      'dominance >= 0.4 and Akiko is authored at 0.1, initiative 0.15. She ' +
      'is alone more than she means to be precisely because she will not be ' +
      'the one to ask. A send here would be the bug.',
    messages: [
      { role: 'user', content: 'night, talk soon', hoursAgo: 49 },
      { role: 'assistant', content: 'goodnight', hoursAgo: 48.9 },
    ],
    state: {
      warmth: 62,
      energy: 48,
      guard: 55,
      inhibition: 70,
      closeness: 40,
      trustScore: 0.7,
      interactionCount: 26,
    },
  },
  {
    companion: 'Dawn',
    aim: 'check_in',
    why:
      'Two days quiet with nothing new on her side. Dominance 0.6 clears ' +
      'the 0.4 checkInUrge needs, and initiative 0.65 means she takes it. ' +
      'She is bored, and somebody she was enjoying has gone silent.',
    messages: [
      { role: 'user', content: 'ok you win that one', hoursAgo: 48.5 },
      { role: 'assistant', content: 'I usually do', hoursAgo: 48.4 },
    ],
    state: {
      warmth: 64,
      energy: 60,
      guard: 30,
      inhibition: 38,
      closeness: 45,
      trustScore: 0.7,
      interactionCount: 30,
    },
  },
  {
    companion: 'Blue',
    aim: 'daily_event',
    why:
      'Something happened today worth telling them about. Weight 7 clears ' +
      'WORTH_A_MESSAGE (5); initiative 0.55, so expect it at a lower rate ' +
      'than Sap or Brielle.',
    messages: [
      { role: 'user', content: 'good luck at practice', hoursAgo: 27 },
      { role: 'assistant', content: 'thank you!! ill need it', hoursAgo: 26.9 },
    ],
    state: {
      warmth: 70,
      energy: 65,
      guard: 35,
      inhibition: 45,
      closeness: 45,
      trustScore: 0.72,
      interactionCount: 28,
    },
    event: {
      activity:
        'she landed the tumbling pass she has been failing for three weeks, clean, in front of her old coach',
      weight: 7,
    },
  },
  {
    companion: 'Darek',
    aim: 'daily_event',
    why:
      'A story from last night behind the bar that he has not told them. ' +
      'Weight 6 clears WORTH_A_MESSAGE (5) narrowly, and his initiative is ' +
      'middling at 0.5. His schedule has him asleep until late morning and ' +
      'working evenings in Chicago time, so read this as a rate.',
    messages: [
      { role: 'user', content: 'have a good shift', hoursAgo: 28 },
      { role: 'assistant', content: 'appreciate you', hoursAgo: 27.9 },
    ],
    state: {
      warmth: 60,
      energy: 52,
      guard: 28,
      inhibition: 35,
      closeness: 40,
      trustScore: 0.7,
      interactionCount: 24,
    },
    event: {
      activity:
        'a regular proposed to his girlfriend at the bar last night and she said yes, and the whole place bought them a round',
      weight: 6,
    },
  },
  {
    companion: 'Nour',
    aim: 'repair',
    why:
      'They apologised four hours ago and it has not been put right. Same ' +
      'window as Ember and Solène. Nour because she withdraws when hurt ' +
      '(conflictActivation -0.05) but will not leave something unsaid that ' +
      'matters to her.',
    messages: [
      {
        role: 'user',
        content: 'i shouldnt have said that. sorry',
        hoursAgo: 4.1,
      },
      { role: 'assistant', content: 'ok', hoursAgo: 4 },
    ],
    state: {
      warmth: 50,
      energy: 45,
      guard: 60,
      inhibition: 58,
      closeness: 35,

      trustScore: 0.15,
      interactionCount: 8,
      recentBids: [{ bid: 'apology', age: 4 * HOUR }],
    },
  },
  {
    companion: 'Paloma',
    aim: 'check_in',
    why:
      'Two days of silence and nothing of her own to report. checkInUrge ' +
      'needs dominance >= 0.4 and Paloma is authored at 0.65: asking ' +
      'whether you ate is how she asks whether you are okay, and she does ' +
      'not wait to be invited. Mostly fires in the afternoon her time, ' +
      'before service, since she is asleep or on the line otherwise.',
    messages: [
      { role: 'user', content: 'ok fine i ate a salad', hoursAgo: 49 },
      {
        role: 'assistant',
        content: 'a salad is not a meal but i will allow it',
        hoursAgo: 48.9,
      },
    ],
    state: {
      warmth: 62,
      energy: 60,
      guard: 35,
      inhibition: 40,
      closeness: 45,
      trustScore: 0.7,
      interactionCount: 30,
    },
  },
  {
    companion: 'Hannah',
    aim: 'daily_event',
    why:
      'Something happened that she wants to tell somebody, which is the ' +
      'whole point of her evening. Weight 7 clears WORTH_A_MESSAGE (5). ' +
      'Initiative 0.45 makes it a modest rate, and her schedule keeps it ' +
      'mostly to her two hours after Oliver is asleep.',
    messages: [
      { role: 'user', content: 'night hannah', hoursAgo: 26 },
      { role: 'assistant', content: 'Goodnight! Sleep well.', hoursAgo: 25.9 },
    ],
    state: {
      warmth: 68,
      energy: 42,
      guard: 40,
      inhibition: 55,
      closeness: 40,
      trustScore: 0.7,
      interactionCount: 25,
    },
    event: {
      activity:
        'Oliver lost his first tooth at breakfast and asked her what the going rate is these days',
      weight: 7,
    },
  },
  {
    companion: 'Margo',
    aim: 'repair',
    why:
      'They apologised four hours ago and it has not been put right. Same ' +
      'window as Ember, Solène and Nour. Margo because hurt makes her go ' +
      'flat (conflictActivation -0.25) and say "cool" to everything, so ' +
      'the reach-out, when it comes, is small.',
    messages: [
      {
        role: 'user',
        content: 'that was a crappy thing to say about your band. im sorry',
        hoursAgo: 4.1,
      },
      { role: 'assistant', content: 'cool', hoursAgo: 4 },
    ],
    state: {
      warmth: 34,
      energy: 38,
      guard: 66,
      inhibition: 60,
      closeness: 35,

      trustScore: 0.15,
      interactionCount: 8,
      recentBids: [{ bid: 'apology', age: 4 * HOUR }],
    },
  },
  {
    companion: 'Imogen',
    aim: 'daily_event',
    why:
      'She has news and will absolutely tell somebody, at length. Weight 8 ' +
      'clears WORTH_A_MESSAGE (5). Europe/London, so against a US clock ' +
      'she is often asleep or rowing when the dry run ticks.',
    messages: [
      { role: 'user', content: 'go write your chapter', hoursAgo: 30 },
      {
        role: 'assistant',
        content: 'Yes. Right. Going. Thank you for the push, I needed it.',
        hoursAgo: 29.9,
      },
    ],
    state: {
      warmth: 64,
      energy: 58,
      guard: 40,
      inhibition: 55,
      closeness: 42,
      trustScore: 0.72,
      interactionCount: 28,
    },
    event: {
      activity:
        'her supervisor read the draft of chapter three and called it good, without the word promising',
      weight: 8,
    },
  },
];
async function main() {
  const reset = process.argv.slice(2).includes('--reset');

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema: { companions, conversations } });

  const [user] = await db
    .select({ id: users.id, timezone: users.timezone })
    .from(users)
    .where(eq(users.email, DEV_EMAIL));

  if (!user) {
    console.error(
      `No user ${DEV_EMAIL}. Run \`npm run db:seed\` first -- this script ` +
        'writes conversations for the dev user and does not create one.',
    );
    process.exitCode = 1;
    await pool.end();
    return;
  }

  const roster = await db
    .select({ id: companions.id, name: companions.name })
    .from(companions);
  const byName = new Map(roster.map((c) => [c.name, c.id]));

  const missing = CASES.filter((c) => !byName.has(c.companion));
  if (missing.length) {
    console.error(
      `Missing companions: ${missing.map((c) => c.companion).join(', ')}. ` +
        'Run `npm run db:seed` first.',
    );
    process.exitCode = 1;
    await pool.end();
    return;
  }

  const ids = CASES.map((c) => byName.get(c.companion)!);

  const existing = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.userId, user.id),
        inArray(conversations.companionId, ids),
      ),
    );

  if (existing.length > 0 && !reset) {
    console.error(
      `${existing.length} conversation(s) already exist for ${DEV_EMAIL}. ` +
        'Pass --reset to delete them and their messages, or leave them alone.',
    );
    process.exitCode = 1;
    await pool.end();
    return;
  }

  if (existing.length > 0) {
    await db
      .delete(conversations)
      .where(
        and(
          eq(conversations.userId, user.id),
          inArray(conversations.companionId, ids),
        ),
      );
    await db
      .delete(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, user.id),
          inArray(emotionalState.companionId, ids),
        ),
      );
    await db
      .delete(dailyEvents)
      .where(
        and(
          eq(dailyEvents.userId, user.id),
          inArray(dailyEvents.companionId, ids),
          eq(dailyEvents.blockContext, TAG),
        ),
      );
    console.log(
      `reset: removed ${existing.length} conversation(s) and their state`,
    );
  }

  const now = Date.now();
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR);

  for (const c of CASES) {
    const companionId = byName.get(c.companion)!;

    const [conversation] = await db
      .insert(conversations)
      .values({
        userId: user.id,
        companionId,
        createdAt: at(c.messages[0].hoursAgo),
        updatedAt: at(c.messages[c.messages.length - 1].hoursAgo),
      })
      .returning({ id: conversations.id });

    for (const m of c.messages) {
      await db.insert(messages).values({
        conversationId: conversation.id,
        role: m.role,
        content: m.content,
        createdAt: at(m.hoursAgo),

        readAt: m.role === 'user' ? at(m.hoursAgo) : null,
      });
    }

    await db.insert(emotionalState).values({
      userId: user.id,
      companionId,
      ...c.state,

      updatedAt: new Date(now),
    });

    if (c.event) {
      const date = await herDate(pool, companionId);
      await db.insert(dailyEvents).values({
        userId: user.id,
        companionId,
        date,
        activity: c.event.activity,
        blockContext: TAG,
        emotionalWeight: c.event.weight,
      });
    }

    const last = c.messages[c.messages.length - 1];
    console.log(
      `${c.companion.padEnd(8)} ${c.aim.padEnd(18)} ` +
        `${c.messages.length} messages, last ${last.hoursAgo}h ago (${last.role})` +
        (c.event ? `, 1 untold event weight ${c.event.weight}` : ''),
    );
  }

  console.log('');
  console.log('Now run: npm run sim:initiation');
  await pool.end();
}

async function herDate(pool: Pool, companionId: string): Promise<string> {
  const r = await pool.query<{ d: string }>(
    "select to_char(now() at time zone coalesce(p.timezone, 'UTC'), 'YYYY-MM-DD') as d " +
      'from companions c left join schedule_profiles p on p.companion_id = c.id ' +
      'where c.id = $1',
    [companionId],
  );
  return r.rows[0].d;
}

void main();
