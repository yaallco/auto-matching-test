import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The integration tests start a Postgres container and load the seed.
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
