import { readFileSync } from 'fs';

import {
  ComfyNode,
  ComfyWorkflow,
  nodeFor,
  SEED_INPUTS,
  seedInputOf,
  SLOT,
  WorkflowError,
} from './workflow';

export interface WorkflowProblem {
  slot: string;
  detail: string;
}

export function readWorkflow(text: string): ComfyWorkflow {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new WorkflowError(
      `Workflow is not JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new WorkflowError('Workflow must be a JSON object');
  }

  if ('nodes' in (parsed as Record<string, unknown>)) {
    throw new WorkflowError(
      'This looks like the editor save format. Export with "Save (API format)" instead -- the API format is a flat map of node id to node.',
    );
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) throw new WorkflowError('Workflow has no nodes');

  for (const [id, node] of entries) {
    const shaped =
      node &&
      typeof node === 'object' &&
      typeof (node as ComfyNode).class_type === 'string' &&
      typeof (node as ComfyNode).inputs === 'object';

    if (!shaped) {
      throw new WorkflowError(
        `Node "${id}" has no class_type or inputs; this is not an API-format export`,
      );
    }
  }

  return parsed as ComfyWorkflow;
}

export function checkWorkflow(workflow: ComfyWorkflow): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];

  const missing = (title: string): boolean => nodeFor(workflow, title) === null;

  if (missing(SLOT.positive)) {
    problems.push({
      slot: SLOT.positive,
      detail: `No node titled "${SLOT.positive}" and no single unclaimed CLIPTextEncode to fall back to. There is nowhere to put the prompt.`,
    });
  }

  if (missing(SLOT.lora)) {
    problems.push({
      slot: SLOT.lora,
      detail: `No node titled "${SLOT.lora}" and no single LoraLoader. A companion with a trained face would be refused rather than drawn as somebody else.`,
    });
  }

  const sampler = nodeFor(workflow, SLOT.sampler);

  if (!sampler) {
    problems.push({
      slot: SLOT.sampler,
      detail: `No node titled "${SLOT.sampler}" and no single KSampler, KSamplerAdvanced or RandomNoise, so the seed is never set and every picture will be the same one.`,
    });
  } else if (!seedInputOf(sampler)) {
    problems.push({
      slot: SLOT.sampler,
      detail: `The "${SLOT.sampler}" node is a ${sampler.class_type}, which has no ${SEED_INPUTS.join(' or ')} input. The seed cannot be set, so every picture will be the same one. Title the node that holds the seed instead -- on a FLUX-lineage graph that is usually RandomNoise.`,
    });
  }

  return problems;
}

export function loadWorkflow(path: string): ComfyWorkflow {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new WorkflowError(
      `Cannot read workflow at ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const workflow = readWorkflow(text);
  const problems = checkWorkflow(workflow);

  if (problems.length > 0) {
    throw new WorkflowError(
      `Workflow at ${path} is not usable:\n${problems
        .map((p) => `  [${p.slot}] ${p.detail}`)
        .join('\n')}`,
    );
  }

  return workflow;
}
