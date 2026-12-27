import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

const SVG_CONTAINMENT_CHECK = `(svgTestId) => {
  const svg = document.querySelector('[data-testid="' + svgTestId + '"]');
  if (!svg) return ['missing svg: ' + svgTestId];
  const svgRect = svg.getBoundingClientRect();
  const violations = [];
  const texts = svg.querySelectorAll('text');
  for (const el of texts) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.left < svgRect.left - 1 || r.right > svgRect.right + 1 || r.top < svgRect.top - 1 || r.bottom > svgRect.bottom + 1) {
      violations.push('svg-bounds:' + (el.textContent || '').trim());
    }
    const card = el.closest('[data-svg-card]');
    if (card) {
      const bgRect = card.querySelector(':scope > rect');
      if (bgRect) {
        const cr = bgRect.getBoundingClientRect();
        if (r.left < cr.left - 1 || r.right > cr.right + 1 || r.top < cr.top - 1 || r.bottom > cr.bottom + 1) {
          violations.push('card-overflow[' + card.getAttribute('data-svg-card') + ']:' + (el.textContent || '').trim() + ' (textRight=' + Math.round(r.right) + ', cardRight=' + Math.round(cr.right) + ')');
        }
      }
    }
  }
  return violations;
}`;

test('renders Vesper launch website, Factory-vs-eve bridge, crisp SVG diagrams, /docs hub, and zero horizontal overflow', async ({
  app,
  browser,
  screen,
}) => {
  await app.open('/');

  // Hero headline and value prop
  await expect(browser.locator('h1')).toContainText('Factory Droid for Vercel eve');
  await expect(browser.locator('h1')).toContainText('AI SDK Harnesses');

  // Zero horizontal page overflow on /
  const homeOverflow = await browser.evaluate<boolean>(
    '() => document.documentElement.scrollWidth <= window.innerWidth',
  );
  expect(homeOverflow).toBe(true);

  // Why Vesper Exists: Bridging Factory Droid and Vercel eve
  await expect(screen.getByTestId('why-vesper-section')).toBeVisible();
  await expect(screen.getByTestId('why-col-factory')).toContainText('@factory/droid-sdk/node');
  await expect(screen.getByTestId('why-col-eve')).toContainText('turn.paused');
  await expect(screen.getByTestId('why-col-gap')).toContainText('Factory Droid is missing');
  await expect(screen.getByTestId('why-additive-bar')).toContainText('STRICTLY ADDITIVE');

  // Vector SVG architectural diagrams switcher + strict text containment checks
  await expect(screen.getByTestId('system-diagrams')).toBeVisible();
  await expect(screen.getByTestId('svg-system-topology')).toBeVisible();
  const topoViolations = await browser.evaluate<string[], string>(
    SVG_CONTAINMENT_CHECK,
    'svg-system-topology',
  );
  expect(topoViolations).toEqual([]);

  await screen.getByTestId('system-diagrams-tab-sequence').tap();
  await expect(screen.getByTestId('svg-pause-resume-sequence')).toBeVisible();
  await expect(screen.getByTestId('system-diagrams-panel')).toContainText(
    'resumeSession(sessionId)',
  );
  const seqViolations = await browser.evaluate<string[], string>(
    SVG_CONTAINMENT_CHECK,
    'svg-pause-resume-sequence',
  );
  expect(seqViolations).toEqual([]);

  await screen.getByTestId('system-diagrams-tab-boundaries').tap();
  await expect(screen.getByTestId('svg-ecosystem-boundaries')).toBeVisible();
  await expect(screen.getByTestId('system-diagrams-panel')).toContainText('factory-external-acp');
  await expect(screen.getByTestId('system-diagrams-panel')).toContainText('swarm-mcp');
  const boundViolations = await browser.evaluate<string[], string>(
    SVG_CONTAINMENT_CHECK,
    'svg-ecosystem-boundaries',
  );
  expect(boundViolations).toEqual([]);

  // Interactive architecture stage inspector
  await expect(screen.getByTestId('architecture-diagram')).toBeVisible();
  await screen.getByTestId('pipeline-stage-sandbox').tap();
  await expect(screen.getByTestId('pipeline-detail')).toContainText(
    'Verifies 64-char SHA-256 checksum',
  );

  // Detailed 4-part "How It Works" technical breakdown
  await expect(screen.getByTestId('how-it-works-section')).toBeVisible();
  await expect(screen.getByTestId('how-card-snapshot-bootstrap')).toContainText(
    'Snapshot Bootstrap & Zero Baked Secrets',
  );
  await expect(screen.getByTestId('how-card-harness-otel')).toContainText('vesper.droid.turn');
  await expect(screen.getByTestId('how-card-approval-bridge')).toContainText(
    'ToolConfirmationOutcome',
  );
  await expect(screen.getByTestId('how-card-preview-self-heal')).toContainText('deployment.error');

  // Verified ecosystem gap matrix
  await expect(screen.getByTestId('gap-matrix-table')).toBeVisible();
  await expect(screen.getByTestId('gap-matrix-table')).toContainText('AI SDK HarnessV2 Adapter');
  await expect(screen.getByTestId('gap-matrix-table')).toContainText(
    'Preview Deployment Self-Healing',
  );

  // Package showcase
  await expect(screen.getByTestId('package-showcase')).toBeVisible();
  await expect(screen.getByTestId('package-showcase')).toContainText('@vesper/harness-droid');

  // Native Vercel self-hosting section
  await expect(screen.getByTestId('deploy-vercel-btn')).toBeVisible();
  await expect(browser.locator('#self-host')).toContainText('eve link');
  await expect(browser.locator('#self-host')).toContainText('npm run setup:self-host');
  await expect(browser.locator('#self-host')).toContainText('eve deploy');

  // Navigate to dedicated /docs hub and verify Factory-vs-eve bridge, API reference, and zero overflow
  await screen.getByTestId('nav-docs').tap();
  await browser.waitForURL(/\/docs$/);
  await expect(screen.getByTestId('docs-page')).toBeVisible();
  await expect(browser.locator('h1')).toContainText('Vesper Reference & Operations Guide');
  await expect(screen.getByTestId('docs-why-vesper')).toContainText('VESPER SOLVES THE GAP');
  await expect(screen.getByTestId('docs-diagrams')).toBeVisible();
  await expect(screen.getByTestId('docs-harness-config-table')).toContainText('maxAutonomyCeiling');
  await expect(screen.getByTestId('docs-extension-schema-table')).toContainText('approvalPolicy');
  await expect(screen.getByTestId('docs-section-plugin-bridge')).toContainText('[external=eve');
  await expect(screen.getByTestId('docs-section-self-hosting')).toContainText('VERCEL_OIDC_TOKEN');
  await expect(screen.getByTestId('docs-section-hardening')).toContainText(
    'computeWorkflowStepKey',
  );

  const docsOverflow = await browser.evaluate<boolean>(
    '() => document.documentElement.scrollWidth <= window.innerWidth',
  );
  expect(docsOverflow).toBe(true);

  // Navigate back to / and open interactive workbench
  await app.open('/');
  await screen.getByTestId('cta-workbench').tap();
  await browser.waitForURL(/\/demo$/);
  await expect(screen.getByTestId('workbench-shell')).toBeVisible();
  await expect(screen.getByTestId('launch-bug-fix-btn')).toBeVisible();
});
