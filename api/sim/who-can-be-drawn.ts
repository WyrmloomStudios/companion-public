import 'dotenv/config';

import { db } from '../db';
import { companions } from '../db/schema';
import { toAppearance, toLora } from '../src/companions/appearance';

async function main() {
  const rows = await db
    .select({
      name: companions.name,
      appearance: companions.appearance,
      lora: companions.lora,
    })
    .from(companions);

  const base = process.env.COMFY_BASE_URL?.trim().replace(/\/$/, '');
  let onBox: string[] | null = null;

  if (base) {
    try {
      const res = await fetch(`${base}/object_info/LoraLoader`, {
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json()) as Record<string, never>;
      onBox = (
        body as never as Record<
          string,
          { input: { required: { lora_name: string[][] } } }
        >
      ).LoraLoader.input.required.lora_name[0];
    } catch {
      onBox = null;
    }
  }

  console.log('');
  console.log(
    onBox
      ? `ComfyUI has ${onBox.length} adapter(s).`
      : 'ComfyUI not reachable, so adapter files were not checked.',
  );
  console.log('');

  for (const row of rows) {
    const appearance = toAppearance(row.appearance);
    const lora = toLora(row.lora);

    const notes: string[] = [];
    if (!appearance) notes.push('NO APPEARANCE - cannot be drawn');
    if (!lora) notes.push('no adapter (works, less consistently)');
    else if (onBox && !onBox.includes(lora.file)) {
      notes.push(`ADAPTER MISSING ON BOX: ${lora.file}`);
    } else if (lora) notes.push(`${lora.file} @ ${lora.weight}`);

    console.log(`  ${String(row.name).padEnd(10)} ${notes.join('; ')}`);
  }

  console.log('');
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
