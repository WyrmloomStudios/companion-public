import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AwsClient } from 'aws4fetch';
import { randomUUID } from 'crypto';

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export function extensionFor(contentType: string): string | null {
  return EXTENSIONS[contentType.split(';')[0].trim().toLowerCase()] ?? null;
}

export function pathFor(when: Date, extension: string): string {
  const year = when.getUTCFullYear();
  const month = String(when.getUTCMonth() + 1).padStart(2, '0');

  return `generated/${year}/${month}/${randomUUID()}.${extension}`;
}

export interface StoredImage {
  path: string;
  bytes: number;
}

export class ImageStoreError extends Error {}

@Injectable()
export class ImageStore {
  private readonly logger = new Logger(ImageStore.name);

  private readonly client: AwsClient | null;
  private readonly endpoint: string;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    const id = config.get<string>('R2_ACCESS_KEY_ID')?.trim();
    const secret = config.get<string>('R2_SECRET_ACCESS_KEY')?.trim();

    this.endpoint = (config.get<string>('R2_ENDPOINT') ?? '')
      .trim()
      .replace(/\/$/, '');
    this.bucket = config.get<string>('R2_BUCKET')?.trim() ?? '';

    this.client =
      id && secret
        ? new AwsClient({
            accessKeyId: id,
            secretAccessKey: secret,
            service: 's3',

            region: 'auto',
          })
        : null;

    if (!this.client) {
      this.logger.warn(
        'R2 credentials are not set; generated images cannot be stored',
      );
    } else if (!process.env.ASSET_CDN_BASE?.trim()) {
      this.logger.warn(
        'R2 credentials are set but ASSET_CDN_BASE is not; nothing stored could be read back, so the store is off',
      );
    }
  }

  async put(
    bytes: Buffer,
    contentType: string,
    signal?: AbortSignal,
  ): Promise<StoredImage> {
    const extension = extensionFor(contentType);
    if (!extension) {
      throw new ImageStoreError(`Refusing to store ${contentType}`);
    }
    return this.putAt(
      pathFor(new Date(), extension),
      bytes,
      contentType,
      signal,
    );
  }

  get configured(): boolean {
    return !!(
      this.client &&
      this.endpoint &&
      this.bucket &&
      process.env.ASSET_CDN_BASE?.trim()
    );
  }

  publicUrl(path: string): string {
    const base = process.env.ASSET_CDN_BASE?.trim().replace(/\/$/, '');
    const clean = path.replace(/^\/+/, '');
    return base ? `${base}/${clean}` : `/${clean}`;
  }

  async putAt(
    path: string,
    bytes: Buffer,
    contentType: string,
    signal?: AbortSignal,
  ): Promise<StoredImage> {
    if (!this.client || !this.endpoint || !this.bucket) {
      throw new ImageStoreError(
        'Image storage is not configured: set R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY',
      );
    }

    const res = await this.client.fetch(
      `${this.endpoint}/${this.bucket}/${path}`,
      {
        method: 'PUT',

        body: new Uint8Array(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        ) as unknown as BodyInit,
        headers: {
          'content-type': contentType,

          'cache-control': 'public, max-age=31536000, immutable',
        },
        signal,
      },
    );

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new ImageStoreError(
        `PUT ${path} failed: ${res.status} ${res.statusText} ${detail.slice(0, 300)}`,
      );
    }

    this.logger.log(`Stored ${path} (${bytes.length} bytes)`);

    return { path, bytes: bytes.length };
  }

  async get(
    path: string,
    signal?: AbortSignal,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    if (!this.client || !this.endpoint || !this.bucket) {
      throw new ImageStoreError('Image storage is not configured');
    }
    const res = await this.client.fetch(
      `${this.endpoint}/${this.bucket}/${path}`,
      { method: 'GET', signal },
    );
    if (!res.ok) {
      throw new ImageStoreError(
        `GET ${path} failed: ${res.status} ${res.statusText}`,
      );
    }
    return {
      bytes: Buffer.from(await res.arrayBuffer()),
      contentType:
        res.headers.get('content-type')?.split(';')[0].trim() ||
        'application/octet-stream',
    };
  }

  async remove(path: string, signal?: AbortSignal): Promise<void> {
    if (!this.client || !this.endpoint || !this.bucket) return;

    const res = await this.client.fetch(
      `${this.endpoint}/${this.bucket}/${path}`,
      { method: 'DELETE', signal },
    );

    if (!res.ok && res.status !== 404) {
      throw new ImageStoreError(
        `DELETE ${path} failed: ${res.status} ${res.statusText}`,
      );
    }
  }
}
