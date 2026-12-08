const LONG_DASH = /[\u2014\u2015]/;

const EN_DASH = '\u2013';

function joinWith(after: string): string {
  const next = after.trimStart();
  if (!next) return '';

  return /^[A-Z0-9]/.test(next) ? '. ' : ', ';
}

export function stripLongDashes(text: string): string {
  let out = text.replace(
    new RegExp(`(\\d\\s*)${EN_DASH}(\\s*\\d)`, 'g'),
    '$1-$2',
  );

  out = out.replace(
    new RegExp(`^[ \\t]*[\u2013\u2014\u2015][ \\t]*`, 'gm'),
    '',
  );

  const dash = new RegExp(`[\u2013\u2014\u2015]`);

  while (dash.test(out)) {
    const at = out.search(dash);

    const before = out.slice(0, at).replace(/[\s,;:]+$/, '');
    const after = out.slice(at + 1);

    if (!before) {
      out = after.trimStart();
      continue;
    }

    out = /[.!?]$/.test(before)
      ? `${before} ${after.trimStart()}`
      : before + joinWith(after) + after.trimStart();
  }

  return out.replace(/[,\s]+$/, '').trim();
}

export function hasLongDash(text: string): boolean {
  return LONG_DASH.test(text) || text.includes(EN_DASH);
}

export function separateNames(text: string, names: readonly string[]): string {
  const usable = [
    ...new Set(names.map((n) => n.trim()).filter((n) => /^[A-Z]/.test(n))),
  ];
  if (!usable.length || !text) return text;

  const glued = new RegExp(
    `(?<![A-Za-z\\u00C0-\\u024F])([a-z\\u00DF-\\u00F6\\u00F8-\\u00FF]{2,})(${usable
      .map(escapeRegExp)
      .join('|')})(?![A-Za-z\\u00C0-\\u024F])`,
    'g',
  );

  const notAWord = /[#@/\\_\d]/;

  return text
    .split(/(\s+)/)
    .map((token) =>
      notAWord.test(token) ? token : token.replace(glued, '$1\n$2'),
    )
    .join('');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
