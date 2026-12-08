import { readFileSync } from 'fs';

import { ComfyWorkflow, nodeFor, SLOT } from '../src/images/workflow';
import { checkWorkflow, readWorkflow } from '../src/images/workflow.loader';

const path = process.argv[2] ?? process.env.COMFY_WORKFLOW_PATH_SELFIE;

if (!path) {
  console.log('Give it a path, or set COMFY_WORKFLOW_PATH_SELFIE.');
  process.exit(1);
}

let workflow: ComfyWorkflow;
try {
  workflow = readWorkflow(readFileSync(path, 'utf8'));
} catch (err) {
  console.log('');
  console.log(`  ${err instanceof Error ? err.message : String(err)}`);
  console.log('');
  process.exit(1);
}

const nodes = Object.entries(workflow);
console.log('');
console.log(`${path}`);
console.log(`${nodes.length} nodes`);
console.log('');

console.log('Slots');
for (const [slot, title] of Object.entries(SLOT)) {
  const found = nodeFor(workflow, title);
  const titled = nodes.find(([, n]) => n === found)?.[0];

  console.log(
    found
      ? `  ok       ${title.padEnd(16)} -> node ${titled} (${found.class_type})`
      : `  MISSING  ${title.padEnd(16)} -> nothing titled this, and no unique fallback`,
  );
  void slot;
}

const loaderish = nodes.filter(
  ([, n]) =>
    /lora/i.test(n.class_type) ||
    Object.keys(n.inputs).some((k) => /lora/i.test(k)),
);

console.log('');
console.log('Anything LoRA-shaped');
if (loaderish.length === 0) {
  console.log('  none');
}
for (const [id, node] of loaderish) {
  const stock = node.class_type === 'LoraLoader';
  console.log(
    `  ${stock ? 'stock   ' : 'CUSTOM  '} node ${id}  ${node.class_type}  title=${
      node._meta?.title ?? '(none)'
    }`,
  );
}

const problems = checkWorkflow(workflow);

console.log('');
if (problems.length === 0) {
  console.log('Usable. The app will start with this.');
} else {
  console.log('Not usable yet:');
  for (const p of problems) console.log(`  [${p.slot}] ${p.detail}`);
}

if (loaderish.some(([, n]) => n.class_type !== 'LoraLoader')) {
  console.log('');
  console.log(
    '  Note: a non-stock LoRA node is present. `fillWorkflow` writes',
  );
  console.log(
    '  lora_name/strength_model/strength_clip, which a custom loader',
  );
  console.log('  may not read. Check before trusting a generated face.');
}

console.log('');
