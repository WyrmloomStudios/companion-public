export type MediaAttachment = {
  id?: string;
  name: string;
  size: number;
  isImage: boolean;
  isVideo: boolean;
  url: string;

  kind?: 'link';
  title?: string;
  thumbnail?: string;
  provider?: 'youtube' | 'soundcloud' | 'spotify' | 'other';
  embedId?: string;
};

export function embedSrc(att: MediaAttachment): string | null {
  if (att.kind !== 'link' || !att.embedId) return null;
  switch (att.provider) {
    case 'youtube':
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(att.embedId)}`;
    case 'soundcloud':
      return `https://w.soundcloud.com/player/?url=${encodeURIComponent(att.embedId)}&visual=true&show_comments=false`;
    case 'spotify':
      return `https://open.spotify.com/embed/${att.embedId}`;
    default:
      return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
