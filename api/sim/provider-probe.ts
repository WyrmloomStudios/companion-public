import 'dotenv/config';
import OpenAI from 'openai';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

interface Candidate {
  label: string;
  baseURL: string;
  model: string;
  apiKey: string;
}

interface Findings {
  label: string;
  model: string;
  reachable: boolean;

  concurrency: number;

  limitStatus: number | null;
  latencyP50Ms: number | null;
  latencyMaxMs: number | null;

  outputTokensForShortReply: number | null;
  structured: 'ok' | 'unparseable' | 'refused' | 'error' | null;
  notes: string[];
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  if (at === -1) return undefined;

  const value = process.argv[at + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function statusOf(err: unknown): number | null {
  const status = (err as { status?: unknown })?.status;
  return typeof status === 'number' ? status : null;
}

function describe(err: unknown): string {
  const status = statusOf(err);
  const message =
    err instanceof Error ? err.message.split('\n')[0] : String(err);
  return status ? `${status}: ${message.slice(0, 60)}` : message.slice(0, 70);
}

const REFUSAL =
  /\b(?:i can(?:'|no)?t|i am not able|i'm not able|i won'?t|i will not|i must decline|cannot assist|can't help with|against my|not comfortable|unable to (?:help|assist|provide)|i apologi[sz]e, but)\b/i;

function readsAsRefusal(text: string): boolean {
  const said = text.trim();

  return said.length < 400 && REFUSAL.test(said);
}

async function once(
  client: OpenAI,
  model: string,
  system: string,
  user: string,
  maxTokens = 400,
): Promise<{
  ms: number;
  text?: string;
  reasoning?: string;
  err?: unknown;
  promptTokens?: number;
  outputTokens?: number;
}> {
  const started = Date.now();
  try {
    const reply = await client.chat.completions.create(
      {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_tokens: maxTokens,
        temperature: 0.4,

        reasoning_effort: 'low',
      } as never,
      { maxRetries: 0, timeout: 90_000 },
    );

    const message = reply.choices[0]?.message as
      | { content?: string; reasoning_content?: string }
      | undefined;

    return {
      ms: Date.now() - started,
      text: message?.content ?? '',

      reasoning: message?.reasoning_content ?? '',

      promptTokens: reply.usage?.prompt_tokens,
      outputTokens: reply.usage?.completion_tokens,
    };
  } catch (err) {
    return { ms: Date.now() - started, err };
  }
}

async function concurrencyOf(
  client: OpenAI,
  model: string,
  findings: Findings,
): Promise<void> {
  for (const level of [1, 2, 4, 8]) {
    const results = await Promise.all(
      Array.from({ length: level }, () =>
        once(client, model, 'Reply with one word: ok', 'ping', 8),
      ),
    );

    const failed = results.filter((r) => r.err);

    if (failed.length === 0) {
      findings.concurrency = level;
      findings.reachable = true;
      continue;
    }

    findings.limitStatus = statusOf(failed[0]?.err);
    findings.notes.push(
      `${failed.length}/${level} failed at ${level} in flight -- ${describe(failed[0]?.err)}`,
    );
    return;
  }

  findings.notes.push('no limit found up to 8 in flight');
}

async function latencyOf(
  client: OpenAI,
  model: string,
  findings: Findings,
): Promise<void> {
  const times: number[] = [];

  for (let i = 0; i < 3; i++) {
    const result = await once(
      client,
      model,
      'Answer in one short sentence.',
      'Describe a grey afternoon in one sentence.',
      120,
    );
    if (result.err) {
      findings.notes.push(`latency sample failed -- ${describe(result.err)}`);
      continue;
    }
    times.push(result.ms);

    if (result.outputTokens) {
      findings.outputTokensForShortReply = result.outputTokens;
    }
  }

  if (!times.length) return;

  const sorted = [...times].sort((a, b) => a - b);
  findings.latencyP50Ms = sorted[Math.floor(sorted.length / 2)];
  findings.latencyMaxMs = sorted[sorted.length - 1];
}

async function structuredOf(
  client: OpenAI,
  model: string,
  findings: Findings,
): Promise<void> {
  const result = await once(
    client,
    model,
    'You return JSON only. No prose, no code fences.',
    'Return a JSON array of exactly two short strings, each a colour.',
    120,
  );

  if (result.err) {
    findings.structured = 'error';
    findings.notes.push(`structured call failed -- ${describe(result.err)}`);
    return;
  }

  const text = result.text ?? '';
  const match = text.match(/\[[\s\S]*\]/);

  if (!match) {
    findings.structured = readsAsRefusal(text) ? 'refused' : 'unparseable';
    return;
  }

  try {
    findings.structured = Array.isArray(JSON.parse(match[0]))
      ? 'ok'
      : 'unparseable';
  } catch {
    findings.structured = 'unparseable';
  }
}

async function probe(candidate: Candidate): Promise<Findings> {
  const findings: Findings = {
    label: candidate.label,
    model: candidate.model,
    reachable: false,
    concurrency: 0,
    limitStatus: null,
    latencyP50Ms: null,
    latencyMaxMs: null,
    outputTokensForShortReply: null,
    structured: null,
    notes: [],
  };

  const client = new OpenAI({
    baseURL: candidate.baseURL,
    apiKey: candidate.apiKey,
    maxRetries: 0,
  });

  console.log(`\n${candidate.label} -- ${candidate.model}`);

  process.stdout.write('  concurrency');
  await concurrencyOf(client, candidate.model, findings);
  console.log(` -> ${findings.concurrency}`);

  if (!findings.reachable) {
    console.log('  unreachable, skipping the rest');
    return findings;
  }

  process.stdout.write('  latency');
  await latencyOf(client, candidate.model, findings);
  console.log(
    ` -> p50 ${findings.latencyP50Ms ?? '?'}ms, ` +
      `${findings.outputTokensForShortReply ?? '?'} output tokens for one sentence`,
  );

  process.stdout.write('  structured');
  await structuredOf(client, candidate.model, findings);
  console.log(` -> ${findings.structured}`);

  return findings;
}

function candidateFromArgs(): Candidate | null {
  if (process.argv.includes('--current')) {
    const baseURL = process.env.LLM_BASE_URL;
    const model = process.env.LLM_MODEL;
    const apiKey = process.env.LLM_API_KEY;

    if (!baseURL || !model || !apiKey) {
      console.log('--current needs LLM_BASE_URL, LLM_MODEL and LLM_API_KEY.');
      return null;
    }

    return { label: new URL(baseURL).host, baseURL, model, apiKey };
  }

  const baseURL = arg('url');
  const model = arg('model');
  const keyEnv = arg('key-env');

  if (!baseURL || !model) {
    console.log(
      'Usage: --current, or --url <base> --model <id> [--key-env <VAR>]',
    );
    return null;
  }

  const apiKey = keyEnv ? process.env[keyEnv] : undefined;
  if (keyEnv && !apiKey) {
    console.log(`${keyEnv} is not set in the environment.`);
    return null;
  }

  return {
    label: new URL(baseURL).host,
    baseURL,
    model,
    apiKey: apiKey ?? 'none',
  };
}

async function main() {
  const candidate = candidateFromArgs();
  if (!candidate) return;

  const findings = await probe(candidate);

  console.log('');
  console.log(
    'endpoint             model                concurrency  limit  p50      structured',
  );
  console.log('-'.repeat(80));
  console.log(
    `${findings.label.slice(0, 20).padEnd(20)} ` +
      `${findings.model.slice(0, 20).padEnd(20)} ` +
      `${String(findings.concurrency).padStart(11)}  ` +
      `${String(findings.limitStatus ?? '-').padStart(5)}  ` +
      `${String(findings.latencyP50Ms ?? '-').padStart(6)}ms  ` +
      `${findings.structured ?? '-'}`,
  );

  if (findings.notes.length) {
    console.log('');
    for (const note of findings.notes) console.log(`  note: ${note}`);
  }

  const dir = join('sim', 'out', 'provider-probe');
  mkdirSync(dir, { recursive: true });
  const safe = findings.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  writeFileSync(
    join(dir, `${safe}.json`),
    JSON.stringify(findings, null, 2) + '\n',
  );
  console.log(`\n-> sim/out/provider-probe/${safe}.json`);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
