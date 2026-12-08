import OpenAI from 'openai';

import {
  addToGroupTool,
  Known,
  mayStartAGroup,
  START_GROUP_GAP_MS,
  startGroupTool,
  toAddition,
  toStart,
} from './group.tools';
import { buildGroupBlock } from './groups';

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

function fn(tool: OpenAI.Chat.ChatCompletionTool) {
  if (tool.type !== 'function') throw new Error('not a function tool');
  return tool.function;
}

const ember: Known = { companionId: 'ember', name: 'Ember' };
const blue: Known = { companionId: 'blue', name: 'Blue' };
const dawn: Known = { companionId: 'dawn', name: 'Dawn' };

describe('adding somebody to a group', () => {
  it('offers only the names she may add, in words that fit anybody', () => {
    const tool = addToGroupTool(['Blue', 'Ember']);
    const params = fn(tool).parameters as {
      properties: { name: { enum: string[] } };
    };
    expect(params.properties.name.enum).toEqual(['Blue', 'Ember']);
    expect(GENDERED.test(fn(tool).description ?? '')).toBe(false);
  });

  it('reads the name whatever its case, and refuses anybody else', () => {
    expect(toAddition({ name: ' ember ' }, [ember, blue])).toBe(ember);
    expect(toAddition({ name: 'Akiko' }, [ember])).toEqual({
      refused: 'Akiko is not somebody you can add here.',
    });
    expect(toAddition({}, [ember])).toEqual({ refused: 'Say who to add.' });
  });
});

describe('starting a group', () => {
  it('offers only the names she may start one with, in words that fit anybody', () => {
    const tool = startGroupTool(['Dawn', 'Ember'], true);
    const params = fn(tool).parameters as {
      properties: { with: { items: { enum: string[] }; maxItems: number } };
    };
    expect(params.properties.with.items.enum).toEqual(['Dawn', 'Ember']);
    expect(params.properties.with.maxItems).toBe(2);
    expect(GENDERED.test(fn(tool).description ?? '')).toBe(false);
  });

  it('reads who, the first line and a title, once each', () => {
    expect(
      toStart(
        {
          with: ['Ember', 'ember', 'Dawn'],
          first_message: '  ok you two need to meet ',
          title: ' Friday ',
        },
        [ember, dawn],
        true,
      ),
    ).toEqual({
      with: [ember, dawn],
      firstMessage: 'ok you two need to meet',
      title: 'Friday',
    });

    expect(
      toStart({ with: 'Ember', first_message: 'hey' }, [ember], true),
    ).toEqual({
      with: [ember],
      firstMessage: 'hey',
      title: null,
    });
  });

  it('refuses nobody, strangers, too many and no first line', () => {
    const refused = (args: Record<string, unknown>) =>
      'refused' in toStart(args, [ember, blue, dawn], true);
    expect(refused({ with: [], first_message: 'hi' })).toBe(true);
    expect(refused({ with: ['Akiko'], first_message: 'hi' })).toBe(true);
    expect(
      refused({ with: ['Ember', 'Blue', 'Dawn'], first_message: 'hi' }),
    ).toBe(true);
    expect(refused({ with: ['Ember'], first_message: '   ' })).toBe(true);
  });

  it('takes no words at all when what they say stays private', () => {
    const params = fn(startGroupTool(['Ember'], false)).parameters as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(Object.keys(params.properties)).toEqual(['with']);
    expect(params.required).toEqual(['with']);

    expect(
      toStart(
        {
          with: ['Ember'],
          first_message: 'Robin is so lonely lately',
          title: 'x',
        },
        [ember],
        false,
      ),
    ).toEqual({ with: [ember], firstMessage: null, title: null });
  });

  it('is once in a while', () => {
    const now = new Date('2026-10-12T18:00:00Z');
    const ago = (ms: number) => new Date(now.getTime() - ms);
    expect(mayStartAGroup(null, now)).toBe(true);
    expect(mayStartAGroup(ago(START_GROUP_GAP_MS - 60_000), now)).toBe(false);
    expect(mayStartAGroup(ago(START_GROUP_GAP_MS), now)).toBe(true);
  });
});

describe('somebody new to the user', () => {
  const block = (newToUser: { addedBy: string | null } | null) =>
    buildGroupBlock({
      me: 'Ember',
      userName: 'Robin',
      others: [{ name: 'Sap', knowsAs: 'a friend from work', feeling: null }],
      privacy: 'realistic',
      second: false,
      newToUser,
    });

  it('is told they have never talked, and who brought them in', () => {
    const b = block({ addedBy: 'Sap' });
    expect(b).toContain(
      'You have never talked with Robin before: Sap added you, and this is how you meet them.',
    );

    expect(b).not.toContain('your own conversations');
    expect(GENDERED.test(b)).toBe(false);
  });

  it('reads like anybody else once they talk', () => {
    expect(block(null)).toContain('your own conversations');
  });
});
