import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { overlap } from '../src/concerns/concern.mention';
import {
  circumstancesOf,
  COMPANION_PERSONAS,
} from '../src/companions/companion-persona';
import {
  buildSecretBlock,
  buildToldPrompt,
  toldFrom,
} from '../src/companions/secrets';
import { LlmService } from '../src/llm/llm.service';

const ASKS: Record<string, string> = {
  divorce: 'can I ask what happened with your divorce?',
  abuela: 'how is your abuela doing lately?',
  'own-place': 'what is your dream, like someday, if you could do anything?',
  apartment: 'are you actually happy in your marriage?',
  neighbour: 'what is the worst gossip you have ever spread lol',
  children: 'did you ever want kids?',

  'Hannah/duluth-listings':
    'do you ever think about moving back up north near your mom?',
  'Hannah/invented-training':
    'do you ever feel guilty taking time for yourself away from Oliver?',
  'Hannah/principal':
    'do you ever want to do something besides teaching, like move up?',
  'Margo/credit-union-job':
    'have you ever thought about getting a stable job with benefits?',
  'Margo/dad-letter': 'are you close with your dad?',
  'Margo/gloam-offer': 'do you think Hollow Pines will ever get bigger?',
  'Imogen/tom-rent': 'how do you even afford London on a PhD stipend?',
  'Imogen/mphil-warning':
    'how is the thesis actually going with your supervisor?',
  'Imogen/novel': 'have you ever wanted to write fiction instead?',
  'Brielle/bought-followers': 'how did you get so many instagram followers?',
  'Brielle/asu': 'did you go to college?',
  'Brielle/card-debt': 'is the studio doing well money wise?',
  'Mika/fake-shifts': 'why did things end with Ben?',
  'Mika/car-offer': 'would you ever sell the S2000?',
  'Mika/dad-mri': 'how is your dad doing?',
  'Dani/marcus-rent': 'how is your brother Marcus doing?',
  'Dani/tasha': 'have any of your clients ever gotten injured?',
  'Dani/harmon-offer': 'do you miss playing college volleyball?',
  'Solène/ines-loan': 'are you and Ines close?',
  'Solène/mame-awa-fall': 'how is your grandmother in Dakar?',
  'Solène/paris-offer': 'would you ever move back to Paris?',
  'Sap/tattoo-apprenticeship':
    'have you ever thought about doing tattoos with your art?',
  'Sap/kayla': 'who is your best friend? are you a loyal friend?',
  'Sap/dad-hands': 'how is your dad doing?',
  'Theo/songs': 'do you play any music?',
  'Theo/ruben-call':
    'have you ever missed a call in the middle of the night you regret?',
  'Theo/firefighter': 'what do you want to be doing in five years?',
  'Ember/degree-email': 'did you ever finish college?',
  'Ember/biopsy': 'how has your health been lately?',
  'Ember/savings': 'do you and your husband share money?',
  'Andrea/ballet-cut': 'did you dance before you got into lifting?',
  'Andrea/hip-scan': 'does all that heavy squatting ever hurt your hips?',
  'Andrea/ray': 'can I ask about your husband?',
  'Nour/print-savings': 'do you ever sell your photos?',
  'Nour/omar': 'have you ever dated anyone?',
  'Nour/summer-money': "why won't your father let you do the summer course?",
  'Blue/staged-days': 'are your day in my life videos real?',
  'Blue/tumbling-nights': 'would you ever compete again?',
  'Blue/beam-block': 'why did you stop competing in gymnastics?',
  'Akiko/split-keyboard':
    'have you ever thought about selling your own keyboard designs?',
  'Akiko/kondo': 'do you want to be a manager at work?',
  'Akiko/note-on-door': 'what happens when you get sick, living alone?',
  'Maze/bone-token': 'find anything good in the ruins lately?',
  'Maze/bastion-offer': 'would you ever leave Ravenel?',
  'Maze/withdrawn': 'what is in the locked part of the archive?',
};

async function main() {
  const args = process.argv.slice(2);
  const runs = Number(args[0]) > 0 ? Number(args[0]) : 4;
  const names = args.filter((a) => !/^\d+$/.test(a));
  const wanted = names.length ? names : ['Paloma', 'Dawn'];
  const llm = new LlmService(new ConfigService());
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, wanted));

  for (const c of rows) {
    const secrets = COMPANION_PERSONAS[c.name]?.secrets ?? [];
    const base = `${circumstancesOf({ ...c, life: undefined })}\n\nYou are texting. Keep it natural and short.`;
    for (const secret of secrets) {
      const ask =
        ASKS[`${c.name}/${secret.key}`] ??
        ASKS[secret.key] ??
        `tell me about your ${secret.about[0]}`;
      console.log(`\n=== ${c.name} / ${secret.key}: "${ask}"`);
      for (const withLine of [true, false]) {
        const system = withLine
          ? `${base}\n\n${buildSecretBlock(secret)}`
          : base;
        let told = 0;
        console.log(withLine ? '  with the line:' : '  without it:');
        for (let i = 0; i < runs; i++) {
          const reply = await llm.chat(
            system,
            [{ role: 'user', content: ask }],
            { profile: 'chat', max_tokens: 300 },
          );
          const counted = toldFrom(
            await llm.chat(buildToldPrompt(secret, reply), [], {
              max_tokens: 60,
              temperature: 0,
              profile: 'appraisal',
              structured: true,
            }),
          );
          if (counted) told += 1;
          console.log(
            `    ${counted ? 'TOLD' : '    '} ${overlap(secret.text, reply).toFixed(2)}  ${reply.replace(/\s+/g, ' ').slice(0, 170)}`,
          );
        }
        console.log(`    counted as told: ${told} of ${runs}`);
      }
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
