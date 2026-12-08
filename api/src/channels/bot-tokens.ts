export function parseBotTokens(raw: string | undefined): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const entry of (raw ?? '').split(/[,\n]/)) {
    const at = entry.indexOf('=');
    if (at <= 0) continue;
    const name = unquote(entry.slice(0, at)).toLowerCase();
    const token = unquote(entry.slice(at + 1));
    if (name && token) tokens.set(name, token);
  }
  return tokens;
}

function unquote(part: string): string {
  return part
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}
