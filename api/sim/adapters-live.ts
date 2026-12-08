import 'dotenv/config';

import { db } from '../db';
import { companions } from '../db/schema';
import { toLora } from '../src/companions/appearance';
import { installedAdapters } from '../src/images/adapters.check';
import { loadWorkflow } from '../src/images/workflow.loader';
import { ComfyWorkflow, nodeFor, SLOT } from '../src/images/workflow';
import { simWorkflowPaths } from './workflow-paths';

const BASE = (process.env.COMFY_BASE_URL ?? '').replace(/\/$/, '');
const HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  'content-type': 'application/json',
};

function probeFor(template: ComfyWorkflow, file: string): ComfyWorkflow {
  const graph = structuredClone(template);
  const lora = nodeFor(graph, SLOT.lora);
  if (!lora) throw new Error(`No "${SLOT.lora}" node in the workflow`);

  lora.inputs.lora_name = file;

  lora.inputs.strength_model = 1;
  lora.inputs.strength_clip = 1;

  return graph;
}

async function probe(
  template: ComfyWorkflow,
  file: string,
): Promise<string | null> {
  const res = await fetch(`${BASE}/prompt`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ prompt: probeFor(template, file) }),
  });

  const submitted = (await res.json()) as {
    prompt_id?: string;
    node_errors?: Record<string, unknown>;
  };

  if (!submitted.prompt_id) {
    return `rejected: ${JSON.stringify(submitted.node_errors).slice(0, 200)}`;
  }

  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 2000));

    const hr = await fetch(`${BASE}/history/${submitted.prompt_id}`, {
      headers: HEADERS,
    });
    const hist = (await hr.json()) as Record<
      string,
      {
        status?: {
          completed?: boolean;
          messages?: [string, { exception_message?: string }][];
        };
      }
    >;
    const entry = hist[submitted.prompt_id];
    if (!entry) continue;

    for (const m of entry.status?.messages ?? []) {
      if (m[0] === 'execution_error') {
        return m[1].exception_message ?? 'failed';
      }
    }

    if (entry.status?.completed !== undefined) return null;
  }

  return 'timed out';
}

async function main() {
  if (!BASE) {
    console.log('COMFY_BASE_URL is not set, so there is nothing to ask.');
    return;
  }

  const template = loadWorkflow(simWorkflowPaths().selfie!);

  const rows = await db.select().from(companions);
  const withAdapters = rows.flatMap((c) => {
    const lora = toLora(c.lora);
    return lora ? [{ name: c.name ?? '(unnamed)', file: lora.file }] : [];
  });

  if (!withAdapters.length) {
    console.log('No companion has an adapter configured.');
    return;
  }

  const installed = await installedAdapters(BASE);
  if (installed === null) {
    console.log(
      `Could not reach ComfyUI at ${BASE}.\n` +
        'As far as this can tell nothing is wrong with the adapters -- ' +
        'start the pod and run it again.',
    );
    return;
  }

  console.log(`${withAdapters.length} adapter(s) to check\n`);

  let broken = 0;

  for (const { name, file } of withAdapters) {
    if (!installed.includes(file)) {
      console.log(`  ${name}: ${file} — NOT ON THE POD`);
      broken++;
      continue;
    }

    const failure = await probe(template, file);
    if (failure) {
      console.log(`  ${name}: ${file} — FAILED TO LOAD`);
      console.log(`      ${failure}`);
      broken++;
    } else {
      console.log(`  ${name}: ${file} — loads`);
    }
  }

  console.log(
    `\n${broken} of ${withAdapters.length} adapter(s) would fail a photograph.`,
  );
  process.exit(broken ? 1 : 0);
}

main().catch((err) => {
  console.error(String(err));
  process.exit(1);
});
