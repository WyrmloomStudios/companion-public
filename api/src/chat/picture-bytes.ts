import { MessageAttachment } from '../database/message.repository';

const SERVED_AT = '/dev/files/';

const UPLOAD_PATH =
  /^uploads\/\d{4}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]{1,12}$/i;

export interface Stored {
  resolveFilePath(name: string): { path: string; contentType: string };
}

export interface PictureSource {
  local?: Stored & { read(path: string): Buffer };
  remote?: {
    base: string;
    get(path: string): Promise<{ bytes: Buffer; mime: string }>;
  };
}

export type Resolved =
  | { ok: true; bytes: Buffer; mime: string }
  | { ok: false; why: string };

export async function pictureBytes(
  attachment: MessageAttachment,
  source: PictureSource,
): Promise<Resolved> {
  if (!attachment.isImage) {
    return { ok: false, why: 'not an image' };
  }

  const remote = source.remote
    ? remotePath(attachment.url, source.remote.base)
    : null;
  if (remote && source.remote) {
    try {
      const { bytes, mime } = await source.remote.get(remote);
      if (!bytes.length) return { ok: false, why: 'the stored file is empty' };
      return { ok: true, bytes, mime };
    } catch (err) {
      return {
        ok: false,
        why: `could not read it: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const name = storedName(attachment.url);
  if (!name || !source.local) {
    return {
      ok: false,
      why: `not a picture this server stored: ${attachment.url}`,
    };
  }

  try {
    const { path, contentType } = source.local.resolveFilePath(name);
    const bytes = source.local.read(path);
    if (!bytes.length) return { ok: false, why: 'the stored file is empty' };

    return { ok: true, bytes, mime: contentType };
  } catch (err) {
    return {
      ok: false,
      why: `could not read it: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function storedName(url: string): string | null {
  const at = url.indexOf(SERVED_AT);
  if (at === -1) return null;

  const tail = url.slice(at + SERVED_AT.length);
  const name = tail.split(/[?#]/)[0];
  if (!name || name.includes('/')) return null;

  return name;
}

export function remotePath(url: string, base: string): string | null {
  const root = base.replace(/\/$/, '');
  if (!root || !url.startsWith(`${root}/`)) return null;
  const path = url.slice(root.length + 1).split(/[?#]/)[0];
  return UPLOAD_PATH.test(path) ? path : null;
}
