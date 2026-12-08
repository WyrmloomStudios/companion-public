import { Logger } from '@nestjs/common';

import {
  ComfyWorkflow,
  GRAPHS,
  ModelFile,
  Models,
  nodeFor,
  SLOT,
  Workflows,
} from './workflow';

const FILENAME_INPUT: Record<string, string> = {
  UNETLoader: 'unet_name',
  CheckpointLoaderSimple: 'ckpt_name',
  CLIPLoader: 'clip_name',
  VAELoader: 'vae_name',
};

export type Installed = Record<string, string[]>;

export async function installedModels(
  base: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Installed | null> {
  const root = base.trim().replace(/\/$/, '');
  const found: Installed = {};

  for (const [node, input] of Object.entries(FILENAME_INPUT)) {
    let body: unknown;
    try {
      const res = await fetchImpl(`${root}/object_info/${node}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok) continue;
      body = await res.json();
    } catch {
      return null;
    }

    const names = (
      body as Record<
        string,
        { input?: { required?: Record<string, unknown[]> } }
      >
    )?.[node]?.input?.required?.[input]?.[0];

    if (Array.isArray(names)) {
      found[node] = [
        ...new Set(names.filter((n): n is string => typeof n === 'string')),
      ];
    }
  }

  return Object.keys(found).length ? found : null;
}

export interface MissingModel {
  kind: ModelFile;
  wanted: string;

  loader: string;

  available: string[];
}

const SLOT_FOR: Record<ModelFile, string> = {
  checkpoint: SLOT.checkpoint,
  clip: SLOT.clip,
  vae: SLOT.vae,
};

export function missingModels(
  models: Models,
  installed: Installed,
  workflows: Workflows,
): MissingModel[] {
  const missing: MissingModel[] = [];

  for (const graph of GRAPHS) {
    const workflow: ComfyWorkflow | undefined = workflows[graph];
    if (!workflow) continue;

    for (const kind of ['checkpoint', 'clip', 'vae'] as const) {
      const wanted = models[kind];
      if (!wanted) continue;

      const node = nodeFor(workflow, SLOT_FOR[kind]);
      if (!node) continue;

      const available = installed[node.class_type];

      if (!available) continue;

      if (available.includes(wanted)) continue;

      const reported = missing.some(
        (m) =>
          m.kind === kind &&
          m.wanted === wanted &&
          m.loader === node.class_type,
      );
      if (!reported) {
        missing.push({
          kind,
          wanted,
          loader: node.class_type,
          available,
        });
      }
    }
  }

  return missing;
}

export async function reportMissingModels(
  base: string | undefined | null,
  configured: Models,
  workflows: Workflows | null,
  logger = new Logger('Images'),
  fetchImpl: typeof fetch = fetch,
): Promise<MissingModel[]> {
  if (!base || !workflows || !Object.keys(configured).length) return [];

  const installed = await installedModels(base, fetchImpl);
  if (!installed) {
    logger.warn(
      `Could not reach ComfyUI at ${base} to check the configured models; they will be checked when a picture is taken`,
    );
    return [];
  }

  const missing = missingModels(configured, installed, workflows);

  for (const m of missing) {
    logger.error(
      `${m.kind}: ${m.wanted} cannot be loaded by ${m.loader}, which this graph uses. It can load: ${m.available.join(', ') || '(nothing)'}`,
    );
  }

  if (!missing.length) {
    logger.log(
      'Every configured model can be loaded by the graph that uses it',
    );
  }

  return missing;
}
