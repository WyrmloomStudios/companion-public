import type { PoolConfig } from 'pg';

export function pgConfig(databaseUrl: string, caCert?: string): PoolConfig {
  const url = new URL(databaseUrl);
  const sslmode = url.searchParams.get('sslmode');
  const ca = caCert?.trim();
  if (!sslmode && !ca) return { connectionString: databaseUrl };

  url.searchParams.delete('sslmode');
  url.searchParams.delete('uselibpqcompat');
  const connectionString = url.toString();

  if (ca) return { connectionString, ssl: { ca } };
  if (sslmode === 'require' || sslmode === 'prefer') {
    return { connectionString, ssl: { rejectUnauthorized: false } };
  }
  if (sslmode === 'disable') return { connectionString };

  return { connectionString, ssl: true };
}
