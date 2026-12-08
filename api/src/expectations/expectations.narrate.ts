import type { Raisable } from './expectations.service';

export type ConditionState =
  | 'waiting'
  | 'elapsed'
  | 'untimed'
  | 'unclear'
  | 'done'
  | 'failed';

export interface ConditionView {
  what: string;
  state: ConditionState;

  said: string | null;
}

export interface ExpectationView {
  action: string;

  mine: boolean;

  basis: 'requested' | 'intended' | 'committed';
  conditions: ConditionView[];

  askable: boolean;
  raising?: Raisable;
}

function footing(view: ExpectationView): string {
  if (view.mine) {
    return view.basis === 'committed'
      ? 'you said you would'
      : 'you meant to, and have not promised';
  }
  return view.basis === 'committed'
    ? 'they agreed to'
    : view.basis === 'intended'
      ? 'they said they meant to, which is not a promise'
      : 'you asked, and they have not agreed';
}

function detail(condition: ConditionView): string {
  const when = condition.said ? ` (${condition.said})` : '';

  switch (condition.state) {
    case 'waiting':
      return `${condition.what}${when} -- not due yet`;

    case 'elapsed':
      return `${condition.what}${when} -- that time has passed and you have not heard either way`;
    case 'untimed':
      return `${condition.what} -- no time was set, so it cannot be late`;
    case 'unclear':
      return `${condition.what}${when} -- the timing was never pinned down`;
    case 'done':
      return `${condition.what} -- done`;
    case 'failed':
      return `${condition.what}${when} -- did not happen`;
  }
}

export function buildExpectationsBlock(views: ExpectationView[]): string {
  if (!views.length) return '';

  const lines = views.map((view) => {
    const head = `- ${view.action} [${footing(view)}]`;
    const parts = view.conditions.map((c) => `    ${detail(c)}`);
    const ask = view.askable
      ? `\n    ${view.raising ? `Only this part: ${view.raising.what}` : 'this one'} would be a fair thing to ask about, if the moment is there` +
        '\n    (if you do ask, call raised_it, so it does not come back at you as still unasked)'
      : '';
    return `${head}\n${parts.join('\n')}${ask}`;
  });

  return `WHAT'S BEEN AGREED OR ASKED BETWEEN YOU (not a list to go through):
${lines.join('\n')}

Don't recite these or ask after them in turn. They're things you know, so they colour what you say and come up sideways, the way anything does. A time passing is not the same as being let down -- you have not heard, which is all. Only a line marked as fair to ask about is one you'd raise yourself, and only if the conversation gets near it.`;
}
