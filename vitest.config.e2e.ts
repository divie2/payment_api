import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Load the TEST database settings before anything else, so e2e tests never touch the dev/prod DB.
// In CI there is no .env.test file: the settings come from the workflow's environment variables.
if (existsSync('.env.test')) {
  process.loadEnvFile('.env.test');
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
  },
});
