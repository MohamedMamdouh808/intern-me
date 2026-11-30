import { spawnSync } from 'node:child_process';
import { config } from 'dotenv';

config({ path: '.env.test', quiet: true });
config({ path: '.env', quiet: true });

const testUrl = process.env.DATABASE_URL_TEST;

if (!testUrl) {
  console.error('DATABASE_URL_TEST is not defined in .env.test');
  process.exit(1);
}

if (testUrl === process.env.DATABASE_URL) {
  console.error(
    'Refusing to run integration tests against the application database',
  );
  process.exit(1);
}

const result = spawnSync('prisma', ['migrate', 'deploy'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    DATABASE_URL: testUrl,
  },
});

process.exit(result.status ?? 1);
