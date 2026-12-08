import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Express } from 'express';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import {
  mkdir as mkdirAsync,
  unlink,
  writeFile as writeFileAsync,
} from 'fs/promises';
import { extname, join, relative, resolve } from 'path';

import {
  remotePath,
  storedName,
  type PictureSource,
} from '../chat/picture-bytes';
import { ImageStore } from '../images/image-store';

const UPLOAD_ROOT = resolve(process.cwd(), 'dev', 'uploads');
export const MAX_FILE_BYTES = 80 * 1024 * 1024;
export const MAX_FILES = 5;

export const ALLOWED_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
]);

export function allowedType(mimetype: string | undefined): string | null {
  const type = (mimetype ?? '').split(';')[0].trim().toLowerCase();
  return ALLOWED_TYPES.has(type) ? type : null;
}

const STORED_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]{1,12}$/i;

export type UploadMode = 'remote' | 'disk' | 'off';

export function uploadModeOf(
  remoteConfigured: boolean,
  nodeEnv: string | undefined,
): UploadMode {
  if (remoteConfigured) return 'remote';
  return nodeEnv === 'production' ? 'off' : 'disk';
}

export function uploadPathFor(when: Date, ext: string): string {
  const year = when.getUTCFullYear();
  const month = String(when.getUTCMonth() + 1).padStart(2, '0');
  return `uploads/${year}/${month}/${randomUUID()}${ext}`;
}

export function safeExt(name: string): string {
  const ext = extname(name).toLowerCase();
  if (!ext || ext.length > 12 || !/^\.[a-z0-9]+$/.test(ext)) return '';
  return ext;
}

export function contentType(filename: string): string {
  const e = extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogv': 'video/ogg',
    '.m4v': 'video/x-m4v',
  };
  return map[e] ?? 'application/octet-stream';
}

export type SavedUploadFile = {
  url: string;
  name: string;
  size: number;
  isImage: boolean;
  isVideo: boolean;
};

@Injectable()
export class DevUploadService {
  private readonly logger = new Logger(DevUploadService.name);

  constructor(private readonly store: ImageStore) {}

  mode(): UploadMode {
    return uploadModeOf(this.store.configured, process.env.NODE_ENV);
  }

  private publicBaseUrl(): string {
    const fromEnv = process.env.BASE_URL?.replace(/\/$/, '');
    if (fromEnv) return fromEnv;
    const port = process.env.PORT ?? '3000';
    return `http://localhost:${port}`;
  }

  assertDevUploads(): void {
    if (this.mode() !== 'disk') {
      throw new ForbiddenException('Dev uploads are disabled in production');
    }
  }

  async saveBuffer(
    buffer: Buffer,
    mimetype: string,
    originalname: string,
  ): Promise<SavedUploadFile> {
    const file = {
      buffer,
      mimetype,
      originalname,
      size: buffer.length,
    } as Express.Multer.File;
    const [saved] = await this.saveFiles([file]);
    return saved;
  }

  async saveFiles(files: Express.Multer.File[]): Promise<SavedUploadFile[]> {
    const mode = this.mode();
    if (mode === 'off') {
      throw new ForbiddenException(
        'Uploads are not configured: set the R2 variables',
      );
    }
    if (!files?.length) {
      throw new BadRequestException('No files');
    }

    type Pending = {
      buffer: Buffer;
      ext: string;
      type: string;
      name: string;
      size: number;
      isImage: boolean;
      isVideo: boolean;
    };

    const pending: Pending[] = [];

    for (const file of files) {
      if (!file.size) {
        throw new BadRequestException('Empty file');
      }
      if (file.size > MAX_FILE_BYTES) {
        throw new BadRequestException('File too large');
      }
      const type = allowedType(file.mimetype);
      if (!type) {
        throw new BadRequestException(
          'Only JPEG, PNG, GIF and WebP pictures, and MP4, WebM, MOV and OGG videos, are allowed',
        );
      }

      const ext =
        safeExt(file.originalname) ||
        (type.startsWith('video/') ? '.mp4' : '.jpg');
      const buffer = file.buffer;
      if (!buffer) {
        throw new BadRequestException('Invalid upload');
      }

      pending.push({
        buffer,
        ext,
        type,
        name: file.originalname,
        size: file.size,
        isImage: type.startsWith('image/'),
        isVideo: type.startsWith('video/'),
      });
    }

    const saved: SavedUploadFile[] = [];
    if (mode === 'remote') {
      for (const p of pending) {
        const { path } = await this.store.putAt(
          uploadPathFor(new Date(), p.ext),
          p.buffer,

          p.type,
        );
        saved.push({
          url: this.store.publicUrl(path),
          name: p.name,
          size: p.size,
          isImage: p.isImage,
          isVideo: p.isVideo,
        });
      }
      return saved;
    }

    await mkdirAsync(UPLOAD_ROOT, { recursive: true });
    const base = this.publicBaseUrl();
    for (const p of pending) {
      const filename = `${randomUUID()}${p.ext}`;
      await writeFileAsync(join(UPLOAD_ROOT, filename), p.buffer);
      saved.push({
        url: `${base}/dev/files/${filename}`,
        name: p.name,
        size: p.size,
        isImage: p.isImage,
        isVideo: p.isVideo,
      });
    }
    return saved;
  }

  resolveFilePath(name: string): { path: string; contentType: string } {
    this.assertDevUploads();
    const decoded = decodeURIComponent(name);
    if (!STORED_NAME.test(decoded)) {
      throw new BadRequestException('Invalid name');
    }
    const filePath = resolve(UPLOAD_ROOT, decoded);
    const rel = relative(UPLOAD_ROOT, filePath);
    if (rel.startsWith('..') || rel.includes('..')) {
      throw new ForbiddenException();
    }
    return { path: filePath, contentType: contentType(decoded) };
  }

  source(): PictureSource {
    const source: PictureSource = {};
    if (this.store.configured) {
      source.remote = {
        base: this.store.publicUrl(''),
        get: async (path) => {
          const { bytes, contentType: mime } = await this.store.get(path);
          return { bytes, mime };
        },
      };
    }
    if (process.env.NODE_ENV !== 'production') {
      source.local = {
        resolveFilePath: (name) => this.resolveLocal(name),
        read: readFileSync,
      };
    }
    return source;
  }

  async remove(url: string): Promise<boolean> {
    if (this.store.configured) {
      const path = remotePath(url, this.store.publicUrl(''));
      if (path) {
        await this.store.remove(path);
        return true;
      }
    }

    const ours = url.startsWith(`${this.publicBaseUrl()}/dev/files/`);
    const name = ours ? storedName(url) : null;
    if (name && process.env.NODE_ENV !== 'production') {
      const { path } = this.resolveLocal(name);
      await unlink(path).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
      });
      return true;
    }

    return false;
  }

  private resolveLocal(name: string): { path: string; contentType: string } {
    const decoded = decodeURIComponent(name);
    if (!STORED_NAME.test(decoded)) {
      throw new BadRequestException('Invalid name');
    }
    const filePath = resolve(UPLOAD_ROOT, decoded);
    const rel = relative(UPLOAD_ROOT, filePath);
    if (rel.startsWith('..') || rel.includes('..')) {
      throw new ForbiddenException();
    }
    return { path: filePath, contentType: contentType(decoded) };
  }
}
