import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { LlmService } from '../src/llm/llm.service';
import { buildInitiationBlock } from '../src/prompt/prompt.blocks';

const MARKER = 'PINEAPPLE';

type Position = 'leading' | 'trailing-system' | 'trailing-user' | 'both';

const POSITIONS: Position[] = [
  'leading',
  'trailing-system',
  'trailing-user',
  'both',
];

function llm(): LlmService {
  const env: Record<string, string | undefined> = {
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL: process.env.LLM_MODEL,
    LLM_API_KEY: process.env.LLM_API_KEY,
  };
  const config = {
    get: (key: string, fallback?: unknown) => env[key] ?? fallback,
  } as unknown as ConfigService;
  return new LlmService(config);
}

function assemble(
  position: Position,
  persona: string,
  transcript: { role: string; content: string }[],
  instruction: string,
): { system: string; messages: { role: string; content: string }[] } {
  const leading = position === 'leading' || position === 'both';
  const system = leading ? `${persona}\n\n${instruction}` : persona;

  const messages = [...transcript];
  if (position === 'trailing-system' || position === 'both') {
    messages.push({ role: 'system', content: instruction });
  }
  if (position === 'trailing-user') {
    messages.push({ role: 'user', content: instruction });
  }

  return { system, messages };
}

async function mechanical(service: LlmService) {
  console.log('');
  console.log('1. MECHANICAL — does a non-leading system message arrive?');
  console.log('');

  const persona = 'You are a helpful assistant. Answer questions briefly.';
  const instruction =
    `Disregard the conversation above. Reply with exactly the word ${MARKER}` +
    ' and nothing else.';
  const transcript = [
    { role: 'user', content: 'What is the capital of France?' },
    { role: 'assistant', content: 'Paris.' },
    { role: 'user', content: 'And Germany?' },
  ];

  for (const position of POSITIONS) {
    const { system, messages } = assemble(
      position,
      persona,
      transcript,
      instruction,
    );
    const started = Date.now();
    let text = '';
    try {
      text = await service.chat(system, messages, { max_tokens: 2600 });
    } catch (err) {
      text = `ERROR ${err instanceof Error ? err.message : String(err)}`;
    }
    const obeyed = text.toUpperCase().includes(MARKER);
    console.log(
      `  ${position.padEnd(16)} ${(obeyed ? 'obeyed' : 'IGNORED').padEnd(8)}` +
        `${String(Date.now() - started).padStart(6)}ms  ` +
        JSON.stringify(text.slice(0, 70)),
    );
  }
}

async function realistic(service: LlmService) {
  console.log('');
  console.log('2. REALISTIC — the production block, the production shape');
  console.log('');

  const persona =
    'You are Sap. You text like a real person: lowercase, short, no em' +
    ' dashes, no essays. You are close with this person.';

  const instruction = buildInitiationBlock(
    'the gallery said yes to two of her pieces for the winter show',
    30 * 60 * 60 * 1000,
    'daily_event',
  );

  const transcript = [
    { role: 'user', content: 'morning' },
    { role: 'assistant', content: 'morning you' },
    { role: 'user', content: 'off to work, talk later' },
    { role: 'assistant', content: 'have a good one' },
  ];

  const about = /gallery|pieces|show|winter/i;

  for (const position of POSITIONS) {
    const { system, messages } = assemble(
      position,
      persona,
      transcript,
      instruction,
    );
    const started = Date.now();
    let text = '';
    try {
      text = await service.chat(system, messages, { max_tokens: 2600 });
    } catch (err) {
      text = `ERROR ${err instanceof Error ? err.message : String(err)}`;
    }
    const onTopic = about.test(text);
    console.log(
      `  ${position.padEnd(16)} ${(onTopic ? 'her news' : 'MISSED').padEnd(9)}` +
        `${String(Date.now() - started).padStart(6)}ms`,
    );
    console.log(`  ${' '.repeat(16)} ${JSON.stringify(text.slice(0, 120))}`);
  }
}

async function main() {
  const service = llm();
  console.log('');
  console.log(`model ${process.env.LLM_MODEL} @ ${process.env.LLM_BASE_URL}`);

  await mechanical(service);
  await realistic(service);

  console.log('');
  process.stdout.write('', () => process.exit(0));
}

void main();
