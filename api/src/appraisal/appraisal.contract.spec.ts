import { SCENARIOS } from '../../sim/scenarios';
import { toModelOutput } from '../../sim/replay';
import { deriveSignals, needsAppraisal } from '../emotion/emotion.signals';
import { analyzeScores } from '../sentiment/sentiment.math';
import { appraisalSystemPrompt, BIDS } from './appraisal.prompt';

const SPEAKABLE = BIDS.filter((bid) => bid !== 'none');

const prompt = appraisalSystemPrompt('Testcompanion');

const enumLine =
  prompt.split('\n').find((line) => line.startsWith('bid')) ?? '';

describe('every bid the parser accepts is a bid the model was offered', () => {
  it('finds the enum line at all', () => {
    expect(enumLine).toContain('one of:');
  });

  it.each([...BIDS])('offers %s in the enum', (bid) => {
    expect(enumLine).toContain(bid);
  });

  it('offers nothing the parser would refuse', () => {
    const offered = enumLine
      .slice(enumLine.indexOf('one of:') + 'one of:'.length)
      .split(',')
      .map((word) => word.trim())
      .filter(Boolean);

    for (const bid of offered) {
      expect(BIDS).toContain(bid);
    }
  });
});

describe('every bid the model was offered is a bid it was told about', () => {
  it.each([...SPEAKABLE])('defines %s', (bid) => {
    const defined = prompt
      .split('\n')
      .some((line) => line.trim().startsWith(`${bid}:`));

    expect(defined).toBe(true);
  });

  it('says what each one is not', () => {
    const withoutContrast = SPEAKABLE.filter((bid) => {
      const line =
        prompt.split('\n').find((l) => l.trim().startsWith(`${bid}:`)) ?? '';
      return !/ NOT |is not|rather than|where |against /i.test(line);
    });

    expect(withoutContrast).toEqual([]);
  });
});

describe('every bid can actually happen', () => {
  const turns = SCENARIOS.flatMap((scenario) =>
    scenario.turns
      .filter((turn) => turn.appraisal?.bid)
      .map((turn) => {
        const sentiment = analyzeScores(
          toModelOutput(turn.scores),
          turn.text,
          [],
        );
        return {
          bid: turn.appraisal?.bid,
          text: turn.text,
          admitted: needsAppraisal({
            ...deriveSignals(sentiment, turn.text),
            observed: true,
          }),
        };
      }),
  );

  it.each([...SPEAKABLE])('has a corpus turn expecting %s', (bid) => {
    expect(turns.filter((turn) => turn.bid === bid).length).toBeGreaterThan(0);
  });

  it.each([...SPEAKABLE])('can get a %s turn past the gate', (bid) => {
    const reachable = turns.filter((turn) => turn.bid === bid && turn.admitted);

    expect(reachable.length).toBeGreaterThan(0);
  });
});

describe('what she did is reachable too', () => {
  const flat = (text: string) => {
    const sentiment = analyzeScores(toModelOutput({ neutral: 0.9 }), text, []);
    return { ...deriveSignals(sentiment, text), observed: true };
  };

  it('skips a flat answer when nothing was asked', () => {
    expect(needsAppraisal(flat('ok. fair enough'))).toBe(false);
  });

  it('admits the same turn when something was asked of her', () => {
    expect(needsAppraisal(flat('ok. fair enough'), true)).toBe(true);
    expect(needsAppraisal(flat('ok'), true)).toBe(true);
    expect(needsAppraisal(flat('sure, whatever'), true)).toBe(true);
  });

  it('does not admit a turn nothing observed at all', () => {
    const unseen = { ...flat('ok'), observed: false };
    expect(needsAppraisal(unseen, true)).toBe(false);
  });
});
