import dotenv from 'dotenv';
import { describeEnv, EnvValidationError, loadEnv } from './env.schema';

dotenv.config();

function load() {
  try {
    return loadEnv(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      // Fail fast with a readable message (and never echo values: only names and rules).
      console.error(`\n${error.message}\n\nFix backend/.env (or the host's environment settings) and restart.\n`);
      process.exit(1);
    }
    throw error;
  }
}

export const env = load();
export { describeEnv };
