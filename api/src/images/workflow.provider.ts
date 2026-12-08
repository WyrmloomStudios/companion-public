import { Logger } from '@nestjs/common';
import { readFileSync } from 'fs';
import { resolve } from 'path';

import {
  ComfyWorkflow,
  ModelFile,
  Models,
  Workflows,
  WorkflowError,
} from './workflow';
import { loadWorkflow } from './workflow.loader';

export const COMFY_WORKFLOW = 'COMFY_WORKFLOW';
export const COMFY_MODELS = 'COMFY_MODELS';

export function workflowFrom(
  path: string | undefined | null,
  load: (p: string) => ComfyWorkflow = loadWorkflow,
): ComfyWorkflow | null {
  const configured = path?.trim();
  if (!configured) return null;

  return load(resolve(process.cwd(), configured));
}

export interface WorkflowPaths {
  selfie?: string | null;
  realism?: string | null;

  universal?: string | null;
}

export function workflowsFrom(
  paths: WorkflowPaths,
  load: (p: string) => ComfyWorkflow = loadWorkflow,
): Workflows | null {
  const selfie = workflowFrom(paths.selfie, load);
  if (!selfie) {
    if (paths.universal?.trim()) {
      throw new WorkflowError(
        'COMFY_WORKFLOW_PATH is no longer read: the universal graph is gone. ' +
          'Set COMFY_WORKFLOW_PATH_SELFIE (and COMFY_WORKFLOW_PATH_REALISM) instead.',
      );
    }
    return null;
  }

  const workflows: Workflows = { selfie };

  const realism = workflowFrom(paths.realism, load);
  if (realism) workflows.realism = realism;

  return workflows;
}

export function modelsFrom(
  path: string | undefined | null,
  read: (p: string) => string = (p) => readFileSync(p, 'utf8'),
): Models {
  const configured = path?.trim();
  if (!configured) return {};

  const resolved = resolve(process.cwd(), configured);

  let parsed: unknown;
  try {
    parsed = JSON.parse(read(resolved));
  } catch (err) {
    throw new WorkflowError(
      `Cannot read models config at ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new WorkflowError(
      `Models config at ${resolved} should be an object of model files, e.g. { "checkpoint": "..." }`,
    );
  }

  const models: Models = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!MODEL_FILES.includes(key as ModelFile)) {
      throw new WorkflowError(
        `Models config at ${resolved} has unknown key ${key}. Expected ${MODEL_FILES.join(', ')}.`,
      );
    }
    if (typeof value !== 'string' || !value.trim()) {
      throw new WorkflowError(`${key} must be a non-empty filename`);
    }
    models[key as ModelFile] = value.trim();
  }
  return models;
}

const MODEL_FILES: readonly ModelFile[] = ['checkpoint', 'clip', 'vae'];

export function loadConfiguredWorkflow(
  paths: WorkflowPaths,
  logger = new Logger('Images'),
): Workflows | null {
  const workflows = workflowsFrom(paths);

  if (!workflows) {
    logger.log(
      'COMFY_WORKFLOW_PATH_SELFIE is not set; image generation is off',
    );
    return null;
  }

  if (paths.universal?.trim()) {
    logger.warn(
      'COMFY_WORKFLOW_PATH is set and no longer read: the universal graph is gone',
    );
  }

  logger.log(
    `Selfie workflow loaded from ${paths.selfie} (${Object.keys(workflows.selfie).length} nodes)`,
  );

  if (workflows.realism) {
    logger.log(
      `Realism workflow loaded from ${paths.realism} (${Object.keys(workflows.realism).length} nodes)`,
    );
  } else {
    logger.log(
      'COMFY_WORKFLOW_PATH_REALISM is not set; pictures of something use the selfie graph',
    );
  }

  return workflows;
}

export function loadConfiguredModels(
  path: string | undefined | null,
  logger = new Logger('Images'),
): Models {
  const models = modelsFrom(path);

  if (!Object.keys(models).length) {
    logger.log(
      'COMFY_MODELS_PATH is not set; each graph uses the models it was exported with',
    );
    return models;
  }

  logger.log(
    `Models: ${MODEL_FILES.map((k) => `${k}=${models[k] ?? 'from graph'}`).join(' ')}`,
  );

  return models;
}
