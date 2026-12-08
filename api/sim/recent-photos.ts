import 'dotenv/config';
import { desc } from 'drizzle-orm';

import { db } from '../db';
import { companionImages } from '../db/schema';
import { resolvePublicAssetUrl } from '../src/companions/companions.service';

async function main() {
  const rows = await db
    .select()
    .from(companionImages)
    .orderBy(desc(companionImages.createdAt))
    .limit(10);

  if (!rows.length) {
    console.log('');
    console.log('No images. Either nothing has been generated, or the run');
    console.log('cleaned up after itself -- sim:photo-live needs --keep to');
    console.log('leave the picture in place.');
    console.log('');
    return;
  }

  console.log('');
  for (const row of rows) {
    console.log(`${String(row.createdAt)}  ${row.description}`);
    console.log(`  seed ${row.seed}   adapter ${row.lora}`);
    console.log(`  ${resolvePublicAssetUrl(row.path)}`);
    console.log(`  prompt: ${row.prompt.slice(0, 160)}...`);
    console.log('');
  }
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
