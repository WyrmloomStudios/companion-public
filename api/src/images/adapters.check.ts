import { Logger } from '@nestjs/common';

export interface AdapterRef {
  name: string | null;
  file: string;
}

export interface MissingAdapter {
  companion: string;
  file: string;
  available: string[];
}

export async function installedAdapters(
  base: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[] | null> {
  const root = base.trim().replace(/\/$/, '');

  try {
    const res = await fetchImpl(`${root}/object_info/LoraLoader`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;

    const body = (await res.json()) as {
      LoraLoader?: { input?: { required?: { lora_name?: unknown[] } } };
    };
    const names = body?.LoraLoader?.input?.required?.lora_name?.[0];

    return Array.isArray(names)
      ? names.filter((n): n is string => typeof n === 'string')
      : null;
  } catch {
    return null;
  }
}

export function missingAdapters(
  companions: readonly AdapterRef[],
  installed: readonly string[],
): MissingAdapter[] {
  const have = new Set(installed);

  return companions
    .filter((c) => c.file.trim() && !have.has(c.file.trim()))
    .map((c) => ({
      companion: c.name ?? '(unnamed)',
      file: c.file.trim(),
      available: [...installed],
    }));
}

export async function reportMissingAdapters(
  base: string | undefined | null,
  companions: readonly AdapterRef[],
  logger = new Logger('Images'),
  fetchImpl: typeof fetch = fetch,
): Promise<MissingAdapter[]> {
  if (!base || companions.length === 0) return [];

  const installed = await installedAdapters(base, fetchImpl);
  if (installed === null) {
    logger.warn(
      `Could not reach ComfyUI at ${base} to check companion adapters; they will be checked when a photograph is taken`,
    );
    return [];
  }

  const missing = missingAdapters(companions, installed);

  for (const m of missing) {
    logger.error(
      `${m.companion}'s adapter ${m.file} is not on ComfyUI, so their photographs would be of somebody else. It has: ${m.available.join(', ') || '(nothing)'}`,
    );
  }

  if (!missing.length) {
    logger.log(
      `All ${companions.length} companion adapter(s) are present on ComfyUI`,
    );
  }

  return missing;
}
