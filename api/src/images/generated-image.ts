export interface GeneratedImage {
  bytes: Buffer;

  filename: string;
  contentType: string;
}

export class ComfyError extends Error {}
