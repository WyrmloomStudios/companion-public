export type PushPayload = {
  title: string;
  body: string;

  url: string;

  tag: string;
  icon?: string;
};

export const MAX_BODY_CHARS = 180;

export function buildPushPayload(input: {
  companionId: string;
  companionName: string;
  icon?: string;
  messages: readonly string[];
  photo: boolean;

  link?: boolean;
  showPreviews: boolean;
}): PushPayload {
  const { companionId, companionName, icon, photo, showPreviews } = input;
  const link = input.link ?? false;
  const said = input.messages.map((m) => m.trim()).filter(Boolean);

  return {
    title: companionName,
    body: showPreviews
      ? preview(said, photo, link)
      : concealed(said, photo, link),
    url: `/chat/${companionId}`,
    tag: `chat:${companionId}`,
    ...(icon ? { icon } : {}),
  };
}

export function buildGroupPushPayload(input: {
  groupId: string;
  title: string;
  icon?: string;

  lines: readonly { name: string; content: string }[];
  showPreviews: boolean;
}): PushPayload {
  const said = input.lines
    .map((l) => ({ name: l.name, content: l.content.trim() }))
    .filter((l) => l.content);

  const runs: { name: string; content: string }[] = [];
  for (const l of said) {
    const last = runs[runs.length - 1];
    if (last?.name === l.name) last.content += ` ${l.content}`;
    else runs.push({ ...l });
  }
  return {
    title: input.title,
    body: input.showPreviews
      ? truncate(runs.map((r) => `${r.name}: ${r.content}`).join('\n')) ||
        'New message'
      : said.length > 1
        ? `${said.length} new messages`
        : 'New message',
    url: `/group/${input.groupId}`,
    tag: `group:${input.groupId}`,
    ...(input.icon ? { icon: input.icon } : {}),
  };
}

function preview(said: string[], photo: boolean, link = false): string {
  const text = truncate(said.join('\n'));
  if (photo) return text ? `${text}\n📷 Photo` : 'Sent you a photo 📷';
  if (link) return text ? `${text}\n🔗 Link` : 'Sent you a link 🔗';
  return text || 'New message';
}

function concealed(said: string[], photo: boolean, link = false): string {
  if (photo) return 'Sent you a photo';
  if (link) return 'Sent you a link';
  return said.length > 1 ? `${said.length} new messages` : 'New message';
}

function truncate(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= MAX_BODY_CHARS) return text;
  const cut = chars.slice(0, MAX_BODY_CHARS).join('');
  const space = cut.lastIndexOf(' ');

  const end = space > cut.length * 0.6 ? space : cut.length;
  return `${cut.slice(0, end).trimEnd()}…`;
}
