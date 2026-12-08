import { pgConfig } from '../../db/connection';

const base = 'postgres://app@db.example.internal:25060/companion';

describe('how a pool connects, from the URL and a CA', () => {
  it('passes a plain development URL through untouched', () => {
    expect(pgConfig(base)).toEqual({ connectionString: base });
  });

  it('verifies against the CA when one is given, with the mode taken off the URL', () => {
    const config = pgConfig(`${base}?sslmode=require`, 'CERT');
    expect(config.ssl).toEqual({ ca: 'CERT' });
    expect(config.connectionString).toBe(base);

    expect(pgConfig(base, 'CERT').ssl).toEqual({ ca: 'CERT' });

    expect(pgConfig(`${base}?sslmode=require`, '  ').ssl).toEqual({
      rejectUnauthorized: false,
    });
  });

  it('gives require and prefer their libpq meaning without a CA: encrypted, unverified', () => {
    for (const mode of ['require', 'prefer']) {
      const config = pgConfig(`${base}?sslmode=${mode}`);
      expect(config.ssl).toEqual({ rejectUnauthorized: false });
      expect(config.connectionString).toBe(base);
    }
  });

  it('leaves verification on when verification was asked for and no CA given', () => {
    for (const mode of ['verify-ca', 'verify-full']) {
      expect(pgConfig(`${base}?sslmode=${mode}`).ssl).toBe(true);
    }
    expect(pgConfig(`${base}?sslmode=disable`)).toEqual({
      connectionString: base,
    });
  });

  it('keeps the other query parameters and drops a libpq compatibility flag', () => {
    const config = pgConfig(
      `${base}?sslmode=require&application_name=api&uselibpqcompat=true`,
    );
    expect(config.connectionString).toBe(`${base}?application_name=api`);
  });
});
