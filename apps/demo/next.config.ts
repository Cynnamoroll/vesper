import type { NextConfig } from 'next';
import { withEve } from 'eve/next';

const baseConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    '@vesper/harness-droid',
    '@vesper/eve-extension-droid',
    '@vesper/swarm-status-bridge',
  ],
  serverExternalPackages: ['@factory/droid-sdk'],
};

const eveConfig = withEve(baseConfig);

export default async function nextConfig(
  phase: string,
  context: { readonly defaultConfig: NextConfig },
): Promise<NextConfig> {
  if (process.env.VESPER_STANDALONE_DEMO === '1') {
    return baseConfig;
  }
  return eveConfig(phase, context);
}
