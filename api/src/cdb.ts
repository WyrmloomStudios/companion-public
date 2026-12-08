import { CloudClient } from 'chromadb';

const apiKey = process.env.CHROMA_DB_KEY?.trim();
const tenant = process.env.CHROMA_DB_TENANT?.trim();
if (!apiKey || !tenant) {
  throw new Error(
    'CHROMA_DB_KEY and CHROMA_DB_TENANT must both be set: the memory store is Chroma Cloud and the API cannot start without it',
  );
}

const client = new CloudClient({
  apiKey,
  tenant,
  database: 'chat',
});

export default client;
