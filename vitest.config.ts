import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

// Integration specs read DATABASE_URL_TEST from .env.test. The file is
// optional: when it is absent the integration suite is skipped.
config({ path: '.env.test', quiet: true });

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
  },
});
