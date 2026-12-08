import { asBoolean, asInt, asRecord, asString } from '../common/untrusted';

export const MAX_CONTENT_CHARS = 2000;
export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 512 * 1024 * 1024;

export interface IncomingAttachment {
  url: string;
  name: string;
  size: number;
  isImage: boolean;
  isVideo: boolean;
}

export function toAttachment(value: unknown): IncomingAttachment | null {
  const record = asRecord(value);
  if (!record) return null;

  const url = asString(record.url, 2048);
  const name = asString(record.name, 255);
  if (!url || !name) return null;

  if (!/^https?:\/\//i.test(url)) return null;

  return {
    url,
    name,
    size: asInt(record.size, 0, MAX_ATTACHMENT_BYTES) ?? 0,
    isImage: asBoolean(record.isImage, false),
    isVideo: asBoolean(record.isVideo, false),
  };
}

export function toIncomingMessage(value: unknown): {
  content: string;
  attachments: IncomingAttachment[];
  clientMessageId?: string;
} | null {
  const record = asRecord(value);
  if (!record) return null;

  const content = asString(record.content, MAX_CONTENT_CHARS) ?? '';
  const attachments = Array.isArray(record.attachments)
    ? record.attachments
        .slice(0, MAX_ATTACHMENTS)
        .map(toAttachment)
        .filter((a): a is IncomingAttachment => a !== null)
    : [];

  const clientMessageId = asString(record.clientMessageId, 128);
  return {
    content,
    attachments,
    ...(clientMessageId ? { clientMessageId } : {}),
  };
}

export function handshakeValue(
  auth: unknown,
  query: unknown,
  key: string,
): string | null {
  return (
    asString(asRecord(auth)?.[key], 4096) ??
    asString(asRecord(query)?.[key], 4096)
  );
}
