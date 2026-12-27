import { createDroidSandboxEnvironment } from '@vesper/eve-extension-droid/sandbox';

export default createDroidSandboxEnvironment({
  droidVersion: process.env.VESPER_DROID_VERSION ?? '1.28.0',
  droidSha256: process.env.VESPER_DROID_SHA256,
  networkPolicyAllow: [
    'api.factory.ai',
    'downloads.factory.ai',
    'ai-gateway.vercel.sh',
    'api.vercel.com',
    'registry.npmjs.org',
    'github.com',
    'api.github.com',
  ],
});
