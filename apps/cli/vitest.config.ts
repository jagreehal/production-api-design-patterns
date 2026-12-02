import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.int.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
