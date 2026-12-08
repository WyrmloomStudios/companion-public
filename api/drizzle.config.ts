import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.warn(
    '[drizzle.config] DATABASE_URL is missing — generate/push/studio need it.',
  );
}

export default defineConfig({
  out: './drizzle',
  schema: './db/schema.ts',
  dialect: 'postgresql',
  dbCredentials: {
    url: url ?? '',
  },
});
