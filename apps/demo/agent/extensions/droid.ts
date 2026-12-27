import droidExtension from '@vesper/eve-extension-droid';
import { droidExtensionConfigSchema } from '@vesper/eve-extension-droid/extension';

const parsedConfig = droidExtensionConfigSchema.parse({
  droidVersion: process.env.VESPER_DROID_VERSION ?? '1.28.0',
  defaultAutonomy: 'low',
  maxAutonomyCeiling: 'medium',
  model: process.env.VESPER_MODEL ?? 'anthropic/claude-sonnet-4.6',
  emitOtelSpans: true,
  wallClockTimeoutMs: 15 * 60 * 1000,
  approvalPolicy: 'auto',
});

export default droidExtension(parsedConfig);
