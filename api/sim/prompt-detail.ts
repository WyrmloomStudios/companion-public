import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

import { loadWorkflow } from '../src/images/workflow.loader';
import { fillWorkflow } from '../src/images/workflow';
import { modelsFrom } from '../src/images/workflow.provider';

const BASE = (process.env.COMFY_BASE_URL ?? '').replace(/\/$/, '');
const HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  'content-type': 'application/json',
};

const LEVELS: { name: string; prompt: string }[] = [
  {
    name: '1-bare',
    prompt: 'a woman sitting at a cafe table by a window',
  },
  {
    name: '2-current',

    prompt:
      'a photograph of a woman in fitted clothing, wearing a denim jacket over a white top, at a cafe table by a window, bright overcast daylight',
  },
  {
    name: '3-scene',

    prompt:
      'a photograph of a woman at a cafe table beside a tall window, wearing a denim jacket over a white top. She is turned three quarters towards the lens with one forearm resting on the table and a cup in front of her. Flat overcast daylight comes through the glass from her left, filling the shadows under her jaw and putting a soft highlight along her cheekbone. The cafe behind her is out of focus: wooden tables, the blurred street beyond the window. Shot from across the table at her eye level, head and shoulders filling the frame.',
  },
  {
    name: '4-vlm',

    prompt:
      'The image is a candid portrait with a shallow depth of field, captured on a fast lens in available light rather than under studio conditions. A woman sits at a cafe table beside a tall window, her upper body filling most of the frame, turned three quarters towards the camera with her gaze meeting the viewer. Her skin shows natural texture with visible pores across her nose and cheeks and no heavy makeup. She wears a pale denim jacket, slightly oversized, open over a plain white top; the denim is worn soft at the collar and the stitching catches the light. One forearm rests on the pale wood of the table, a white cup near her hand, a faint ring of condensation on the surface beside it. Flat overcast daylight enters from camera left through the glass, wrapping her face with soft shadow beneath the jawline and leaving a gentle highlight along the cheekbone and the bridge of the nose. Behind her the interior falls into smooth bokeh: the warm blur of wooden tables, a dark doorway, and beyond the window the muted greys of a street. The composition is tight and uncluttered, with negative space to her right, and nothing in the frame competes with her face.',
  },
];

function flagValue(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  if (at === -1) return undefined;

  const value = process.argv[at + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function wrapped(text: string, width = 76): string {
  const lines: string[] = [];
  let line = '';

  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(`   ${line}`);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(`   ${line}`);

  return lines.join('\n');
}

async function run(graph: object, out: string): Promise<string> {
  const res = await fetch(`${BASE}/prompt`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ prompt: graph }),
  });
  const submitted = (await res.json()) as {
    prompt_id?: string;
    node_errors?: unknown;
  };
  if (!submitted.prompt_id) {
    return `rejected: ${JSON.stringify(submitted.node_errors).slice(0, 200)}`;
  }

  for (let i = 0; i < 150; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const hr = await fetch(`${BASE}/history/${submitted.prompt_id}`, {
      headers: HEADERS,
    });
    const hist = (await hr.json()) as Record<
      string,
      {
        status?: { messages?: [string, { exception_message?: string }][] };
        outputs?: Record<
          string,
          { images?: { filename: string; subfolder?: string; type?: string }[] }
        >;
      }
    >;
    const entry = hist[submitted.prompt_id];
    if (!entry) continue;

    for (const m of entry.status?.messages ?? []) {
      if (m[0] === 'execution_error') return m[1].exception_message ?? 'failed';
    }

    const [image] = Object.values(entry.outputs ?? {}).flatMap(
      (o) => o.images ?? [],
    );
    if (image) {
      const q = new URLSearchParams({
        filename: image.filename,
        subfolder: image.subfolder ?? '',
        type: image.type ?? 'output',
      });
      const bytes = Buffer.from(
        await (
          await fetch(`${BASE}/view?${q}`, { headers: HEADERS })
        ).arrayBuffer(),
      );
      writeFileSync(out, bytes);
      return `${(bytes.length / 1024).toFixed(0)}KB`;
    }
  }
  return 'timed out';
}

async function main() {
  const path = process.env.COMFY_WORKFLOW_PATH_SELFIE;

  if (process.argv.includes('--dry')) {
    console.log('dry run, nothing sent\n');

    for (const level of LEVELS) {
      console.log(`── ${level.name}  (${level.prompt.length} chars)`);
      console.log(wrapped(level.prompt));
      console.log();
    }
    return;
  }

  if (!BASE || !path) {
    console.log('COMFY_BASE_URL and the workflow path both have to be set.');
    return;
  }

  try {
    const up = await fetch(`${BASE}/system_stats`, { headers: HEADERS });
    if (!up.ok) throw new Error(String(up.status));
  } catch {
    console.log(`Could not reach ComfyUI at ${BASE}. Start the pod and retry.`);
    return;
  }

  const template = loadWorkflow(path);
  const models = modelsFrom(process.env.COMFY_MODELS_PATH);

  const dir = join('sim', 'out', 'prompt-detail');
  mkdirSync(dir, { recursive: true });

  console.log('one seed, one subject, four prompt lengths\n');

  const loraFile = flagValue('lora');
  const token = flagValue('token');
  const lora = loraFile ? { file: loraFile, token, weight: 1 } : null;

  if (lora) {
    console.log(`adapter: ${lora.file} @ 1${token ? ` (${token})` : ''}`);
  }

  for (const level of LEVELS) {
    const started = Date.now();

    const prompt = token ? `${token}, ${level.prompt}` : level.prompt;

    const graph = fillWorkflow(template, {
      prompt,
      seed: 20260930,
      models,
      lora,
    });

    const suffix = lora ? '-lora' : '';
    const out = join(dir, `${level.name}${suffix}.png`);
    const result = await run(graph, out);

    console.log(
      `  ${level.name.padEnd(12)} ${String(level.prompt.length).padStart(4)} chars  ` +
        `${((Date.now() - started) / 1000).toFixed(0)}s  ${result}`,
    );
  }

  console.log(`\n-> ${dir}`);
}

main().catch((err) => console.error(String(err)));
