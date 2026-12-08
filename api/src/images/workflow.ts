import { Lora } from '../companions/appearance';

export interface ComfyNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
}

export type ComfyWorkflow = Record<string, ComfyNode>;

export const SLOT = {
  positive: 'Positive Prompt',
  negative: 'Negative Prompt',

  lora: 'CharacterLora',
  sampler: 'Sampler',

  style: 'Style',

  checkpoint: 'Checkpoint',
  clip: 'CLIP',
  vae: 'VAE',
} as const;

export type HeldBy = 'self' | 'other';

export type ModelFile = 'checkpoint' | 'clip' | 'vae';

export interface Models {
  checkpoint?: string;
  clip?: string;
  vae?: string;
}

const MODEL_INPUTS: Record<string, readonly string[]> = {
  [SLOT.checkpoint]: ['unet_name', 'ckpt_name'],
  [SLOT.clip]: ['clip_name'],
  [SLOT.vae]: ['vae_name'],
};

const MODEL_KEY = {
  [SLOT.checkpoint]: 'checkpoint',
  [SLOT.clip]: 'clip',
  [SLOT.vae]: 'vae',
} as const satisfies Record<string, ModelFile>;

export type Subject = 'self' | 'scene';

export interface Workflows {
  selfie: ComfyWorkflow;

  realism?: ComfyWorkflow;
}

export const GRAPHS = ['selfie', 'realism'] as const;
export type Graph = (typeof GRAPHS)[number];

export function graphFor(
  workflows: Workflows,
  shot: {
    subject?: Subject | null;
    heldBy?: HeldBy | null;
  },
): ComfyWorkflow {
  return shot.subject === 'scene' || shot.heldBy === 'other'
    ? (workflows.realism ?? workflows.selfie)
    : workflows.selfie;
}

const CLASSES_FOR: Record<string, string[]> = {
  [SLOT.positive]: ['CLIPTextEncode'],
  [SLOT.negative]: ['CLIPTextEncode'],

  [SLOT.lora]: ['LoraLoader', 'LoraLoaderModelOnly'],

  [SLOT.sampler]: [
    'KSampler',
    'KSamplerAdvanced',
    'RandomNoise',
    'SeedGenerator',
  ],
  [SLOT.checkpoint]: ['UNETLoader', 'CheckpointLoaderSimple'],
  [SLOT.clip]: ['CLIPLoader'],
  [SLOT.vae]: ['VAELoader'],
};

export const SEED_INPUTS = ['seed', 'noise_seed'] as const;

export function framingFrom(workflow: ComfyWorkflow): string | null {
  const node = nodeFor(workflow, SLOT.style);
  const text = node?.inputs?.text;

  if (typeof text !== 'string') return null;

  return text.trim() || null;
}

export function negativeIn(workflow: ComfyWorkflow): string | null {
  const text = nodeFor(workflow, SLOT.negative)?.inputs?.text;

  return typeof text === 'string' ? text.trim() || null : null;
}

export function seedInputOf(node: ComfyNode): string | null {
  return SEED_INPUTS.find((name) => name in node.inputs) ?? null;
}

export interface Shot {
  prompt: string;

  negative?: string;

  lora?: Lora | null;

  models?: Models;

  seed: number;
}

const ALSO_TITLED: Record<string, string[]> = {
  [SLOT.positive]: [
    'CLIP Text Encode (Prompt)',
    'CLIP Text Encode (Positive Prompt)',
  ],
  [SLOT.negative]: ['CLIP Text Encode (Negative Prompt)'],
  [SLOT.lora]: ['Load Character Lora', 'Load Character LoRA'],
  [SLOT.checkpoint]: ['Load Diffusion Model', 'Load Checkpoint'],
  [SLOT.clip]: ['Load CLIP'],
  [SLOT.vae]: ['Load VAE'],
};

export function nodeFor(
  workflow: ComfyWorkflow,
  title: string,
): ComfyNode | null {
  for (const candidate of [title, ...(ALSO_TITLED[title] ?? [])]) {
    const found = titledExactly(workflow, candidate);
    if (found) return found;
  }

  const titled = Object.values(workflow).filter(
    (n) => n._meta?.title?.trim() === title,
  );

  if (titled.length === 1) return titled[0];

  if (titled.length > 1) return null;

  const claimed = new Set<string>(Object.values(SLOT));
  const wanted = CLASSES_FOR[title] ?? [];

  const byClass = Object.values(workflow).filter((n) => {
    if (!wanted.includes(n.class_type)) return false;

    const otherTitle = n._meta?.title?.trim();
    return !otherTitle || !claimed.has(otherTitle);
  });

  return byClass.length === 1 ? byClass[0] : null;
}

function titledExactly(
  workflow: ComfyWorkflow,
  title: string,
): ComfyNode | null {
  const wanted = title.trim().toLowerCase();
  const found = Object.values(workflow).filter(
    (n) => n._meta?.title?.trim().toLowerCase() === wanted,
  );

  return found.length === 1 ? found[0] : null;
}

function setStrength(node: ComfyNode, weight: number): void {
  node.inputs.strength_model = weight;

  if ('strength_clip' in node.inputs) node.inputs.strength_clip = weight;
}

export class WorkflowError extends Error {}

export function fillWorkflow(
  template: ComfyWorkflow,
  shot: Shot,
): ComfyWorkflow {
  const workflow = structuredClone(template);

  const positive = nodeFor(workflow, SLOT.positive);
  if (!positive) {
    throw new WorkflowError(
      `No node titled "${SLOT.positive}" and no single CLIPTextEncode to fall back to. Title the positive prompt node in ComfyUI.`,
    );
  }
  positive.inputs.text = shot.prompt;

  if (shot.negative !== undefined) {
    const negative = nodeFor(workflow, SLOT.negative);
    if (negative && negative !== positive) negative.inputs.text = shot.negative;
  }

  const loraNode = nodeFor(workflow, SLOT.lora);

  if (shot.lora) {
    if (!loraNode) {
      throw new WorkflowError(
        `A LoRA was requested (${shot.lora.file}) but the workflow has no node titled "${SLOT.lora}". Refusing rather than generating somebody else's face.`,
      );
    }

    loraNode.inputs.lora_name = shot.lora.file;
    setStrength(loraNode, shot.lora.weight);
  } else if (loraNode) {
    setStrength(loraNode, 0);
  }

  for (const slot of [SLOT.checkpoint, SLOT.clip, SLOT.vae] as const) {
    const wanted = shot.models?.[MODEL_KEY[slot]];
    if (!wanted) continue;

    const node = nodeFor(workflow, slot);
    if (!node) {
      throw new WorkflowError(
        `${wanted} was configured for the "${slot}" slot but the workflow has no node titled "${slot}" and no single ${(CLASSES_FOR[slot] ?? []).join(' or ')} to fall back to.`,
      );
    }

    const input = MODEL_INPUTS[slot].find((name) => name in node.inputs);
    if (!input) {
      throw new WorkflowError(
        `The "${slot}" node is a ${node.class_type}, which has no ${MODEL_INPUTS[slot].join(' or ')} input. ${wanted} cannot be selected, so the graph would quietly keep the model it was exported with.`,
      );
    }

    node.inputs[input] = wanted;
  }

  const sampler = nodeFor(workflow, SLOT.sampler);
  if (sampler) {
    const input = seedInputOf(sampler);
    if (input) sampler.inputs[input] = shot.seed;
  }

  return workflow;
}

export function someSeed(): number {
  return Math.floor(Math.random() * 2 ** 48);
}
