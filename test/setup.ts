import 'dotenv/config';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST is required');
}

const databaseUrl = new URL(testDatabaseUrl);

if (
  !['localhost', '127.0.0.1'].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== '/pharmacy_test'
) {
  throw new Error(
    'Tests are only allowed to use the local pharmacy_test database',
  );
}

process.env.DATABASE_URL = testDatabaseUrl;