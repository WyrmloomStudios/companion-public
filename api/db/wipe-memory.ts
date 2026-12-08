import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { CloudClient } from 'chromadb';

const COLLECTIONS = ['conversation_episodes', 'user_facts'] as const;

const PAGE_SIZE = 1000;

async function confirmWipe(): Promise<'proceed' | 'abort' | 'need-yes-flag'> {
  if (process.argv.includes('--yes')) {
    return 'proceed';
  }

  if (!input.isTTY || !output.isTTY) {
    return 'need-yes-flag';
  }

  const rl = createInterface({ input, output });
  try {
    const line = await rl.question(
      `\nThis will DELETE EVERY RECORD in ${COLLECTIONS.join(' and ')}.\n` +
        'All companions lose their long-term memory. Postgres is untouched.\n' +
        'Type YES in capitals to continue: ',
    );
    return line.trim() === 'YES' ? 'proceed' : 'abort';
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const decision = await confirmWipe();

  if (decision === 'need-yes-flag') {
    console.error(
      'No interactive terminal (stdin/stdout not a TTY).\n' +
        'To wipe without a prompt, run:\n' +
        '  tsx db/wipe-memory.ts --yes',
    );
    process.exit(1);
  }

  if (decision === 'abort') {
    console.error('Wipe cancelled (you did not type YES).');
    process.exit(1);
  }

  const apiKey = process.env.CHROMA_DB_KEY?.trim();
  const tenant = process.env.CHROMA_DB_TENANT?.trim();

  if (!apiKey || !tenant) {
    console.error('CHROMA_DB_KEY and CHROMA_DB_TENANT must both be set.');
    process.exit(1);
  }

  const client = new CloudClient({ apiKey, tenant, database: 'chat' });

  for (const name of COLLECTIONS) {
    const collection = await client.getCollection({ name });

    const before = await collection.count();
    if (before === 0) {
      console.log(`${name}: already empty.`);
      continue;
    }

    let removed = 0;

    for (;;) {
      const page = await collection.get({ limit: PAGE_SIZE });
      if (page.ids.length === 0) break;

      await collection.delete({ ids: page.ids });
      removed += page.ids.length;
      console.log(`${name}: deleted ${removed} / ${before}…`);
    }

    const after = await collection.count();
    if (after !== 0) {
      throw new Error(
        `${name}: ${after} records still present after deleting ${removed}. ` +
          'Something is writing to this collection — stop the API and re-run.',
      );
    }

    console.log(`${name}: wiped (${removed} records removed).`);
  }

  console.log(
    '\nDone. Restart the API; both collections are empty and will refill from new conversation.',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
