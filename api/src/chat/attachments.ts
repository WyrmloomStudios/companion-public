import { MessageAttachment } from '../database/message.repository';

export type NoteVoice = 'companion' | 'transcript';

function noteFor(
  attachment: MessageAttachment,
  mine: boolean,
  voice: NoteVoice,
): string | null {
  const kind =
    attachment.kind === 'link'
      ? 'link'
      : attachment.isImage
        ? 'photo'
        : attachment.isVideo
          ? 'video'
          : null;

  if (!kind) return null;

  const who =
    voice === 'transcript' ? 'sent a' : mine ? 'you sent a' : 'they sent a';
  const what =
    attachment.kind === 'link'
      ? attachment.title?.trim() || attachment.url
      : attachment.description?.trim();

  return what ? `(${who} ${kind}: ${what})` : `(${who} ${kind})`;
}

export interface TurnWithAttachments {
  role: string;
  content: string | null;
  attachments?: MessageAttachment[] | null;
}

export function withAttachmentNotes<T extends TurnWithAttachments>(
  turn: T,
  voice: NoteVoice = 'companion',
): { role: string; content: string } {
  const said = turn.content?.trim() ?? '';
  const notes = (turn.attachments ?? [])
    .map((a) => noteFor(a, turn.role === 'assistant', voice))
    .filter((n): n is string => n !== null);

  if (notes.length === 0) return { role: turn.role, content: said };

  return {
    role: turn.role,
    content: [said, ...notes].filter((p) => p.length > 0).join(' '),
  };
}
