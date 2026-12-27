import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test('runs durable droid workflow, renders streamdown + trace drawer, persists approval across reload, and maintains zero UI overlap', async ({
  app,
  browser,
  screen,
}) => {
  await app.open('/demo');

  // Verify route-aware header never renders "Open Workbench" on /demo
  await expect(screen.getByTestId('site-header')).not.toContainText('Open Workbench');
  await expect(screen.getByTestId('header-overview-link')).toBeVisible();
  await expect(screen.getByTestId('nav-workbench')).toBeVisible();

  // 1. Trigger a durable bug-fix droid_run workflow
  await screen.getByTestId('launch-bug-fix-btn').tap();

  // Verify calm stage: paused badge, Streamdown markdown analysis, tool steps, and inline approval card
  await expect(screen.getByTestId('run-status-badge')).toContainText('Paused · turn.paused');
  await expect(screen.getByTestId('streamdown-feed')).toContainText('store.takeAtomic(state)');
  await expect(screen.getByTestId('tool-steps-feed')).toContainText(
    'Apply minimal root-cause code patch',
  );
  await expect(screen.getByTestId('approval-card')).toBeVisible();
  await expect(screen.getByTestId('persisted-indicator')).toContainText(
    'Persisted across restarts',
  );
  await expect(screen.getByTestId('approval-command')).toContainText(
    'git push origin fix/pkce-race',
  );

  // 2. Open the Agent Runs Trace inspector drawer and verify OTel spans + inline span attributes
  await screen.getByTestId('toggle-inspector-btn').tap();
  await expect(screen.getByTestId('inspector-drawer')).toBeVisible();
  await expect(screen.getByTestId('otel-waterfall')).toContainText('vesper.droid.turn');
  await expect(screen.getByTestId('otel-waterfall')).toContainText('vesper.droid.tool.Edit');

  await screen.getByTestId('otel-span-row').first().tap();
  await expect(screen.getByTestId('span-drawer')).toContainText('droid.session_id');
  await screen.getByTestId('otel-span-row').first().tap();

  // Verify zero horizontal overflow and zero UI overlap (including inside the 420px inspector)
  const demoLayoutAudit = await browser.evaluate<{
    noPageOverflow: boolean;
    headerOverlap: boolean;
    waterfallOverlaps: string[];
  }>(`() => {
    const noPageOverflow = document.documentElement.scrollWidth <= window.innerWidth;
    const titleRect = document.querySelector('.wb-run-title')?.getBoundingClientRect();
    const badgeRect = document.querySelector('[data-testid="run-status-badge"]')?.getBoundingClientRect();
    const headerOverlap = Boolean(
      titleRect &&
        badgeRect &&
        titleRect.right > badgeRect.left + 1 &&
        titleRect.bottom > badgeRect.top + 1 &&
        titleRect.top < badgeRect.bottom - 1,
    );
    const waterfallOverlaps = [];
    for (const row of document.querySelectorAll('[data-testid="otel-span-row"]')) {
      const name = row.querySelector('.wb-wf-name')?.getBoundingClientRect();
      const track = row.querySelector('.wb-wf-track')?.getBoundingClientRect();
      const ms = row.querySelector('.wb-wf-ms')?.getBoundingClientRect();
      if (name && track && ms) {
        if (name.right > track.left + 1) {
          waterfallOverlaps.push('name-track:' + (row.textContent || '').trim());
        }
        if (track.right > ms.left + 1) {
          waterfallOverlaps.push('track-ms:' + (row.textContent || '').trim());
        }
      }
    }
    return { noPageOverflow, headerOverlap, waterfallOverlaps };
  }`);

  expect(demoLayoutAudit.noPageOverflow).toBe(true);
  expect(demoLayoutAudit.headerOverlap).toBe(false);
  expect(demoLayoutAudit.waterfallOverlaps).toEqual([]);

  // 3. Switch steering channel via the custom monochrome Channel Popover Menu and append a steering instruction
  await screen.getByTestId('channel-menu-trigger').tap();
  await expect(screen.getByTestId('channel-menu-popover')).toBeVisible();
  await expect(screen.getByTestId('channel-option-linear')).toContainText('@chat-adapter/linear');
  await screen.getByTestId('channel-option-linear').tap();
  await expect(screen.getByTestId('channel-menu-trigger')).toContainText('Linear');

  await screen.getByTestId('steer-input').fill('Verify concurrent callback unit test passes');
  await screen.getByTestId('steer-submit-btn').tap();
  await expect(screen.getByTestId('steering-panel')).toContainText(
    'Verify concurrent callback unit test passes',
  );
  await expect(screen.getByTestId('steering-panel')).toContainText(/linear/i);

  // 4. Reload the page to prove disk checkpoint durability across reload
  await browser.reload();
  await expect(screen.getByTestId('run-status-badge')).toContainText('Paused · turn.paused');
  await expect(screen.getByTestId('approval-card')).toBeVisible();
  await expect(screen.getByTestId('steering-panel')).toContainText(
    'Verify concurrent callback unit test passes',
  );

  // 5. Approve the sensitive action and verify resumed completion + Diff & Bridge inspector
  await screen.getByTestId('approve-run-btn').tap();

  await expect(screen.getByTestId('run-status-badge')).toContainText('Completed · turn.completed');
  await expect(screen.getByTestId('resumed-badge')).toContainText('resumed via resumeSession()');
  await expect(screen.getByTestId('approval-outcome')).toContainText('proceed_once');

  await screen.getByTestId('open-diff-bridge-btn').tap();
  await expect(screen.getByTestId('diff-panel')).toContainText('takeAtomic');
  await expect(screen.getByTestId('envelope-output')).toContainText('[external=eve runId=');
  await expect(screen.getByTestId('envelope-output')).toContainText('status=completed]');
  await expect(screen.getByTestId('checkpoint-json')).toContainText('"status": "completed"');

  // Switch back to Trace tab to confirm traceId is rendered
  await screen.getByTestId('tab-trace').tap();
  await expect(screen.getByTestId('run-trace-id')).toContainText('traceId:');

  // 6. Launch the Preview-Deployment self-healing scenario via the cmdk Command Palette
  await screen.getByTestId('new-run-btn').tap();
  await expect(screen.getByTestId('cmdk-launch-preview-heal')).toBeVisible();
  await screen.getByTestId('cmdk-launch-preview-heal').tap();

  await expect(screen.getByTestId('run-status-badge')).toContainText('Paused · turn.paused');
  await expect(screen.getByTestId('run-meta-strip')).toContainText('preview-self-heal');
  await expect(screen.getByTestId('approval-command')).toContainText('apply_migration');
  await expect(screen.getByTestId('streamdown-feed')).toContainText('idx_agent_runs_trace_id');
  await expect(screen.getByTestId('otel-waterfall')).toContainText(
    'vesper.droid.tool.FetchVercelLogs',
  );
});
