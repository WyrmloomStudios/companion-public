import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { pgConfig } from './connection';
import * as schema from './schema';

export const db = drizzle(
  new pg.Pool(
    pgConfig(process.env.DATABASE_URL!, process.env.DATABASE_CA_CERT),
  ),
  { schema },
);
