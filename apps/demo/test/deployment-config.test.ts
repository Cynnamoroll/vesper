import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, '../../..');

describe('Vercel services and Eve extension deployment configuration', () => {
  it('declares web and eve services in vercel.json with /eve/v1/(.*) routed before web catch-all', () => {
    const vercelJsonPath = resolve(REPO_ROOT, 'vercel.json');
    const config = JSON.parse(readFileSync(vercelJsonPath, 'utf8')) as {
      services?: Record<
        string,
        {
          root?: string;
          framework?: string;
          installCommand?: string;
          buildCommand?: string;
          outputDirectory?: string;
        }
      >;
      rewrites?: Array<{
        source?: string;
        destination?: { service?: string };
      }>;
    };

    expect(config.services?.web).toEqual({
      root: '.',
      framework: 'nextjs',
      installCommand: 'env -u npm_config_cache-dir npm ci',
      buildCommand:
        "env -u npm_config_cache-dir sh -c 'npm run build --workspace=@vesper/harness-droid && npm run build --workspace=@vesper/eve-extension-droid && npm run build --workspace=@vesper/swarm-status-bridge && npm run build --workspace=@vesper/demo'",
      outputDirectory: 'apps/demo/.next',
    });

    expect(config.services?.eve).toEqual({
      root: 'apps/demo',
      framework: 'eve',
      installCommand: 'env -u npm_config_cache-dir npm ci --prefix=../..',
      buildCommand:
        "env -u npm_config_cache-dir sh -c 'npm run build --prefix=../.. --workspace=@vesper/harness-droid && npm run build --prefix=../.. --workspace=@vesper/eve-extension-droid && npx eve build'",
      outputDirectory: '.vercel/output',
    });

    const rewrites = config.rewrites ?? [];
    const eveIndex = rewrites.findIndex(
      (entry) =>
        entry.source === '/eve/v1/(.*)' && entry.destination?.service === 'eve',
    );
    const webIndex = rewrites.findIndex(
      (entry) =>
        entry.source === '/(.*)' && entry.destination?.service === 'web',
    );

    expect(eveIndex).toBeGreaterThanOrEqual(0);
    expect(webIndex).toBeGreaterThan(eveIndex);
  });

  it('declares eve.extension source and dist metadata and workflow export in @vesper/eve-extension-droid package.json', () => {
    const pkgPath = resolve(
      REPO_ROOT,
      'packages/eve-extension-droid/package.json',
    );
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      eve?: {
        extension?: {
          source?: string;
          dist?: string;
        };
      };
      exports?: {
        '.'?: {
          types?: string;
          workflow?: string;
          default?: string;
        };
      };
    };

    expect(pkg.eve?.extension).toEqual({
      source: './extension',
      dist: './dist/eve',
    });
    expect(pkg.exports?.['.']).toEqual({
      types: './dist/index.d.ts',
      workflow: './dist/eve/extension.mjs',
      default: './dist/index.mjs',
    });
  });

  it('includes nonempty authored agent instructions and direct SandboxEnvironment export', async () => {
    const instructionsPath = resolve(
      REPO_ROOT,
      'apps/demo/agent/instructions.md',
    );
    expect(existsSync(instructionsPath)).toBe(true);
    const contents = readFileSync(instructionsPath, 'utf8').trim();
    expect(contents.length).toBeGreaterThan(0);

    const sandboxMod = await import('../agent/sandbox');
    const env = sandboxMod.default as {
      provider?: string;
      open?: unknown;
    };
    expect(typeof env).toBe('object');
    expect(env.provider).toBe('vercel');
    expect(typeof env.open).toBe('function');
  });

  it('omits root-directory from all Deploy with Vercel URLs so repository-root services govern clones', () => {
    const deployUrlFiles = [
      'README.md',
      'docs/self-hosting.md',
      'apps/demo/src/app/page.tsx',
      'apps/demo/src/app/docs/page.tsx',
    ];

    for (const relPath of deployUrlFiles) {
      const text = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      const matches = text.match(/https:\/\/vercel\.com\/new\/clone\?[^\s)'"]+/g) ?? [];
      expect(matches.length, `expected Deploy URL in ${relPath}`).toBeGreaterThan(0);
      for (const rawUrl of matches) {
        const parsed = new URL(rawUrl);
        expect(parsed.searchParams.get('repository-url')).toBe(
          'https://github.com/Cynnamoroll/vesper',
        );
        expect(parsed.searchParams.has('root-directory')).toBe(false);
      }
    }
  });

  it('does not override Vercel managed Node version via root engines.node', () => {
    const rootPkg = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'),
    ) as { engines?: { node?: string } };
    expect(rootPkg.engines?.node).toBeUndefined();
  });
});
