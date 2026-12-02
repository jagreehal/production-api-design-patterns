import autoAntiSlop from 'auto-anti-slop';
import { defineConfig } from 'oxlint';

export default defineConfig({
  ...autoAntiSlop,
  ignorePatterns: [
    ...autoAntiSlop.ignorePatterns,
    '.tmp',
    '**/dist',
    '**/brand',
    '**/routeTree.gen.ts',
  ],
  jsPlugins: [...(autoAntiSlop.jsPlugins ?? []), 'eslint-plugin-awaitly'],
  rules: {
    ...autoAntiSlop.rules,
    // An unnamed run traces as a bare 'run' span.
    'awaitly/workflow-unnamed-trace': 'error',
    // autotel-message-contract's checks assert (and throw) themselves.
    'vitest/expect-expect': [
      'error',
      {
        assertFunctionNames: [
          'expect',
          '**.thenContractIsUnchanged',
          '**.thenBackwardCompatible',
          '**.thenForwardCompatible',
        ],
      },
    ],
  },
  overrides: [
    ...autoAntiSlop.overrides,
    {
      // Scripts whose output is the console.
      files: ['packages/core/src/seed/cli.ts'],
      rules: { 'no-console': 'off' },
    },
    {
      // k6 scripts run in k6's runtime, which provides these.
      files: ['apps/api/k6/**'],
      globals: { __ENV: 'readonly', __VU: 'readonly', __ITER: 'readonly' },
    },
  ],
});
