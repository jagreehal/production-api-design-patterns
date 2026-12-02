import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    telemetry: 'src/telemetry.ts',
    'seed/index': 'src/seed/index.ts',
    testing: 'src/testing.ts',
  },
  format: 'esm',
  platform: 'node',
  dts: true,
});
