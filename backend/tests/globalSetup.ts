import { execSync } from 'child_process';
import { resolveTestDatabaseUrl } from './helpers/testDb';

// Apply all migrations to the test database (creates it if missing). Dev data is never touched.
export default function setup() {
  const url = resolveTestDatabaseUrl();
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: url },
  });
}
