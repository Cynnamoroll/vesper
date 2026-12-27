import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const factoryPluginManifestSchema = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  description: z.string().min(10),
  author: z.object({
    name: z.string().min(1),
  }),
  skills: z.array(z.string().min(1)).min(1),
  hooks: z.record(z.string(), z.unknown()).refine((hooks) => Object.keys(hooks).length === 0, {
    message: 'Zero-footprint plugin must not register any hooks',
  }),
  capabilities: z.object({
    interceptsTurns: z.literal(false),
    requiresHostedBridge: z.literal(false),
  }),
});

function parseFrontmatter(markdown: string): {
  readonly frontmatter: Record<string, string>;
  readonly body: string;
} {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    throw new Error('Missing YAML frontmatter in SKILL.md');
  }
  const frontmatter: Record<string, string> = {};
  for (const line of match[1]!.split('\n')) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      frontmatter[key] = val;
    }
  }
  return { frontmatter, body: match[2]! };
}

describe('@vesper/droid-plugin-vercel-eve manifest and skill contract', () => {
  it('validates .factory-plugin/plugin.json against the zero-footprint Factory plugin schema', async () => {
    const manifestPath = resolve(PACKAGE_ROOT, '.factory-plugin/plugin.json');
    const raw = await readFile(manifestPath, 'utf8');
    const parsed = factoryPluginManifestSchema.parse(JSON.parse(raw));

    expect(parsed.name).toBe('droid-plugin-vercel-eve');
    expect(parsed.skills).toEqual(['skills/handoff-to-eve']);
    expect(parsed.hooks).toEqual({});
    expect(parsed.capabilities.interceptsTurns).toBe(false);
    expect(parsed.capabilities.requiresHostedBridge).toBe(false);
  });

  it('validates skills/handoff-to-eve/SKILL.md frontmatter, non-interception contract, and required handoff outputs', async () => {
    const skillPath = resolve(PACKAGE_ROOT, 'skills/handoff-to-eve/SKILL.md');
    const content = await readFile(skillPath, 'utf8');
    const { frontmatter, body } = parseFrontmatter(content);

    expect(frontmatter.name).toBe('handoff-to-eve');
    expect(frontmatter['disable-model-invocation']).toBe('true');
    expect(frontmatter.description).toMatch(/never intercepts normal Factory Droid work/i);

    // Non-interception contract.
    expect(body).toMatch(/\/handoff-to-eve/);
    expect(body).toMatch(/never.*intercept/i);
    expect(body).toMatch(/zero background hooks/i);

    // Required handoff receipt fields.
    expect(body).toMatch(/Workflow Run ID/i);
    expect(body).toMatch(/Agent Runs Trace Link/i);
    expect(body).toMatch(/Slack or Web Thread/i);
  });
});
