import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const WHICH = process.argv[2] ?? 'test_image_person.jpg';

const ASK =
  'Describe what is in this image in one sentence. If there is legible text, quote it.';

function imageAsDataUrl(name: string): string {
  const path = resolve(process.cwd(), 'test', name);
  const bytes = readFileSync(path);
  console.log(`${name}: ${(bytes.length / 1024).toFixed(1)} KB`);
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}

async function ask(label: string, baseURL: string, model: string, key: string) {
  const url = `${baseURL.replace(/\/$/, '')}/chat/completions`;
  const started = Date.now();

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: ASK },
              { type: 'image_url', image_url: { url: imageAsDataUrl(WHICH) } },
            ],
          },
        ],
        max_tokens: 300,
      }),
      signal: AbortSignal.timeout(90_000),
    });

    const took = Date.now() - started;
    const body = await res.text();

    if (!res.ok) {
      console.log(`\n${label}: HTTP ${res.status} in ${took}ms`);
      console.log(`  ${body.slice(0, 400)}`);
      return false;
    }

    const json = JSON.parse(body) as {
      model?: string;
      usage?: Record<string, number>;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
    };

    console.log(`\n${label}: OK in ${took}ms`);
    console.log(`  model billed: ${json.model ?? '(not stated)'}`);
    console.log(`  usage: ${JSON.stringify(json.usage ?? {})}`);
    console.log(`  finish_reason: ${json.choices?.[0]?.finish_reason ?? '?'}`);
    console.log(
      `  said: ${json.choices?.[0]?.message?.content ?? '(nothing)'}`,
    );
    return true;
  } catch (err) {
    console.log(
      `\n${label}: threw after ${Date.now() - started}ms -- ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return false;
  }
}

async function main(): Promise<void> {
  const key = process.env.LLM_API_KEY ?? process.env.ZAI_API_KEY ?? '';
  const model = process.env.VISION_MODEL ?? 'glm-4.6v-flash';
  const coding =
    process.env.LLM_BASE_URL ?? 'https://api.z.ai/api/coding/paas/v4';

  const standard = coding.replace('/api/coding/paas/', '/api/paas/');

  if (!key) throw new Error('no LLM_API_KEY or ZAI_API_KEY');

  console.log(`model: ${model}`);
  console.log(`coding:   ${coding}`);
  console.log(`standard: ${standard}`);

  const onCoding = await ask('coding plan', coding, model, key);
  if (!onCoding) await ask('standard', standard, model, key);

  process.exit(0);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
