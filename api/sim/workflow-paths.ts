import { WorkflowPaths } from '../src/images/workflow.provider';

const DEFAULTS = {
  selfie: 'workflows/selfie.json',
  realism: 'workflows/realism.json',
  models: 'workflows/models.json',
};

function from(key: string, fallback?: string): string | undefined {
  const set = process.env[key]?.trim();
  if (set) return set;
  if (fallback) console.log(`${key} is not set; using ${fallback}`);
  return fallback;
}

export function simWorkflowPaths(): WorkflowPaths {
  return {
    selfie: from('COMFY_WORKFLOW_PATH_SELFIE', DEFAULTS.selfie),
    realism: from('COMFY_WORKFLOW_PATH_REALISM', DEFAULTS.realism),
  };
}

export function simModelsPath(): string {
  return from('COMFY_MODELS_PATH', DEFAULTS.models)!;
}

export function simGraphPaths(): string[] {
  const paths = simWorkflowPaths();
  return [
    ...new Set([paths.selfie, paths.realism].filter((p): p is string => !!p)),
  ];
}
