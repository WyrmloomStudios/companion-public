import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { db } from '../db';
import { companions } from '../db/schema';
import { toLora } from '../src/companions/appearance';
import { ComfyClient } from '../src/images/comfy.client';
import { ComfyWorkflow } from '../src/images/workflow';

function probe(file: string): ComfyWorkflow {
  return {
    '1': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: 'realism_checkpoint.safetensors',
        weight_dtype: 'default',
      },
      _meta: { title: 'probe model' },
    },
    '2': {
      class_type: 'LoraLoaderModelOnly',
      inputs: { lora_name: file, strength_model: 1, model: ['1', 0] },
      _meta: { title: 'probe adapter' },
    },
    '3': {
      class_type: 'KSampler',
      inputs: {
        model: ['2', 0],
        seed: 0,
        steps: 1,
        cfg: 1,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1,
      },
      _meta: { title: 'probe sampler' },
    },
    '4': {
      class_type: 'VAELoader',
      inputs: { vae_name: 'wan_2.1_vae.safetensors' },
      _meta: { title: 'probe vae' },
    },
    '5': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 0] },
      _meta: { title: 'probe decode' },
    },
    '6': {
      class_type: 'SaveImage',
      inputs: { images: ['5', 0], filename_prefix: 'probe/never' },
      _meta: { title: 'probe output' },
    },
  };
}

async function main() {
  const rows = await db
    .select({ name: companions.name, lora: companions.lora })
    .from(companions);
  const comfy = new ComfyClient({
    get: (key: string) => process.env[key],
  } as unknown as ConfigService);

  for (const row of rows) {
    const lora = toLora(row.lora);
    if (!lora) continue;
    let verdict: string;
    try {
      await comfy.run(probe(lora.file));
      verdict = 'UNEXPECTED: ran';
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      verdict = text.includes('lora_name')
        ? 'MISSING'
        : text.includes('required_input_missing')
          ? 'ok     '
          : `unclear: ${text.slice(0, 160)}`;
    }
    console.log(`${verdict}  ${row.name.padEnd(8)} ${lora.file}`);
  }
  process.exit(0);
}

void main();
