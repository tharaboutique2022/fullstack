import dotenv from 'dotenv';

/**
 * Resolve the test database URL and refuse to run against anything that could be real data.
 * Tests must never touch the development database.
 */
export function resolveTestDatabaseUrl(): string {
  dotenv.config();
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error('DATABASE_URL_TEST is not set. Add a separate test database URL to backend/.env.');
  }
  const dbName = (url: string) => new URL(url).pathname.replace(/^\//, '');
  const name = dbName(testUrl);
  if (!/test/i.test(name)) {
    throw new Error(`Refusing to run tests: database name "${name}" does not contain "test".`);
  }
  if (process.env.DATABASE_URL && dbName(process.env.DATABASE_URL) === name) {
    throw new Error('Refusing to run tests: DATABASE_URL_TEST points at the same database as DATABASE_URL.');
  }
  return testUrl;
}
