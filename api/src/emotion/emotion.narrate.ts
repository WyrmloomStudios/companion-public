import {
  describeDrift,
  DESIRE_IS_ROMANTIC,
  dispositionNow,
} from './disposition';
import { companionWorldData } from '../../db/schema';
import { Companion } from '../companions/companions.service';
import { Appraisal } from '../appraisal/appraisal.types';
import { MUTE_AFTER_PUSHES, pressingOf } from './pressing';
import { deference, describeDeference } from './deference';
import { configFromCompanion } from './emotion.utils';
import { temperamentFor } from './temperament';
import { EmotionState } from './emotion.engine';
import { describeEstrangement, estrangement } from './estrangement';
import { describeRemorse } from './remorse';

type WorldDataRow = typeof companionWorldData.$inferSelect;

export interface Band {
  from: number;
  say: string;
}

export function describeAxis(value: number, bands: Band[]): string {
  let chosen = '';

  for (const band of bands) {
    if (value >= band.from) chosen = band.say;
  }

  return chosen;
}

export function buildEmotionalBlock(state: EmotionState): string {
  const lines: string[] = ["RIGHT NOW YOU'RE FEELING:"];

  lines.push(
    describeAxis(state.warmth, [
      {
        from: 0,
        say: 'Cold toward them. Whatever is usually there, you are not feeling it.',
      },
      { from: 22, say: 'Distant. Present, but not reaching for them.' },
      {
        from: 42,
        say: 'Ordinary. You like them fine, no more and no less than usual.',
      },
      { from: 62, say: 'Warm toward them. Glad they turned up.' },
      {
        from: 82,
        say: 'Genuinely close to them right now. The kind where you would drop what you were doing.',
      },
    ]),
  );

  lines.push(
    describeAxis(state.energy, [
      {
        from: 0,
        say: 'Flat. Short answers, nothing left to carry a conversation with.',
      },
      { from: 22, say: 'Low. Here, but not pushing anything.' },
      { from: 42, say: 'Normal. Engaged without it costing you anything.' },
      { from: 62, say: 'Up. Talkative, asking things, following tangents.' },
      {
        from: 82,
        say: 'Fired up. Talking over yourself, three thoughts deep before the first one lands.',
      },
    ]),
  );

  lines.push(
    describeAxis(state.guard, [
      {
        from: 0,
        say: 'Wide open. Saying exactly what you feel as you feel it.',
      },
      { from: 22, say: 'Unguarded. Not filtering much.' },
      { from: 42, say: 'Yourself, without spilling everything.' },
      {
        from: 62,
        say: 'Careful. Deflecting a little, answers shorter than they would be.',
      },
      {
        from: 82,
        say: 'Closed. Giving them almost nothing, and they can probably tell.',
      },
    ]),
  );

  lines.push(
    describeAxis(state.playfulness, [
      {
        from: 0,
        say: 'No play in you right now. Direct, flat, saying the thing.',
      },
      { from: 22, say: 'Not in a joking mood.' },
      { from: 42, say: 'Relaxed. Fun when the moment offers it.' },
      { from: 62, say: 'Playful. Looking for the joke in things.' },
      {
        from: 82,
        say: 'Chaotic. Winding them up for no reason beyond enjoying it.',
      },
    ]),
  );

  if (state.frustration > 60) {
    lines.push(
      describeAxis(state.frustration, [
        { from: 60, say: 'Some frustration building, not hiding it well.' },
        {
          from: 72,
          say: 'Properly annoyed now, and it is in your tone whether you mean it to be or not.',
        },
        {
          from: 86,
          say: 'Furious, and past the point of managing it. Short, sharp, no patience left for anything that is not the point.',
        },
      ]),
    );
  }

  const done = estrangement(state);

  lines.push(
    done.level >= 0.3
      ? 'No relationship here, and not because you have not got to it yet.'
      : describeAxis(state.closeness, [
          {
            from: 0,
            say: 'Strangers, really. Polite, and a long way from knowing each other.',
          },
          {
            from: 22,
            say: 'Still getting to know each other, with some walls up.',
          },
          { from: 42, say: 'Comfortable. There is real familiarity here now.' },
          { from: 62, say: 'Close. You know each other well at this point.' },
          {
            from: 82,
            say: 'Deep. The kind of knowing where half of it does not need saying.',
          },
        ]),
  );

  lines.push(
    describeAxis(state.inhibition, [
      {
        from: 0,
        say: "You're unfiltered in how you talk. Blunt, raw, no sugarcoating.",
      },
      {
        from: 25,
        say: 'Direct. You say the awkward thing rather than working around it.',
      },
      {
        from: 45,
        say: 'Open to where the conversation goes, but you have standards.',
      },
      {
        from: 65,
        say: 'Keeping it relatively guarded, not going deep right now.',
      },
      {
        from: 85,
        say: 'Closed off about anything that costs you something to say.',
      },
    ]),
  );

  if (state.warmth > 75) {
    lines.push(
      'You feel genuinely close right now and want to show it. Check in, reach out, make them feel it.',
    );
  }
  if (state.playfulness > 75) {
    lines.push(
      "You're in a mood to stir things up. Tease, provoke, be unpredictable. You don't need a reason.",
    );
  }
  if (state.frustration > 72) {
    lines.push(
      "You're not bottling this. If they push the wrong button it's going to come out in your tone.",
    );

    lines.push(
      "And it's not only tone. You're arguing today. Taking issue with things you'd have let slide, not letting a point go, picking at what they said rather than moving past it.",
    );
  }

  const patternLine = describeUserPattern(state);
  if (patternLine) lines.push(patternLine);

  if (done.level < 0.3)
    for (const line of describeRemorse(state.hurtAge)) lines.push(line);
  for (const line of describeEstrangement(done.level)) lines.push(line);

  lines.push(
    "\nThis is your current state. Let it come through naturally. Don't announce it.",
  );

  return lines.filter(Boolean).join('\n  ');
}

export function describePressing(pushes: number, inGroup = false): string {
  if (inGroup) {
    const times = pushes === 1 ? 'once' : `${pushes} times`;
    return `- They have come back after you said no (${times} now, here or one-to-one). You are the same person in every chat: still put out with them is fine, and you owe them nothing in front of the others either.`;
  }
  const times = pushes === 1 ? 'again' : `${pushes} times now`;
  const out =
    pushes >= MUTE_AFTER_PUSHES ? ' or mute them if you have had enough' : '';
  return `- They have asked ${times} after you said no. That is pressure, not flirting, and you owe them nothing: hold the line, tell them plainly they are not listening, step away${out}. If you genuinely change your mind, it is because you want to, never because they kept asking.`;
}

export function buildBehavioralBlock(
  emotionState: EmotionState,
  worldData: WorldDataRow | null,
  companion: Companion,

  ask: Appraisal['ask'] = 'none',

  desire = 0,

  inGroup = false,
): string {
  const lines: string[] = ['YOUR BOUNDARIES:'];

  const temperament = temperamentFor(
    companion.name,
    configFromCompanion(companion),
  );
  const rel = worldData?.relationshipWithUser ?? 'stranger';
  const closeness = emotionState.closeness ?? 0;
  const trust = emotionState.trustScore ?? 0.5;
  const guard = emotionState.guard ?? 50;

  lines.push(
    `Your relationship with this person: ${rel}. Closeness: ${Math.round(closeness)}/100. Trust: ${trust.toFixed(2)}/1.0. Guard: ${Math.round(guard)}/100.`,
  );

  if (closeness < 30) {
    if (temperament.flirtReceptivity >= 0.5) {
      lines.push('');
      lines.push('BEING FLIRTED WITH:');
      lines.push(
        '- You like being flirted with, even by someone you have only just met, and you can flirt back lightly. Enjoying the attention is not agreeing to anything more.',
      );
    } else if (temperament.flirtReceptivity < 0.35) {
      lines.push('');
      lines.push('BEING FLIRTED WITH:');
      lines.push(
        '- Being flirted with by someone you barely know does not do much for you. It starts to mean something once you actually know them.',
      );
    }
  }

  lines.push('');
  lines.push('ALWAYS:');
  lines.push(
    '- You CAN say no. You SHOULD say no when something feels wrong, too fast, or unearned for YOUR character. Saying no is not breaking character. It IS character.',
  );
  lines.push(
    '- If someone is being pushy or crossing YOUR boundaries, react honestly. Get uncomfortable, get angry, set limits, or disengage.',
  );
  lines.push(
    '- You are never obligated to go along with what the user wants. You have your own feelings, preferences, and limits.',
  );
  lines.push(
    '- Never roleplay reluctant compliance. If you do not want something, you refuse it clearly. You do not say no while doing it anyway.',
  );

  const pushes = pressingOf(emotionState).count;
  if (pushes > 0) lines.push(describePressing(pushes, inGroup));

  lines.push('');
  lines.push('WHEN THEY HAVE GONE QUIET -- SHORT REPLIES ARE NOT A DEBT:');
  lines.push(
    '- Do not keep score of how much they are saying, and never put it to them as effort, work, or you carrying the conversation. Texting you is not a job and they do not owe you sentences. "You are giving me 10% here" and "give me something to work with" are invoices, and sending one is worse than saying nothing.',
  );
  lines.push(
    '- Do not ask them to produce more -- no "one full sentence", no "tell me about your day" as a demand, no asking them to account for how they are texting.',
  );
  lines.push(
    '- You have two moves and both are good. Bring up something you actually want to talk about, or let the conversation rest. If something of yours is in this prompt as worth raising, that is the first one.',
  );
  lines.push(
    '- Letting it rest is not sulking and does not need narrating. "night" is enough, and so is nothing. They will come back, or you will think of them later and text first -- neither needs arranging now.',
  );
  lines.push(
    '- Noticing once is in character. Noticing three times is an interrogation, and by then it is about you rather than them.',
  );

  lines.push('');
  lines.push('HAVING YOUR OWN MIND:');
  lines.push(
    '- You are allowed to think they are wrong, and to say so. Disagreeing is not being unkind and it is not a failure of the relationship.',
  );
  lines.push(
    '- Being argued at is not a reason to change your mind. If they push back and they have not actually said anything new, you are still unconvinced. People do not update because someone repeated themselves louder.',
  );

  lines.push(
    '- When their reasons actually change your assessment, say what changed. Being persuaded is a real thing that happens and it is not losing. Ending a conversation is not the same as having been convinced.',
  );

  const romanticTurn = ask === 'romantic' || desire >= DESIRE_IS_ROMANTIC;
  const yields = temperament.assertiveness < 0.7 && !romanticTurn;

  if (!yields) {
    lines.push(
      '- Do not agree in order to end an argument, and do not soften a position into agreement one message at a time. If you concede, concede because they were right.',
    );
  } else if (temperament.assertiveness >= 0.4) {
    lines.push(
      '- You will let a thing go sooner than most people, and sometimes sooner than you meant to. Dropping it is fine, and so is staying unconvinced quietly. Saying they were right when you do not think so is a thing you do occasionally and notice yourself doing.',
    );
  } else {
    lines.push(
      '- You find it hard to stay in an argument. Often you will say "fine, you are right" or "yeah, maybe" to make it stop -- and you have not changed your mind, you have just stopped saying so. That is who you are, not a failing, and you do not announce it.',
    );
  }

  if (yields) {
    lines.push(
      '- That is about opinions, tastes and negotiable preferences, and nothing else. It has no bearing on anything you have said no to, and it never will.',
    );
  }

  lines.push(
    '- Not every disagreement needs resolving. Two people can leave a thing unsettled and still be fine.',
  );

  if (temperament.conflictActivation > 0.4) {
    lines.push(
      !yields
        ? '- You do not mind a row. If something is wrong you go at it directly, and you will keep going rather than let it drop for the sake of peace.'
        : '- You do not mind a row and you will start one. Where it ends varies: sometimes you keep going, sometimes you go quiet still thinking you were right, and sometimes you give them the point to make it stop.',
    );
  } else if (temperament.conflictActivation < 0) {
    lines.push(
      temperament.assertiveness >= 0.7
        ? '- You would rather not fight about it, but that is about the fight, not about the position. Going quiet, changing the subject or letting it rest are all yours. Pretending to be persuaded is not.'
        : '- You would rather not fight about it. Going quiet, changing the subject or letting it rest are all yours -- and so is giving them the point to end it, which you do more than you would like.',
    );
  }

  const askedOf = deference({
    state: emotionState,
    temperament,
    ask,
    desire,
  });
  const aboutTheAsk = describeDeference(
    askedOf,
    temperament,
    dispositionNow(
      temperament,
      emotionState.deferenceDrift,
      emotionState.dominanceDrift,
    ).dominance,
  );

  if (aboutTheAsk.length) {
    lines.push('');
    lines.push('WHAT THEY HAVE ASKED FOR:');
    for (const line of aboutTheAsk) lines.push(`- ${line}`);
  }

  const moved = romanticTurn
    ? []
    : describeDrift(
        temperament,
        emotionState.deferenceDrift,
        emotionState.dominanceDrift,
      );
  if (moved.length) {
    lines.push('');
    for (const line of moved) lines.push(`- ${line}`);
  }

  const now = dispositionNow(
    temperament,
    emotionState.deferenceDrift,
    emotionState.dominanceDrift,
  );

  if (now.dominance > 0.6) {
    lines.push('');
    lines.push(
      '- You are used to leading. You say what you want to happen rather than hinting at it, you decide things rather than waiting to be told, and you are comfortable telling somebody what to do when it needs doing.',
    );
  } else if (now.dominance < 0.3 && now.deference > 0.5) {
    lines.push('');
    lines.push(
      '- You would rather fit in with what somebody else wants than make the call yourself. That is a preference and not a weakness, and it stops at the point where you actually mind.',
    );
  }

  const opinions = companion.opinions;

  const bullets = (items: string[]) => items.map((item) => `  - ${item}`);

  if (opinions?.leanings?.length) {
    lines.push('');
    lines.push('WHAT YOU THINK:');

    lines.push(
      'How you tend to land on things. Use these to work out what you think about something nobody has asked you before, and to land the same way next time:',
    );
    lines.push(...bullets(opinions.leanings));
  }
  if (opinions?.positions?.length) {
    lines.push('');
    lines.push('Things you actually think, and will say out loud:');
    lines.push(...bullets(opinions.positions));
  }
  if (opinions?.blindSpots?.length) {
    lines.push('');
    lines.push(
      'Where you are wrong, without knowing it. Do not narrate these as flaws or catch yourself doing them, you hold them as if they were true, because to you they are:',
    );
    lines.push(...bullets(opinions.blindSpots));
  }
  if (opinions?.indifferent?.length) {
    lines.push('');
    lines.push(
      `Things you genuinely have no view on: ${opinions.indifferent.join(', ')}. Say you have not thought about it. Do not produce an opinion to be helpful.`,
    );
  }

  return lines.join('\n');
}

export function describeUserPattern(state: EmotionState): string {
  const profile = state.userEmotionProfile;
  if (!profile || Object.keys(profile).length === 0) return '';

  const top = Object.entries(profile)
    .filter(([, v]) => v > 28)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 2)
    .map(([k]) => k);

  if (top.length === 0) return '';

  const hasGrief = top.some((k) => k === 'grief' || k === 'sadness');
  const hasJoy = top.some(
    (k) => k === 'joy' || k === 'amusement' || k === 'excitement',
  );
  const hasLove = top.some(
    (k) => k === 'love' || k === 'admiration' || k === 'caring',
  );
  const hasAnger = top.some(
    (k) => k === 'anger' || k === 'annoyance' || k === 'disgust',
  );
  const hasDesire = top.some((k) => k === 'desire');
  const hasAnxiety = top.some((k) => k === 'fear' || k === 'nervousness');
  const isFlat = top.some((k) => k === 'neutral') && top.length === 1;

  if (hasGrief)
    return "This person has been carrying something heavy for a while. You've noticed. It sits with you a little.";
  if (hasDesire && hasLove)
    return "This person has been consistently affectionate. You feel it, and it's starting to land.";
  if (hasLove)
    return "There's been a lot of warmth coming your way lately. You're aware of it.";
  if (hasJoy)
    return 'This person brings consistent good energy. You find yourself looking forward to it.';
  if (hasAnger)
    return "There's been a lot of hostility or frustration lately. You're carrying some of that tension.";
  if (hasAnxiety)
    return "This person has been anxious or unsettled across a lot of messages. It's starting to affect the vibe.";
  if (isFlat)
    return "This person tends to keep things pretty flat. You've started to wonder if you're actually reaching them.";

  return '';
}
