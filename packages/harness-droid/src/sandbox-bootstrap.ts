import { createHash } from 'node:crypto';
import {
  HarnessError,
  type HarnessV1NetworkSandboxSession,
  type HarnessV1SandboxTemplate,
  type HarnessV2,
  type HarnessV2Bootstrap,
  type HarnessV2NetworkPolicy,
  type HarnessV2RequestTransformation,
} from '@ai-sdk/harness';
import { createHarnessSandboxTemplate } from '@ai-sdk/harness/agent';
import {
  createVercelNetworkSandboxSession,
  type VercelNetworkSandboxSessionCreateOptions,
} from '@ai-sdk/sandbox-vercel';
import {
  DEFAULT_DROID_DOWNLOAD_BASE_URL,
  DEFAULT_DROID_NETWORK_ALLOWLIST,
  DEFAULT_DROID_SHA256,
  DEFAULT_DROID_VERSION,
  type DroidNetworkPolicy,
  type DroidRuntimeCredentials,
  type DroidSandboxRunner,
} from './types.js';

const PINNED_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;

/**
 * Patterns forbidden inside snapshot/bootstrap recipes to guarantee secrets are
 * never baked into reusable sandbox images.
 */
const BAKED_SECRET_PATTERNS: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
  { label: 'FACTORY_API_KEY assignment', regex: /\bFACTORY_API_KEY\s*=\s*["']?[^\s"'$]+/i },
  { label: 'VERCEL_OIDC_TOKEN assignment', regex: /\bVERCEL_OIDC_TOKEN\s*=\s*["']?[^\s"'$]+/i },
  { label: 'AI_GATEWAY_API_KEY assignment', regex: /\bAI_GATEWAY_API_KEY\s*=\s*["']?[^\s"'$]+/i },
  { label: 'Factory API key literal', regex: /\bfk-[A-Za-z0-9_-]{12,}\b/ },
  { label: 'Bearer token literal', regex: /\bBearer\s+[A-Za-z0-9._-]{16,}\b/ },
  { label: 'Generic secret assignment', regex: /\b[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN)\s*=\s*["']?[A-Za-z0-9._-]{12,}/ },
];

/**
 * Thrown when sandbox bootstrap violates security invariants (invalid pin,
 * SHA-256 mismatch, baked secret detected, or disallowed egress).
 */
export class DroidBootstrapSecurityError extends HarnessError {
  readonly code:
    | 'INVALID_PIN'
    | 'CHECKSUM_MISMATCH'
    | 'BAKED_SECRET_DETECTED'
    | 'INVALID_NETWORK_POLICY'
    | 'BOOTSTRAP_COMMAND_FAILED';

  constructor(
    code: DroidBootstrapSecurityError['code'],
    message: string,
    cause?: unknown,
  ) {
    super({ message, cause });
    this.code = code;
  }
}

export interface DroidBootstrapRecipeOptions {
  readonly droidVersion?: string;
  readonly droidSha256?: string;
  readonly downloadBaseUrl?: string;
  readonly platform?: string;
  readonly arch?: string;
  readonly extraFiles?: ReadonlyArray<{ readonly path: string; readonly content: string }>;
}

/**
 * Computes the hex-encoded SHA-256 digest of a buffer or UTF-8 string and
 * compares it case-insensitively against an expected 64-char hex digest.
 */
export function verifySha256Digest(
  payload: Uint8Array | string,
  expectedSha256: string,
): { readonly ok: boolean; readonly actualSha256: string; readonly expectedSha256: string } {
  const normalizedExpected = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normalizedExpected)) {
    throw new DroidBootstrapSecurityError(
      'INVALID_PIN',
      `Invalid expected SHA-256 digest: "${expectedSha256}". Expected 64 hex characters.`,
    );
  }
  const actualSha256 = createHash('sha256').update(payload).digest('hex');
  return {
    ok: actualSha256 === normalizedExpected,
    actualSha256,
    expectedSha256: normalizedExpected,
  };
}

/**
 * Scans every file and command in a bootstrap recipe to ensure no credentials
 * or tokens are baked into reusable sandbox snapshots.
 */
export function validateNoBakedSecrets(bootstrap: HarnessV2Bootstrap): void {
  for (const file of bootstrap.files) {
    for (const pattern of BAKED_SECRET_PATTERNS) {
      if (pattern.regex.test(file.content)) {
        throw new DroidBootstrapSecurityError(
          'BAKED_SECRET_DETECTED',
          `Refusing bootstrap recipe: detected ${pattern.label} in bootstrap file "${file.path}". Credentials must be injected at runtime only.`,
        );
      }
    }
  }
  for (const cmd of bootstrap.commands) {
    for (const pattern of BAKED_SECRET_PATTERNS) {
      if (pattern.regex.test(cmd.command)) {
        throw new DroidBootstrapSecurityError(
          'BAKED_SECRET_DETECTED',
          `Refusing bootstrap recipe: detected ${pattern.label} in bootstrap command. Credentials must be injected at runtime only.`,
        );
      }
    }
  }
}

/**
 * Builds a deterministic, secret-free `HarnessV2Bootstrap` recipe that installs
 * a pinned Factory Droid CLI release, verifies its `.sha256` checksum prior to
 * execution, and disables auto-updates.
 */
export function buildDroidBootstrapRecipe(
  options: DroidBootstrapRecipeOptions = {},
): HarnessV2Bootstrap {
  const droidVersion = options.droidVersion ?? DEFAULT_DROID_VERSION;
  const droidSha256 = (options.droidSha256 ?? DEFAULT_DROID_SHA256).trim().toLowerCase();
  const downloadBaseUrl = (options.downloadBaseUrl ?? DEFAULT_DROID_DOWNLOAD_BASE_URL).replace(
    /\/+$/,
    '',
  );
  const platform = options.platform ?? 'linux';
  const arch = options.arch ?? 'x64';

  if (!PINNED_SEMVER_RE.test(droidVersion)) {
    throw new DroidBootstrapSecurityError(
      'INVALID_PIN',
      `Droid version "${droidVersion}" must be an explicit pinned semver (e.g. "1.28.0").`,
    );
  }
  if (!SHA256_HEX_RE.test(droidSha256)) {
    throw new DroidBootstrapSecurityError(
      'INVALID_PIN',
      `Droid SHA-256 "${droidSha256}" must be a 64-character hex digest.`,
    );
  }

  const archiveArch = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : arch;
  const downloadUrl = `${downloadBaseUrl}/${droidVersion}/${platform}/${arch}/droid`;
  const archiveUrl = `${downloadBaseUrl}/${droidVersion}/droid-${platform}-${archiveArch}.tar.gz`;
  const checksumUrl = `${downloadUrl}.sha256`;

  const installScript = [
    '#!/usr/bin/env sh',
    'set -eu',
    `DROID_VERSION="${droidVersion}"`,
    `EXPECTED_SHA256="${droidSha256}"`,
    `DOWNLOAD_URL="${downloadUrl}"`,
    `ARCHIVE_URL="${archiveUrl}"`,
    `CHECKSUM_URL="${checksumUrl}"`,
    'INSTALL_DIR="${HOME:-/root}/.local/bin"',
    'TMP_BIN="${INSTALL_DIR}/.droid-${DROID_VERSION}.tmp"',
    'TMP_ARCHIVE="${INSTALL_DIR}/.droid-${DROID_VERSION}.tar.gz"',
    'mkdir -p "${INSTALL_DIR}"',
    'if command -v tar >/dev/null 2>&1 && command -v gzip >/dev/null 2>&1 && curl -fsSL "${ARCHIVE_URL}" -o "${TMP_ARCHIVE}" 2>/dev/null; then',
    '  tar -xOzf "${TMP_ARCHIVE}" droid > "${TMP_BIN}"',
    '  rm -f "${TMP_ARCHIVE}"',
    'else',
    '  rm -f "${TMP_ARCHIVE}"',
    '  curl -fsSL "${DOWNLOAD_URL}" -o "${TMP_BIN}"',
    'fi',
    'ACTUAL_SHA256="$(sha256sum "${TMP_BIN}" | awk \'{print $1}\' | tr \'A-F\' \'a-f\')"',
    'if [ "${ACTUAL_SHA256}" != "${EXPECTED_SHA256}" ]; then',
    '  rm -f "${TMP_BIN}"',
    '  echo "SHA-256 verification failed: expected ${EXPECTED_SHA256}, got ${ACTUAL_SHA256}" >&2',
    '  exit 1',
    'fi',
    'chmod 0755 "${TMP_BIN}"',
    'mv -f "${TMP_BIN}" "${INSTALL_DIR}/droid"',
  ].join('\n');

  const envConfig = [
    '# Vesper Droid sandbox runtime defaults (no secrets baked into snapshots)',
    'FACTORY_DROID_AUTO_UPDATE_ENABLED=false',
    `VESPER_DROID_VERSION=${droidVersion}`,
    `VESPER_DROID_SHA256=${droidSha256}`,
  ].join('\n');

  const recipe: HarnessV2Bootstrap = {
    harnessId: 'droid',
    bootstrapDir: 'droid',
    files: [
      { path: 'droid/install-droid.sh', content: installScript },
      { path: 'droid/droid.env', content: envConfig },
      ...(options.extraFiles ?? []),
    ],
    commands: [{ command: 'sh install-droid.sh' }],
  };

  validateNoBakedSecrets(recipe);
  return recipe;
}

/**
 * Converts a `DroidNetworkPolicy` into a `HarnessV2NetworkPolicy` enforcing an
 * explicit allowlist of outbound hosts.
 */
export function toHarnessNetworkPolicy(
  policy?: DroidNetworkPolicy,
): HarnessV2NetworkPolicy {
  const effectiveAllow = policy?.allow ?? DEFAULT_DROID_NETWORK_ALLOWLIST;
  if (effectiveAllow.length === 0 && (!policy?.allowedCIDRs || policy.allowedCIDRs.length === 0)) {
    return { mode: 'deny-all' };
  }

  for (const host of effectiveAllow) {
    if (host.trim() === '*' || host.trim() === '') {
      throw new DroidBootstrapSecurityError(
        'INVALID_NETWORK_POLICY',
        `Wildcard or empty host "${host}" is forbidden in networkPolicy.allow.`,
      );
    }
  }

  const deniedCIDRs = policy?.deniedCIDRs ?? ['169.254.169.254/32'];

  if (effectiveAllow.length > 0) {
    return {
      mode: 'custom',
      allowedHosts: [...new Set(effectiveAllow)],
      ...(policy?.allowedCIDRs ? { allowedCIDRs: [...policy.allowedCIDRs] } : {}),
      deniedCIDRs,
    };
  }

  return {
    mode: 'custom',
    allowedCIDRs: [...(policy?.allowedCIDRs ?? [])],
    deniedCIDRs,
  };
}

/**
 * Builds out-of-sandbox HTTPS request transformation rules so credentials are
 * injected outside the sandbox security boundary at runtime, never inside snapshots.
 */
export function buildRuntimeRequestTransformations(
  credentials?: DroidRuntimeCredentials,
): ReadonlyArray<HarnessV2RequestTransformation> {
  if (!credentials) {
    return [];
  }

  const transformations: HarnessV2RequestTransformation[] = [];

  if (credentials.factoryApiKey) {
    transformations.push({
      match: { host: 'api.factory.ai' },
      transform: {
        headers: {
          authorization: `Bearer ${credentials.factoryApiKey}`,
          ...(credentials.extraHeaders ?? {}),
        },
      },
    });
  }

  const gatewayToken = credentials.vercelOidcToken ?? credentials.aiGatewayApiKey;
  if (gatewayToken) {
    const gatewayHost = extractHost(
      credentials.aiGatewayBaseUrl ?? 'https://ai-gateway.vercel.sh',
    );
    transformations.push({
      match: { host: gatewayHost },
      transform: {
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          ...(credentials.vercelOidcToken
            ? { 'x-vercel-oidc-token': credentials.vercelOidcToken }
            : {}),
          ...(credentials.extraHeaders ?? {}),
        },
      },
    });
  }

  return transformations;
}

/**
 * Constructs scoped runtime-only environment variables for launching Droid.
 * Always disables auto-updates.
 */
export function buildRuntimeDroidEnv(
  credentials?: DroidRuntimeCredentials,
  options?: { readonly useRequestTransformations?: boolean },
): Record<string, string> {
  const env: Record<string, string> = {
    FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false',
  };

  if (!credentials) {
    return env;
  }

  if (credentials.aiGatewayBaseUrl) {
    env.AI_GATEWAY_BASE_URL = credentials.aiGatewayBaseUrl;
  }

  // When out-of-sandbox request transformations are installed, pass non-secret placeholders
  // into the sandbox process instead of raw secrets.
  if (options?.useRequestTransformations) {
    if (credentials.factoryApiKey) {
      env.FACTORY_API_KEY = 'vesper-brokered-factory-credential';
    }
    if (credentials.vercelOidcToken) {
      env.VERCEL_OIDC_TOKEN = 'vesper-brokered-vercel-oidc-token';
    }
    if (credentials.aiGatewayApiKey) {
      env.AI_GATEWAY_API_KEY = 'vesper-brokered-ai-gateway-key';
    }
    return env;
  }

  if (credentials.factoryApiKey) {
    env.FACTORY_API_KEY = credentials.factoryApiKey;
  }
  if (credentials.vercelOidcToken) {
    env.VERCEL_OIDC_TOKEN = credentials.vercelOidcToken;
  }
  if (credentials.aiGatewayApiKey) {
    env.AI_GATEWAY_API_KEY = credentials.aiGatewayApiKey;
  }

  return env;
}

/**
 * Produces a `HarnessV1SandboxTemplate` compatible with `@ai-sdk/harness/agent`'s
 * `createHarnessSandboxTemplate` and `@ai-sdk/sandbox-vercel`.
 */
export async function createDroidHarnessSandboxTemplate(
  harness: HarnessV2,
): Promise<HarnessV1SandboxTemplate | undefined> {
  if (harness.bootstrap) {
    validateNoBakedSecrets(harness.bootstrap);
  }
  return createHarnessSandboxTemplate({
    harnesses: [harness],
  });
}

export interface PrepareDroidSandboxOptions {
  readonly sandbox: DroidSandboxRunner;
  readonly droidVersion?: string;
  readonly droidSha256?: string;
  readonly downloadBaseUrl?: string;
  readonly networkPolicy?: DroidNetworkPolicy;
  readonly credentials?: DroidRuntimeCredentials;
  readonly extraBootstrapFiles?: ReadonlyArray<{ readonly path: string; readonly content: string }>;
  readonly abortSignal?: AbortSignal;
}

export interface PreparedDroidSandboxResult {
  readonly droidVersion: string;
  readonly droidSha256: string;
  readonly verifiedSha256: string;
  readonly networkPolicy: HarnessV2NetworkPolicy;
  readonly appliedRequestTransformations: ReadonlyArray<HarnessV2RequestTransformation>;
  readonly runtimeEnv: Record<string, string>;
  readonly bootstrap: HarnessV2Bootstrap;
}

/**
 * Prepares a Droid sandbox at `open()` / runtime:
 * 1. Builds and validates the secret-free bootstrap recipe.
 * 2. Enforces `networkPolicy.allow` egress rules on the sandbox.
 * 3. Runs the pinned install script and verifies the binary's SHA-256 checksum
 *    before execution.
 * 4. Injects scoped runtime credentials via request transformations (or runtime env),
 *    never into snapshot recipes.
 */
export async function prepareDroidSandbox(
  options: PrepareDroidSandboxOptions,
): Promise<PreparedDroidSandboxResult> {
  const droidVersion = options.droidVersion ?? DEFAULT_DROID_VERSION;
  const expectedSha256 = (options.droidSha256 ?? DEFAULT_DROID_SHA256).trim().toLowerCase();

  const bootstrap = buildDroidBootstrapRecipe({
    droidVersion,
    droidSha256: expectedSha256,
    downloadBaseUrl: options.downloadBaseUrl,
    extraFiles: options.extraBootstrapFiles,
  });

  const networkPolicy = toHarnessNetworkPolicy(options.networkPolicy);
  if (options.sandbox.setNetworkPolicy) {
    await options.sandbox.setNetworkPolicy(networkPolicy);
  }

  // Write secret-free bootstrap files if supported by the sandbox runner.
  if (options.sandbox.writeTextFile) {
    for (const file of bootstrap.files) {
      await options.sandbox.writeTextFile({
        path: file.path,
        content: file.content,
        abortSignal: options.abortSignal,
      });
    }
  }

  // Execute bootstrap install commands with auto-update disabled and no secrets.
  for (const cmd of bootstrap.commands) {
    const result = await options.sandbox.run({
      command: cmd.command,
      workingDirectory: bootstrap.bootstrapDir,
      env: { FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' },
      abortSignal: options.abortSignal,
    });
    if (result.exitCode !== 0) {
      const detail = result.stderr || result.stdout || `exit code ${result.exitCode}`;
      if (/sha-?256|checksum/i.test(detail)) {
        throw new DroidBootstrapSecurityError(
          'CHECKSUM_MISMATCH',
          `Droid binary SHA-256 verification failed during bootstrap: ${detail.trim()}`,
        );
      }
      throw new DroidBootstrapSecurityError(
        'BOOTSTRAP_COMMAND_FAILED',
        `Droid bootstrap command failed: ${detail.trim()}`,
      );
    }
  }

  // Explicitly verify the installed binary's SHA-256 before execution.
  const verifyResult = await options.sandbox.run({
    command: 'sha256sum "${HOME:-/root}/.local/bin/droid"',
    env: { FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' },
    abortSignal: options.abortSignal,
  });

  if (verifyResult.exitCode !== 0) {
    throw new DroidBootstrapSecurityError(
      'CHECKSUM_MISMATCH',
      `Failed to hash installed droid binary: ${verifyResult.stderr || verifyResult.stdout}`,
    );
  }

  const actualSha256 = verifyResult.stdout.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!SHA256_HEX_RE.test(actualSha256) || actualSha256 !== expectedSha256) {
    throw new DroidBootstrapSecurityError(
      'CHECKSUM_MISMATCH',
      `Installed droid binary checksum mismatch: expected ${expectedSha256}, got ${actualSha256 || '(empty)'}`,
    );
  }

  // Inject scoped runtime credentials strictly after snapshot/bootstrap preparation.
  const transformations = buildRuntimeRequestTransformations(options.credentials);
  let usedTransformations = false;
  if (transformations.length > 0 && options.sandbox.addRequestTransformations) {
    await options.sandbox.addRequestTransformations(transformations);
    usedTransformations = true;
  }

  const runtimeEnv = buildRuntimeDroidEnv(options.credentials, {
    useRequestTransformations: usedTransformations,
  });

  return {
    droidVersion,
    droidSha256: expectedSha256,
    verifiedSha256: actualSha256,
    networkPolicy,
    appliedRequestTransformations: usedTransformations ? transformations : [],
    runtimeEnv,
    bootstrap,
  };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface OpenDroidVercelSandboxOptions {
  readonly harness: HarnessV2;
  readonly networkPolicy?: DroidNetworkPolicy;
  readonly credentials?: DroidRuntimeCredentials;
  readonly vercelOptions?: DistributiveOmit<VercelNetworkSandboxSessionCreateOptions, 'template'>;
}

/**
 * Opens a native Vercel Sandbox via `@ai-sdk/sandbox-vercel` using the harness's
 * secret-free `createHarnessSandboxTemplate`, applies `networkPolicy.allow`, and
 * injects runtime credentials via out-of-sandbox request transformations.
 */
export async function openDroidVercelSandbox(
  options: OpenDroidVercelSandboxOptions,
): Promise<{
  readonly sandbox: HarnessV1NetworkSandboxSession;
  readonly runtimeEnv: Record<string, string>;
}> {
  const template = await createDroidHarnessSandboxTemplate(options.harness);
  const createOptions: VercelNetworkSandboxSessionCreateOptions = options.vercelOptions
    ? ({ ...options.vercelOptions, template } as VercelNetworkSandboxSessionCreateOptions)
    : { template };
  const sandbox = await createVercelNetworkSandboxSession(createOptions);

  const networkPolicy = toHarnessNetworkPolicy(options.networkPolicy);
  if (sandbox.setNetworkPolicy) {
    await sandbox.setNetworkPolicy(networkPolicy);
  }

  const transformations = buildRuntimeRequestTransformations(options.credentials);
  let usedTransformations = false;
  if (transformations.length > 0 && sandbox.addRequestTransformations) {
    await sandbox.addRequestTransformations(transformations);
    usedTransformations = true;
  }

  return {
    sandbox,
    runtimeEnv: buildRuntimeDroidEnv(options.credentials, {
      useRequestTransformations: usedTransformations,
    }),
  };
}

function extractHost(urlString: string): string {
  try {
    return new URL(urlString).host;
  } catch {
    return urlString;
  }
}
