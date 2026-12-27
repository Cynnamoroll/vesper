import { defineConfig } from 'e2e';
import { web } from '@e2e-dev/web';

export default defineConfig({
  tests: 'e2e/**/*.e2e.ts',
  targets: [
    {
      name: 'web',
      engine: web({
        chromiumSandbox: false,
        viewport: { width: 1360, height: 900 },
      }),
      app: {
        url: process.env.VESPER_E2E_URL ?? 'http://127.0.0.1:3417',
      },
    },
  ],
  workers: 1,
  assertionTimeout: 10_000,
});
