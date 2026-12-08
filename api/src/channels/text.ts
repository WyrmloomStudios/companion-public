export const TELEGRAM_TEXT_LIMIT = 4096;

export function splitText(text: string, limit = TELEGRAM_TEXT_LIMIT): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const at = [
      window.lastIndexOf('\n\n'),
      window.lastIndexOf('\n'),
      lastSentenceEnd(window),
      window.lastIndexOf(' '),
    ].find((i) => i > limit / 4);
    const cut = at === undefined ? limit : at;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function lastSentenceEnd(window: string): number {
  const match = window.match(/[.!?](?=\s)(?![\s\S]*[.!?]\s)/);
  if (!match || match.index === undefined) return -1;
  return match.index + 1;
}
