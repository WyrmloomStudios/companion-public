import { seededRandom } from '../chat/texting';
import { DEFAULT_EMOTION_CONFIG } from '../emotion/emotion.engine';
import { temperamentFor } from '../emotion/temperament';
import { lifeNewsUrge, urge } from '../initiation/initiation.decide';
import {
  blockedFromNews,
  decideGroupNews,
  GROUP_ALIVE_MS,
  GROUP_NEWS_GAP_MS,
  GROUP_SHARE,
  groupBlockedBy,
  groupFor,
  groupNewsLine,
  GroupNewsInput,
  GroupStanding,
  newsGoesTo,
} from './group-news';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const sap = temperamentFor('Sap', DEFAULT_EMOTION_CONFIG);

function input(over: Partial<GroupNewsInput> = {}): GroupNewsInput {
  return {
    companionIsResting: false,
    companionHour: 14,
    hourForThem: 14,
    muted: false,
    askedForSpaceMs: null,
    estrangement: 0,
    dmUnanswered: false,
    sinceDmMs: 2 * DAY,
    sinceLastInitiationMs: 2 * DAY,
    untold: [{ id: 'ev1', activity: 'got the job', emotionalWeight: 9 }],
    untoldLife: [],
    temperament: sap,
    state: { energy: 70, warmth: 70, guard: 20, inhibition: 20 },
    ...over,
  };
}

function group(over: Partial<GroupStanding> = {}): GroupStanding {
  return {
    groupId: 'g1',
    sinceLastLineMs: 6 * HOUR,
    userLineUnanswered: false,
    sinceUserWroteMs: 2 * DAY,
    sinceNewsMs: null,
    ...over,
  };
}

function aYes(i: GroupNewsInput) {
  for (let n = 0; n < 200; n++) {
    const got = decideGroupNews(i, seededRandom(`yes:${n}`));
    if (got) return got;
  }
  throw new Error('never a yes');
}

describe('where news goes', () => {
  it('is one-to-one unless the user has lately written in the group instead', () => {
    const t = (ms: number) => new Date(ms);
    expect(newsGoesTo(null, null)).toBe('dm');
    expect(newsGoesTo(t(10), null)).toBe('dm');
    expect(newsGoesTo(null, t(10))).toBe('group');
    expect(newsGoesTo(t(10), t(20))).toBe('group');
    expect(newsGoesTo(t(20), t(10))).toBe('dm');
  });
});

describe('what stops her', () => {
  it('is everything the one-to-one stops her for that is about reaching out', () => {
    expect(blockedFromNews(input())).toBeNull();
    expect(blockedFromNews(input({ muted: true }))).toMatch(/muted/);
    expect(blockedFromNews(input({ companionIsResting: true }))).toMatch(
      /resting/,
    );
    expect(blockedFromNews(input({ companionHour: 3 }))).toMatch(
      /companion's night/,
    );
    expect(blockedFromNews(input({ hourForThem: 23 }))).toMatch(/their night/);
    expect(blockedFromNews(input({ askedForSpaceMs: HOUR }))).toMatch(/space/);
    expect(blockedFromNews(input({ estrangement: 0.8 }))).toMatch(/finished/);
    expect(blockedFromNews(input({ dmUnanswered: true }))).toMatch(
      /unanswered/,
    );
    expect(blockedFromNews(input({ sinceDmMs: HOUR }))).toMatch(/one-to-one/);
    expect(blockedFromNews(input({ sinceLastInitiationMs: 2 * HOUR }))).toMatch(
      /recently/,
    );
  });

  it('and what makes a group the wrong place right now', () => {
    expect(groupBlockedBy(group())).toBeNull();
    expect(groupBlockedBy(group({ sinceLastLineMs: null }))).toMatch(/nobody/);
    expect(groupBlockedBy(group({ sinceUserWroteMs: null }))).toMatch(/lately/);
    expect(
      groupBlockedBy(group({ sinceUserWroteMs: GROUP_ALIVE_MS + 1 })),
    ).toMatch(/lately/);
    expect(groupBlockedBy(group({ userLineUnanswered: true }))).toMatch(
      /unanswered/,
    );
    expect(groupBlockedBy(group({ sinceLastLineMs: HOUR }))).toMatch(/talking/);
    expect(
      groupBlockedBy(group({ sinceNewsMs: GROUP_NEWS_GAP_MS - 1 })),
    ).toMatch(/recently/);
  });

  it('picks the first group that is not blocked, in the order given', () => {
    const dead = group({ groupId: 'dead', sinceUserWroteMs: null });
    const live = group({ groupId: 'live' });
    expect(groupFor([dead, live])?.groupId).toBe('live');
    expect(groupFor([dead])).toBeNull();
  });
});

describe('whether she drops it', () => {
  it('never with nothing to say, however long it has been', () => {
    const quiet = input({ untold: [], untoldLife: [] });
    for (let n = 0; n < 50; n++) {
      expect(decideGroupNews(quiet, seededRandom(`q:${n}`))).toBeNull();
    }
    const small = input({
      untold: [{ id: 'e', activity: 'lunch', emotionalWeight: 2 }],
    });
    for (let n = 0; n < 50; n++) {
      expect(decideGroupNews(small, seededRandom(`s:${n}`))).toBeNull();
    }
  });

  it('is the biggest thing that happened, with the one-to-one key', () => {
    const got = aYes(
      input({
        untold: [
          { id: 'small', activity: 'coffee', emotionalWeight: 6 },
          { id: 'big', activity: 'got the job', emotionalWeight: 9 },
        ],
      }),
    );
    expect(got).toEqual({
      reason: 'daily_event',
      eventId: 'big',
      dedupeKey: 'big',
      because: 'got the job',
    });
  });

  it('is her life changing before her day, and only while it is news', () => {
    const got = aYes(
      input({
        untoldLife: [
          { id: 'l1', what: 'You handed your notice in.', agoMs: DAY },
        ],
      }),
    );
    expect(got).toEqual({
      reason: 'life_news',
      eventId: null,
      dedupeKey: 'life:l1',
      because: 'You handed your notice in.',
    });
    const stale = aYes(
      input({
        untoldLife: [
          { id: 'l1', what: 'You handed your notice in.', agoMs: 30 * DAY },
        ],
      }),
    );
    expect(stale.reason).toBe('daily_event');
  });

  it('is half as likely as texting them one-to-one about the same thing', () => {
    const i = input();
    const event = i.untold[0];
    const trials = 4000;
    let yes = 0;
    for (let n = 0; n < trials; n++) {
      if (decideGroupNews(i, seededRandom(`rate:${n}`))) yes += 1;
    }
    const expected = urge(event, i) * GROUP_SHARE;
    expect(expected).toBeGreaterThan(0.05);
    expect(Math.abs(yes / trials - expected)).toBeLessThan(0.03);
    expect(lifeNewsUrge(i) * GROUP_SHARE).toBeLessThan(lifeNewsUrge(i));
  });

  it('is the same answer for the same seed', () => {
    const i = input();
    expect(decideGroupNews(i, seededRandom('x'))).toEqual(
      decideGroupNews(i, seededRandom('x')),
    );
  });
});

describe('what her prompt says', () => {
  it('names the news and nothing gendered', () => {
    const line = groupNewsLine('got the job.');
    expect(line).toContain('you have news for the group -- got the job.');
    expect(line).toContain("Don't announce");
    expect(GENDERED.test(line)).toBe(false);
  });
});
