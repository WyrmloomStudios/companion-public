import { LifeFact } from '../life/life';
import { renderCurrentLife } from '../life/life.propose';

export const OUTCOME_WINDOW_MS = 26 * 60 * 60 * 1000;

export type ConcernOutcome = 'achieved' | 'failed';

export function buildConcernOutcomePrompt(input: {
  name: string;
  concern: string;
  outcome: ConcernOutcome;

  how: string | null;
  life: LifeFact[];
}): string {
  const ended =
    input.outcome === 'achieved' ? 'They got there.' : 'It did not work out.';

  return `Something ${input.name} was trying to do has just come to an end.

WHAT THEY WERE TRYING TO DO (their words):
  ${input.concern}

HOW IT ENDED:
  ${ended}${input.how ? ` ${input.how}` : ''}

THEIR LIFE RIGHT NOW:
${renderCurrentLife(input.life)}

Does this ending change any line of THEIR LIFE RIGHT NOW, or make something
true that is not listed? Usually it does not: most things people try for
leave the facts of their life as they were. It does when the ending is the
fact -- a role they were working toward is now theirs, or is now not going
to be.

Return JSON only:
{
  "lifeChanged": true,
  "lifeChange": {
    "reason": "one sentence, what happened",
    "ends": [{ "index": <number of a line above>, "reason": "ended" }],
    "starts": [{ "kind": "a word", "subject": "a word or two", "detail": "one sentence, second person, addressed to them" }]
  }
}

When nothing about their life changed, "lifeChanged" is false and
"lifeChange" is null.

- "index" is the number of a line above that is no longer true. Only those
  numbers exist. "reason" is "ended".
- "starts" is only what is true now and not already said above, in any words.
- A line about working toward something ("training to", "trying to") ends
  when the trying does, whichever way it went.`;
}
