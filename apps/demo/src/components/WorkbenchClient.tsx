'use client';

import { Command } from 'cmdk';
import type { EveMessage, EveToolPart } from 'eve/react';
import {
  Activity,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  GitBranch,
  GitPullRequest,
  Globe,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Streamdown } from 'streamdown';
import {
  approveSimulatedRun,
  createSeededSimulatorRuns,
  createSimulatedRun,
  steerSimulatedRun,
} from '@/lib/simulator-engine';
import type {
  RecordedOtelSpan,
  VesperRunRecord,
  VesperRunStatus,
  VesperScenarioId,
} from '@/lib/vesper-demo-engine';

const SIMULATOR_STORAGE_KEY = 'vesper.simulator.runs.v1';
const SIMULATOR_SELECTED_KEY = 'vesper.simulator.selected.v1';

type InspectorTab = 'trace' | 'diff-bridge';
type SteerChannelId = 'slack' | 'github' | 'linear' | 'web';

interface ChannelOptionMeta {
  readonly id: SteerChannelId;
  readonly label: string;
  readonly adapter: string;
}

const CHANNEL_OPTIONS: ReadonlyArray<ChannelOptionMeta> = [
  { id: 'slack', label: 'Slack', adapter: '@chat-adapter/slack' },
  { id: 'github', label: 'GitHub', adapter: '@chat-adapter/github' },
  { id: 'linear', label: 'Linear', adapter: '@chat-adapter/linear' },
  { id: 'web', label: 'Web', adapter: 'eve/react' },
];

function ChannelIcon({ channel, size = 13 }: { readonly channel: SteerChannelId; readonly size?: number }) {
  if (channel === 'slack') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M27.2 80c0 7.3-5.9 13.2-13.2 13.2C6.7 93.2.8 87.3.8 80c0-7.3 5.9-13.2 13.2-13.2h13.2V80zm6.6 0c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2v33c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V80z"
          fill="#E01E5A"
        />
        <path
          d="M47 27c-7.3 0-13.2-5.9-13.2-13.2C33.8 6.5 39.7.6 47 .6c7.3 0 13.2 5.9 13.2 13.2V27H47zm0 6.7c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H13.9C6.6 60.1.7 54.2.7 46.9c0-7.3 5.9-13.2 13.2-13.2H47z"
          fill="#36C5F0"
        />
        <path
          d="M99.9 46.9c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H99.9V46.9zm-6.6 0c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V13.8C66.9 6.5 72.8.6 80.1.6c7.3 0 13.2 5.9 13.2 13.2v33.1z"
          fill="#2EB67D"
        />
        <path
          d="M80.1 99.8c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V99.8h13.2zm0-6.6c-7.3 0-13.2-5.9-13.2-13.2 0-7.3 5.9-13.2 13.2-13.2h33.1c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H80.1z"
          fill="#ECB22E"
        />
      </svg>
    );
  }
  if (channel === 'github') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="#FFFFFF"
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
        />
      </svg>
    );
  }
  if (channel === 'linear') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="#5E6AD2"
        aria-hidden="true"
      >
        <path d="M1.22541 61.5228c-.2225-.9485.90748-1.5459 1.59638-.857L39.3342 97.1782c.6889.6889.0915 1.8189-.857 1.5964C20.0515 94.4522 5.54779 79.9485 1.22541 61.5228ZM.00189135 46.8891c-.01764375.2833.08887215.5599.28957165.7606L52.3503 99.7085c.2007.2007.4773.3075.7606.2896 2.3692-.1476 4.6938-.46 6.9624-.9259.7645-.157 1.0301-1.0963.4782-1.6481L2.57595 39.4485c-.55186-.5519-1.49117-.2863-1.648174.4782-.465915 2.2686-.77832 4.5932-.92588465 6.9624ZM4.21093 29.7054c-.16649.3738-.08169.8106.20765 1.1l64.77602 64.776c.2894.2894.7262.3742 1.1.2077 1.7861-.7956 3.5171-1.6927 5.1855-2.684.5521-.328.6373-1.0867.1832-1.5407L8.43566 24.3367c-.45409-.4541-1.21271-.3689-1.54074.1832-.99132 1.6684-1.88843 3.3994-2.68399 5.1855ZM12.6587 18.074c-.3701-.3701-.393-.9637-.0443-1.3541C21.7795 6.45931 35.1114 0 49.9519 0 77.5927 0 100 22.4073 100 50.0481c0 14.8405-6.4593 28.1724-16.7199 37.3375-.3903.3487-.984.3258-1.3542-.0443L12.6587 18.074Z" />
      </svg>
    );
  }
  return <Globe size={size} color="#38BDF8" aria-hidden="true" />;
}

const VISIBLE_RUN_LIMIT = 6;

interface ToolStepMeta {
  readonly label: string;
  readonly toolName: string;
  readonly detail: string;
  readonly icon: 'code' | 'terminal' | 'pr' | 'shield';
}

const STEP_META: Record<string, ToolStepMeta> = {
  read_source: {
    label: 'Read source files & reproduce issue',
    toolName: 'Read',
    detail: 'src/auth/pkce.ts (118 lines) · reproduced concurrent state mismatch',
    icon: 'code',
  },
  fetch_vercel_logs: {
    label: 'Fetch Vercel deployment error logs',
    toolName: 'FetchVercelLogs',
    detail: 'Queried Vercel Runtime & Build logs for deployment error stack trace',
    icon: 'terminal',
  },
  apply_code_patch: {
    label: 'Apply minimal root-cause code patch',
    toolName: 'Edit',
    detail: 'Patched root cause in isolated Vercel Sandbox workspace',
    icon: 'code',
  },
  verify_local_checks: {
    label: 'Verify local tests & build pass',
    toolName: 'Execute',
    detail: 'Local unit tests and production build exited 0',
    icon: 'terminal',
  },
  push_verified_branch: {
    label: 'Push verified branch & open PR',
    toolName: 'Execute',
    detail: 'Resumed via resumeSession() and pushed verified branch',
    icon: 'pr',
  },
  apply_preview_migration: {
    label: 'Apply preview database migration',
    toolName: 'apply_migration',
    detail: 'Applied preview migration 20261226_add_run_trace_idx.sql',
    icon: 'pr',
  },
};

function formatStatusLabel(status: VesperRunStatus): string {
  if (status === 'completed') return 'Completed';
  if (status === 'denied') return 'Denied';
  if (status === 'hibernated') return 'Hibernated';
  return 'Paused';
}

function getStatusDotClass(
  status: VesperRunStatus | 'ok' | 'error' | 'approved' | 'pending',
): string {
  if (status === 'completed' || status === 'ok' || status === 'approved') {
    return 'green';
  }
  if (status === 'denied' || status === 'error') {
    return 'red';
  }
  return 'amber';
}

function RunStatusIcon({
  status,
  size = 14,
}: {
  readonly status: VesperRunStatus;
  readonly size?: number;
}) {
  if (status === 'completed') {
    return <CheckCircle2 size={size} className="wb-ico-green" aria-hidden="true" />;
  }
  if (status === 'denied') {
    return <XCircle size={size} className="wb-ico-red" aria-hidden="true" />;
  }
  return <Clock size={size} className="wb-ico-amber" aria-hidden="true" />;
}

function StepIcon({ kind }: { readonly kind: ToolStepMeta['icon'] }) {
  if (kind === 'code') return <FileCode2 size={14} className="wb-step-ico" aria-hidden="true" />;
  if (kind === 'terminal') return <Terminal size={14} className="wb-step-ico" aria-hidden="true" />;
  if (kind === 'pr') return <GitPullRequest size={14} className="wb-step-ico" aria-hidden="true" />;
  return <ShieldAlert size={14} className="wb-ico-amber" aria-hidden="true" />;
}

function buildAgentMarkdown(run: VesperRunRecord): string {
  if (run.scenario === 'preview-self-heal') {
    const baseAnalysis = [
      '### Deployment Error Analysis',
      `Inspected Vercel preview deployment \`${run.deploymentId ?? 'dpl_9x81a2'}\` and isolated two root causes:`,
      '- `src/app/api/runs/route.ts` ordered `agentRuns` by `traceId` instead of `createdAt`, causing non-deterministic pagination.',
      '- Missing index on `agent_runs (trace_id)` triggered a preview query timeout under load.',
      '',
      '```sql',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_runs_trace_id',
      '  ON agent_runs (trace_id);',
      '```',
      '',
      'Verified `next build` exits cleanly inside the Vercel Sandbox snapshot.',
    ].join('\n');

    if (run.status === 'completed') {
      return `${baseAnalysis}\n\n### Resumed & Verified\n${run.summary} Branch \`${run.branch}\` (\`${run.commitSha?.slice(0, 7) ?? 'c42d901'}\`) is green.`;
    }
    if (run.status === 'denied') {
      return `${baseAnalysis}\n\n### Approval Denied\n${run.summary}`;
    }
    return `${baseAnalysis}\n\n### Awaiting Approval\nPaused at \`${run.pendingApproval?.actionCommand ?? 'apply_migration'}\` because database mutations exceed the \`${run.maxAutonomyCeiling}\` autonomy ceiling.`;
  }

  const baseAnalysis = [
    '### Root-Cause Findings',
    'Reproduced the OAuth PKCE callback race in `src/auth/pkce.ts`. Concurrent redirects both called `store.get(state)` before `store.delete(state)` completed, allowing duplicate verifier consumption.',
    '',
    '```ts',
    'const entry = await store.takeAtomic(state);',
    'if (!entry) {',
    '  throw new PkceReplayError(`Missing or already consumed PKCE state: ${state}`);',
    '}',
    'if (entry.expiresAt <= Date.now()) {',
    '  throw new PkceExpiredError(`Expired PKCE state: ${state}`);',
    '}',
    '```',
    '',
    '- Replaced non-atomic `get` + `delete` with `store.takeAtomic(state)` and expiry validation.',
    '- Verified **14/14** auth unit tests pass locally in the Vercel Sandbox.',
  ].join('\n');

  if (run.status === 'completed') {
    return `${baseAnalysis}\n\n### Resumed & Completed (Simulated)\n${run.summary} Simulated PR: \`${run.prUrl?.replace(/^https?:\/\//, '') ?? 'github.com/acme/auth-service/pull/418'}\` from \`${run.branch}\`.`;
  }
  if (run.status === 'denied') {
    return `${baseAnalysis}\n\n### Approval Denied\n${run.summary}`;
  }
  return `${baseAnalysis}\n\n### Awaiting Approval\nCheckpointed session \`${run.sessionId}\` to \`FileDroidCheckpointStore\` before running \`${run.pendingApproval?.actionCommand ?? 'git push origin fix/pkce-race'}\`.`;
}

/**
 * Projects a persisted Vesper durable run into typed `eve/react` `EveMessage`
 * entries so the workbench feed shares the same part model (`text` + `tool`)
 * as live `useEveAgent()` sessions.
 */
function projectRunToEveMessages(run: VesperRunRecord): ReadonlyArray<EveMessage> {
  const toolParts: EveToolPart[] = run.executedSteps.map((step, index) => {
    const meta = STEP_META[step];
    return {
      type: 'tool',
      callId: `${run.runId}_${step}`,
      stepIndex: index,
      kind: 'tool',
      name: step,
      label: meta?.label ?? step,
      state: 'completed',
      output: meta?.detail ?? 'Completed cleanly',
    };
  });

  if (run.status === 'paused' && run.pendingApproval) {
    toolParts.push({
      type: 'tool',
      callId: run.pendingApproval.toolCallId,
      stepIndex: toolParts.length,
      kind: 'tool',
      name: run.pendingApproval.toolName,
      label: `Pending approval: ${run.pendingApproval.actionCommand}`,
      state: 'approval',
      input: { command: run.pendingApproval.actionCommand },
    });
  }

  const messages: EveMessage[] = [
    {
      id: `${run.runId}:user`,
      role: 'user',
      metadata: { status: 'complete', turnId: run.runId },
      parts: [{ type: 'text', text: run.prompt, state: 'done' }],
    },
    {
      id: `${run.runId}:assistant`,
      role: 'assistant',
      metadata: {
        status: run.status === 'completed' ? 'complete' : 'streaming',
        turnId: run.runId,
      },
      parts: [
        ...toolParts,
        {
          type: 'text',
          text: buildAgentMarkdown(run),
          state: 'done',
        },
      ],
    },
  ];

  for (const note of run.steeringMessages) {
    messages.push({
      id: note.id,
      role: 'user',
      metadata: {
        status: 'complete',
        turnId: run.runId,
        turnMetadata: { channel: note.channel, author: note.author },
      },
      parts: [{ type: 'text', text: note.message, state: 'done' }],
    });
  }

  return messages;
}

function findSpanDurationForStep(
  spans: ReadonlyArray<RecordedOtelSpan>,
  stepName: string,
): number | null {
  const toolMatch: Record<string, string> = {
    read_source: 'vesper.droid.tool.Read',
    fetch_vercel_logs: 'vesper.droid.tool.FetchVercelLogs',
    apply_code_patch: 'vesper.droid.tool.Edit',
    verify_local_checks: 'vesper.droid.tool.Execute',
    push_verified_branch: 'vesper.droid.tool.Execute',
    apply_preview_migration: 'vesper.droid.tool.apply_migration',
  };
  const target = toolMatch[stepName];
  if (!target) return null;
  const matched = spans.find((s) => s.name === target);
  return matched ? matched.durationMs : null;
}

export function WorkbenchClient({
  initialRuns,
}: {
  readonly initialRuns?: ReadonlyArray<VesperRunRecord>;
} = {}) {
  const seededRuns = useMemo(
    () => (initialRuns && initialRuns.length > 0 ? initialRuns : createSeededSimulatorRuns()),
    [initialRuns],
  );

  const [runs, setRuns] = useState<ReadonlyArray<VesperRunRecord>>(seededRuns);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    seededRuns[0]?.runId ?? null,
  );
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [showAllRuns, setShowAllRuns] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [paletteSearch, setPaletteSearch] = useState<string>('');
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('trace');
  const [expandedSpanId, setExpandedSpanId] = useState<string | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [autonomy, setAutonomy] = useState<'low' | 'medium'>('low');
  const [steerChannel, setSteerChannel] = useState<SteerChannelId>('slack');
  const [channelMenuOpen, setChannelMenuOpen] = useState<boolean>(false);
  const channelMenuRef = useRef<HTMLDivElement | null>(null);
  const [steerMessage, setSteerMessage] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const selectedRun = runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null;

  const visibleRuns = useMemo(
    () => (showAllRuns ? runs : runs.slice(0, VISIBLE_RUN_LIMIT)),
    [runs, showAllRuns],
  );

  const eveMessages = useMemo(
    () => (selectedRun ? projectRunToEveMessages(selectedRun) : []),
    [selectedRun],
  );

  // Hydrate browser-only simulator state from localStorage (zero network / API usage).
  useEffect(() => {
    try {
      const storedRaw = window.localStorage.getItem(SIMULATOR_STORAGE_KEY);
      if (storedRaw) {
        const parsed = JSON.parse(storedRaw) as ReadonlyArray<VesperRunRecord>;
        if (Array.isArray(parsed) && parsed.length > 0) {
          setRuns(parsed);
          const storedSelected = window.localStorage.getItem(SIMULATOR_SELECTED_KEY);
          if (storedSelected && parsed.some((r) => r.runId === storedSelected)) {
            setSelectedRunId(storedSelected);
          } else {
            setSelectedRunId(parsed[0]!.runId);
          }
        }
      }
    } catch {
      // Ignore storage read errors in private browsing modes.
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(SIMULATOR_STORAGE_KEY, JSON.stringify(runs));
      if (selectedRunId) {
        window.localStorage.setItem(SIMULATOR_SELECTED_KEY, selectedRunId);
      }
    } catch {
      // Ignore storage quota errors.
    }
  }, [hydrated, runs, selectedRunId]);

  const resetSimulator = useCallback(() => {
    setRefreshing(true);
    const fresh = createSeededSimulatorRuns();
    setRuns(fresh);
    setSelectedRunId(fresh[0]?.runId ?? null);
    setExpandedSpanId(null);
    setExpandedSteps({});
    setErrorMessage(null);
    try {
      window.localStorage.setItem(SIMULATOR_STORAGE_KEY, JSON.stringify(fresh));
      if (fresh[0]) {
        window.localStorage.setItem(SIMULATOR_SELECTED_KEY, fresh[0].runId);
      }
    } catch {
      // Ignore storage errors.
    }
    toast('Simulator reset to seeded example repositories');
    setTimeout(() => setRefreshing(false), 180);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setChannelMenuOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!channelMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (channelMenuRef.current && !channelMenuRef.current.contains(e.target as Node)) {
        setChannelMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [channelMenuOpen]);

  function launchScenario(scenario: VesperScenarioId, customPrompt?: string) {
    setBusyAction(`launch:${scenario}`);
    setErrorMessage(null);
    setPaletteOpen(false);
    try {
      const nextRun = createSimulatedRun({
        scenario,
        autonomy,
        prompt: customPrompt,
      });
      setRuns((prev) => [nextRun, ...prev]);
      setSelectedRunId(nextRun.runId);
      setPaletteSearch('');
      setExpandedSpanId(null);
      setExpandedSteps({});
      toast.success(
        scenario === 'preview-self-heal'
          ? 'Simulated Preview Self-Heal run paused at approval gate'
          : 'Simulated Bug-Fix run paused at approval gate',
      );
    } finally {
      setBusyAction(null);
    }
  }

  function submitApproval(decision: 'allow' | 'deny') {
    if (!selectedRun) return;
    setBusyAction(`approve:${decision}`);
    setErrorMessage(null);
    try {
      const updated = approveSimulatedRun(selectedRun, {
        decision,
        actor: 'staff-engineer@company.com',
      });
      setRuns((prev) => prev.map((r) => (r.runId === updated.runId ? updated : r)));
      if (decision === 'allow') {
        toast.success('Simulated approval — resumed via resumeSession()');
      } else {
        toast('Simulated denial — mapped to ToolConfirmationOutcome.Cancel');
      }
    } finally {
      setBusyAction(null);
    }
  }

  function submitSteering(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRun || !steerMessage.trim()) return;
    setBusyAction('steer');
    setErrorMessage(null);
    try {
      const updated = steerSimulatedRun(selectedRun, {
        message: steerMessage.trim(),
        channel: steerChannel,
        author: 'reviewer@company.com',
      });
      setRuns((prev) => prev.map((r) => (r.runId === updated.runId ? updated : r)));
      setSteerMessage('');
      toast.success('Simulated steering message added to thread');
    } finally {
      setBusyAction(null);
    }
  }

  function openInspector(tab: InspectorTab) {
    if (inspectorOpen && inspectorTab === tab) {
      setInspectorOpen(false);
    } else {
      setInspectorTab(tab);
      setInspectorOpen(true);
    }
  }

  const maxSpanEnd = selectedRun
    ? Math.max(
        1,
        ...selectedRun.spans.map((s) => s.startOffsetMs + Math.max(1, s.durationMs)),
      )
    : 1;

  const checkpointSnapshot = selectedRun
    ? {
        mode: 'client-side-simulator',
        store: 'BrowserSimulatorStore (localStorage)',
        note: 'Client-side simulation only — zero backend, LLM, or sandbox usage.',
        runId: selectedRun.runId,
        stepKey: selectedRun.stepKey,
        sessionId: selectedRun.sessionId,
        sandboxId: selectedRun.sandboxId,
        status: selectedRun.status,
        eveEvent: selectedRun.eveEvent,
        traceId: selectedRun.traceId,
        branch: selectedRun.branch,
        commitSha: selectedRun.commitSha,
        prUrl: selectedRun.prUrl,
        autonomy: selectedRun.autonomy,
        maxAutonomyCeiling: selectedRun.maxAutonomyCeiling,
        resumeCount: selectedRun.resumeCount,
        executedSteps: selectedRun.executedSteps,
        usage: selectedRun.usage,
        pendingApproval: selectedRun.pendingApproval,
        updatedAt: selectedRun.updatedAt,
      }
    : null;

  return (
    <div
      className="workbench-app"
      data-testid="workbench-shell"
      data-simulator-mode="client-local"
    >
      {/* Slim Left Rail */}
      <aside className="wb-sidebar" aria-label="Agent sessions">
        <div className="wb-sidebar-top" data-testid="scenario-launcher">
          <div
            className="wb-sim-banner mono"
            data-testid="simulator-badge"
            title="100% client-side interactive simulator with pre-determined outputs and zero API or sandbox usage."
          >
            <span className="status-dot amber" aria-hidden="true" />
            <span>Interactive Simulator · Local</span>
          </div>

          <button
            type="button"
            className="wb-new-run-btn"
            data-testid="new-run-btn"
            disabled={busyAction !== null}
            onClick={() => setPaletteOpen(true)}
          >
            <span className="wb-new-run-left">
              <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>New Run</span>
            </span>
            <kbd className="wb-kbd-light mono">⌘K</kbd>
          </button>

          <div className="wb-quick-pair">
            <button
              type="button"
              className="wb-quick-btn"
              data-testid="launch-bug-fix-btn"
              disabled={busyAction !== null}
              onClick={() => launchScenario('bug-fix')}
            >
              <Wrench size={12} aria-hidden="true" />
              <span>{busyAction === 'launch:bug-fix' ? 'Starting...' : 'Bug-Fix'}</span>
            </button>
            <button
              type="button"
              className="wb-quick-btn"
              data-testid="launch-preview-heal-btn"
              disabled={busyAction !== null}
              onClick={() => launchScenario('preview-self-heal')}
            >
              <Sparkles size={12} aria-hidden="true" />
              <span>
                {busyAction === 'launch:preview-self-heal' ? 'Starting...' : 'Preview Heal'}
              </span>
            </button>
          </div>
        </div>

        <div className="wb-rail-section-head">
          <span className="wb-rail-label">Example Runs</span>
          <div className="wb-rail-head-actions">
            <span className="wb-sidebar-count mono">{runs.length}</span>
            <button
              type="button"
              className="wb-icon-btn"
              aria-label="Reset simulator examples"
              title="Reset simulator examples"
              data-testid="reset-simulator-btn"
              onClick={resetSimulator}
              disabled={busyAction !== null}
            >
              <RefreshCw
                size={12}
                className={refreshing ? 'wb-spin' : undefined}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <div className="wb-sessions-list" data-testid="runs-list">
          {runs.length === 0 ? (
            <div className="wb-sessions-empty">
              No runs yet. Press <span className="mono">⌘K</span> or start a Bug-Fix run above.
            </div>
          ) : (
            <>
              {visibleRuns.map((run) => {
                const isSelected = selectedRun?.runId === run.runId;
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => {
                      setSelectedRunId(run.runId);
                      setExpandedSpanId(null);
                      setExpandedSteps({});
                    }}
                    className={`wb-session-row${isSelected ? ' active' : ''}`}
                    data-testid={`run-item-${run.runId}`}
                  >
                    <RunStatusIcon status={run.status} size={13} />
                    <span className="wb-session-copy">
                      <span className="wb-session-title">{run.title}</span>
                      <span className="wb-session-id mono">{run.runId}</span>
                    </span>
                  </button>
                );
              })}

              {runs.length > VISIBLE_RUN_LIMIT ? (
                <button
                  type="button"
                  className="wb-show-all-btn"
                  data-testid="toggle-all-runs-btn"
                  onClick={() => setShowAllRuns((prev) => !prev)}
                >
                  {showAllRuns ? 'Show recent (6)' : `Show all (${runs.length})`}
                </button>
              ) : null}
            </>
          )}
        </div>
      </aside>

      {/* Calm, Focused Center Stage */}
      <section className="wb-main" aria-label="Session workspace">
        {selectedRun ? (
          <header className="wb-topbar" data-testid="run-header">
            <div className="wb-topbar-inner">
              <div className="wb-topbar-row">
                <div className="wb-topbar-title-group">
                  <h1 className="wb-run-title">{selectedRun.title}</h1>
                  <span
                    className="wb-status-pill wb-sim-pill mono"
                    data-testid="run-simulator-badge"
                    title="Simulated Droid scenario backed by real @vesper/* checkpoint, approval, and OTel primitives."
                  >
                    Interactive Simulator
                  </span>
                  <span className="wb-status-pill" data-testid="run-status-badge">
                    <span
                      className={`status-dot ${getStatusDotClass(selectedRun.status)}`}
                      aria-hidden="true"
                    />
                    <span>
                      {formatStatusLabel(selectedRun.status)} · {selectedRun.eveEvent}
                    </span>
                  </span>
                </div>

                <div className="wb-topbar-actions">
                  <button
                    type="button"
                    className="wb-toolbar-btn wb-kbd-btn mono"
                    data-testid="cmdk-trigger-btn"
                    title="Open command palette (⌘K)"
                    onClick={() => setPaletteOpen(true)}
                  >
                    ⌘K
                  </button>

                  <button
                    type="button"
                    className={`wb-toolbar-btn${
                      inspectorOpen && inspectorTab === 'trace' ? ' active' : ''
                    }`}
                    data-testid="toggle-inspector-btn"
                    aria-expanded={inspectorOpen && inspectorTab === 'trace'}
                    onClick={() => openInspector('trace')}
                  >
                    <Activity size={13} aria-hidden="true" />
                    <span>Inspect Trace</span>
                    <span className="wb-pill-count mono">{selectedRun.spans.length} spans</span>
                  </button>

                  <button
                    type="button"
                    className={`wb-toolbar-btn${
                      inspectorOpen && inspectorTab === 'diff-bridge' ? ' active' : ''
                    }`}
                    data-testid="open-diff-bridge-btn"
                    aria-expanded={inspectorOpen && inspectorTab === 'diff-bridge'}
                    onClick={() => openInspector('diff-bridge')}
                  >
                    <GitBranch size={13} aria-hidden="true" />
                    <span>Diff &amp; Bridge</span>
                  </button>
                </div>
              </div>

              <div className="wb-meta-strip" data-testid="run-meta-strip">
                <span className="wb-meta-chip strong">{selectedRun.runId}</span>
                <span className="wb-meta-sep" aria-hidden="true">
                  ·
                </span>
                <span className="wb-meta-chip">{selectedRun.scenario}</span>
                <span className="wb-meta-sep" aria-hidden="true">
                  ·
                </span>
                <span className="wb-meta-chip">
                  {selectedRun.usage.totalTokens.toLocaleString()} tok
                </span>
                <span className="wb-meta-sep" aria-hidden="true">
                  ·
                </span>
                <span className="wb-meta-chip">ceiling: {selectedRun.maxAutonomyCeiling}</span>
                {selectedRun.resumedFromCheckpoint ? (
                  <>
                    <span className="wb-meta-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="wb-meta-chip strong" data-testid="resumed-badge">
                      <span className="status-dot green" aria-hidden="true" />
                      resumed via resumeSession()
                    </span>
                  </>
                ) : null}
                {selectedRun.pendingApproval?.outcome ? (
                  <>
                    <span className="wb-meta-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="wb-meta-chip" data-testid="approval-outcome">
                      outcome: {selectedRun.pendingApproval.outcome}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </header>
        ) : null}

        <div className="wb-main-scroll">
          <div className="wb-stage-inner">
            {errorMessage ? (
              <div role="alert" className="wb-error-banner">
                <span className="status-dot red" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            ) : null}

            {!selectedRun ? (
              <div className="wb-empty" data-testid="empty-workbench">
                <span className="wb-empty-eyebrow mono">
                  Vesper · Interactive Simulator Workbench
                </span>
                <h1 className="wb-empty-title">Explore a simulated Factory Droid workflow</h1>
                <p className="wb-empty-desc">
                  Press <span className="mono">⌘K</span> or launch a canned Bug-Fix or Preview
                  Self-Heal scenario to exercise real <span className="mono">@vesper/*</span>{' '}
                  human-in-the-loop checkpoints, approval gates, and Agent Runs OpenTelemetry
                  traces.
                </p>
                <div className="wb-empty-actions">
                  <button
                    type="button"
                    className="wb-btn wb-btn-primary wb-btn-inline"
                    disabled={busyAction !== null}
                    onClick={() => void launchScenario('bug-fix')}
                  >
                    Start Bug-Fix Run
                  </button>
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-inline"
                    disabled={busyAction !== null}
                    onClick={() => setPaletteOpen(true)}
                  >
                    Open Command Palette (⌘K)
                  </button>
                </div>
              </div>
            ) : (
              <div className="wb-feed" data-testid="session-feed">
                {eveMessages.map((message) => {
                  if (message.role === 'user') {
                    const textPart = message.parts.find((p) => p.type === 'text');
                    const text = textPart && textPart.type === 'text' ? textPart.text : '';
                    const channel = message.metadata?.turnMetadata?.channel;
                    const isSteering = typeof channel === 'string';

                    if (isSteering) {
                      return null;
                    }

                    return (
                      <div key={message.id} className="wb-user-msg">
                        <span className="wb-msg-role mono">Prompt</span>
                        <p className="wb-user-msg-text">{text}</p>
                      </div>
                    );
                  }

                  const toolParts = message.parts.filter(
                    (part): part is EveToolPart => part.type === 'tool',
                  );
                  const textParts = message.parts.filter((part) => part.type === 'text');

                  return (
                    <div key={message.id} className="wb-assistant-turn">
                      {toolParts.length > 0 ? (
                        <div className="wb-steps-list" data-testid="tool-steps-feed">
                          {toolParts.map((tool) => {
                            const meta = STEP_META[tool.name];
                            const isPending = tool.state === 'approval';
                            const isExpanded = Boolean(expandedSteps[tool.callId]);
                            const durationMs = findSpanDurationForStep(
                              selectedRun.spans,
                              tool.name,
                            );

                            return (
                              <div key={tool.callId} className="wb-tool-row-wrap">
                                <button
                                  type="button"
                                  className="wb-tool-row"
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    setExpandedSteps((prev) => ({
                                      ...prev,
                                      [tool.callId]: !prev[tool.callId],
                                    }))
                                  }
                                >
                                  <span className="wb-tool-row-left">
                                    {isExpanded ? (
                                      <ChevronDown
                                        size={12}
                                        className="wb-chevron"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <ChevronRight
                                        size={12}
                                        className="wb-chevron"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <StepIcon kind={isPending ? 'shield' : (meta?.icon ?? 'terminal')} />
                                    <span className="wb-tool-label">{tool.label}</span>
                                  </span>

                                  <span className="wb-tool-row-right mono">
                                    {durationMs !== null ? <span>{durationMs}ms</span> : null}
                                    <span
                                      className={`status-dot ${isPending ? 'amber' : 'green'}`}
                                      aria-hidden="true"
                                    />
                                  </span>
                                </button>

                                {isExpanded ? (
                                  <div className="wb-tool-detail mono">
                                    <span>tool: {meta?.toolName ?? tool.name}</span>
                                    <span>
                                      {typeof tool.output === 'string'
                                        ? tool.output
                                        : selectedRun.pendingApproval?.reason ??
                                          'Awaiting explicit operator confirmation.'}
                                    </span>
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : null}

                      {textParts.map((part, idx) =>
                        part.type === 'text' ? (
                          <div
                            key={`${message.id}:md:${idx}`}
                            className="wb-streamdown"
                            data-testid="streamdown-feed"
                          >
                            <Streamdown
                              mode="static"
                              controls={{ code: true, table: false, mermaid: false }}
                            >
                              {part.text}
                            </Streamdown>
                          </div>
                        ) : null,
                      )}
                    </div>
                  );
                })}

                {/* Thread steering notes */}
                {selectedRun.steeringMessages.length > 0 ? (
                  <div className="wb-steering-thread" data-testid="steering-panel">
                    {selectedRun.steeringMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className="wb-steer-card"
                        data-testid="steering-message-item"
                      >
                        <div className="wb-steer-card-head mono">
                          <span className="wb-steer-tag">{msg.channel}</span>
                          <span className="wb-steer-author">{msg.author}</span>
                        </div>
                        <p className="wb-steer-card-body">{msg.message}</p>
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* Focused Inline Human-in-the-Loop Approval Card */}
                {selectedRun.status === 'paused' && selectedRun.pendingApproval ? (
                  <div className="wb-approval-card" data-testid="approval-card">
                    <div className="wb-approval-top">
                      <span className="wb-approval-title">
                        <ShieldAlert size={15} className="wb-ico-amber" aria-hidden="true" />
                        <span>Approval Required</span>
                      </span>
                      <span
                        className="wb-approval-persisted mono"
                        data-testid="persisted-indicator"
                      >
                        Persisted across restarts
                      </span>
                    </div>

                    <div className="wb-approval-command" data-testid="approval-command">
                      <span className="wb-approval-prompt">$</span>
                      <span>{selectedRun.pendingApproval.actionCommand}</span>
                    </div>

                    <p className="wb-approval-reason">{selectedRun.pendingApproval.reason}</p>

                    <div className="wb-approval-footer">
                      <div className="wb-approval-meta mono">
                        <span>tool: {selectedRun.pendingApproval.toolName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedRun.pendingApproval.correlationId.slice(0, 18)}</span>
                      </div>

                      <div className="wb-approval-actions">
                        <button
                          type="button"
                          className="wb-btn wb-btn-secondary wb-btn-inline"
                          data-testid="deny-run-btn"
                          disabled={busyAction !== null}
                          onClick={() => void submitApproval('deny')}
                        >
                          {busyAction === 'approve:deny' ? 'Denying...' : 'Deny'}
                        </button>
                        <button
                          type="button"
                          className="wb-btn wb-btn-primary wb-btn-inline"
                          data-testid="approve-run-btn"
                          disabled={busyAction !== null}
                          onClick={() => void submitApproval('allow')}
                        >
                          {busyAction === 'approve:allow' ? 'Resuming...' : 'Approve Once'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Calm Bottom Composer */}
        {selectedRun ? (
          <div className="wb-composer-bar">
            <div className="wb-stage-inner">
              <form className="wb-composer-form" onSubmit={submitSteering}>
                <input
                  type="text"
                  className="wb-composer-input"
                  data-testid="steer-input"
                  placeholder="Steer this session or add constraints..."
                  value={steerMessage}
                  onChange={(e) => setSteerMessage(e.target.value)}
                />

                <div className="wb-channel-menu" ref={channelMenuRef}>
                  <button
                    type="button"
                    className={`wb-channel-trigger${channelMenuOpen ? ' open' : ''}`}
                    data-testid="channel-menu-trigger"
                    aria-label="Steering channel"
                    aria-haspopup="menu"
                    aria-expanded={channelMenuOpen}
                    onClick={() => setChannelMenuOpen((open) => !open)}
                  >
                    <ChannelIcon channel={steerChannel} size={13} />
                    <span>
                      {CHANNEL_OPTIONS.find((opt) => opt.id === steerChannel)?.label ?? 'Slack'}
                    </span>
                    <ChevronDown size={12} className="wb-channel-caret" aria-hidden="true" />
                  </button>

                  {channelMenuOpen ? (
                    <div
                      className="wb-channel-popover"
                      role="menu"
                      aria-label="Select steering channel"
                      data-testid="channel-menu-popover"
                    >
                      {CHANNEL_OPTIONS.map((opt) => {
                        const isSelected = steerChannel === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isSelected}
                            className={`wb-channel-option${isSelected ? ' active' : ''}`}
                            data-testid={`channel-option-${opt.id}`}
                            onClick={() => {
                              setSteerChannel(opt.id);
                              setChannelMenuOpen(false);
                            }}
                          >
                            <span className="wb-channel-option-icon">
                              <ChannelIcon channel={opt.id} size={14} />
                            </span>
                            <span className="wb-channel-option-copy">
                              <span className="wb-channel-option-label">{opt.label}</span>
                              <span className="wb-channel-option-sub mono">{opt.adapter}</span>
                            </span>
                            {isSelected ? (
                              <Check size={13} className="wb-channel-check" aria-hidden="true" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                <button
                  type="submit"
                  className="wb-composer-send"
                  data-testid="steer-submit-btn"
                  aria-label="Send steering message"
                  title="Send steering message"
                  disabled={busyAction !== null || !steerMessage.trim()}
                >
                  <ArrowUp size={15} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </form>
            </div>
          </div>
        ) : null}
      </section>

      {/* Slide-Over Right Inspector Drawer (Progressive Disclosure) */}
      {inspectorOpen && selectedRun ? (
        <aside
          className="wb-inspector"
          aria-label="Trace and bridge inspector"
          data-testid="inspector-drawer"
        >
          <div className="wb-inspector-head">
            <div className="wb-inspector-tabs" role="tablist" aria-label="Inspector tabs">
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'trace'}
                className={`wb-inspector-tab${inspectorTab === 'trace' ? ' active' : ''}`}
                data-testid="tab-trace"
                onClick={() => setInspectorTab('trace')}
              >
                Agent Runs Trace
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'diff-bridge'}
                className={`wb-inspector-tab${inspectorTab === 'diff-bridge' ? ' active' : ''}`}
                data-testid="tab-diff-bridge"
                onClick={() => setInspectorTab('diff-bridge')}
              >
                Diff &amp; Bridge
              </button>
            </div>

            <button
              type="button"
              className="wb-icon-btn"
              data-testid="close-inspector-btn"
              aria-label="Close inspector"
              onClick={() => setInspectorOpen(false)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="wb-inspector-body">
            {inspectorTab === 'trace' ? (
              <div className="wb-waterfall" data-testid="otel-waterfall">
                <div className="wb-wf-meta">
                  <span className="wb-wf-label">100% Sampled · OpenTelemetry</span>
                  <span
                    className="wb-wf-trace mono"
                    data-testid="run-trace-id"
                    title={selectedRun.traceId}
                  >
                    traceId: {selectedRun.traceId.slice(0, 16)}…
                  </span>
                </div>

                <div className="wb-wf-ruler mono">
                  <span>SPAN</span>
                  <span>TIMELINE</span>
                  <span className="wb-wf-ruler-dur">MS</span>
                </div>

                <div className="wb-wf-rows">
                  {selectedRun.spans.map((span) => {
                    const leftPct = Math.min(90, (span.startOffsetMs / maxSpanEnd) * 100);
                    const widthPct = Math.max(
                      6,
                      Math.min(100 - leftPct, (span.durationMs / maxSpanEnd) * 100),
                    );
                    const isTurn = span.name === 'vesper.droid.turn';
                    const isExpanded = expandedSpanId === span.spanId;
                    const barColor = isTurn
                      ? '#ffffff'
                      : span.status === 'paused' || span.status === 'error'
                        ? '#525252'
                        : '#a3a3a3';
                    const attrEntries = Object.entries(span.attributes);

                    return (
                      <div key={span.spanId} className="wb-wf-item">
                        <button
                          type="button"
                          className={`wb-wf-row${isExpanded ? ' expanded' : ''}`}
                          data-testid="otel-span-row"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedSpanId((prev) =>
                              prev === span.spanId ? null : span.spanId,
                            )
                          }
                        >
                          <div
                            className={`wb-wf-name${isTurn ? ' root' : ' child'}`}
                            title={span.name}
                          >
                            {!isTurn ? (
                              <span className="wb-wf-branch" aria-hidden="true" />
                            ) : null}
                            <span
                              className={`status-dot ${getStatusDotClass(span.status)}`}
                              aria-hidden="true"
                            />
                            <span className="wb-wf-name-text">{span.name}</span>
                          </div>

                          <div className="wb-wf-track">
                            <div
                              className="wb-wf-bar"
                              style={{
                                left: `${leftPct}%`,
                                width: `${widthPct}%`,
                                background: barColor,
                              }}
                            />
                          </div>

                          <div className="wb-wf-ms mono">{span.durationMs}ms</div>
                        </button>

                        {isExpanded ? (
                          <div className="wb-span-drawer" data-testid="span-drawer">
                            <div className="wb-attr-item">
                              <span className="wb-attr-key">spanId</span>
                              <span className="wb-attr-val">{span.spanId}</span>
                            </div>
                            <div className="wb-attr-item">
                              <span className="wb-attr-key">phase</span>
                              <span className="wb-attr-val">{span.phase}</span>
                            </div>
                            <div className="wb-attr-item">
                              <span className="wb-attr-key">offset</span>
                              <span className="wb-attr-val">
                                +{span.startOffsetMs}ms ({span.durationMs}ms)
                              </span>
                            </div>
                            {attrEntries.map(([key, value]) => (
                              <div key={key} className="wb-attr-item">
                                <span className="wb-attr-key">{key}</span>
                                <span className="wb-attr-val" title={String(value)}>
                                  {String(value)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="wb-panel-stack" data-testid="diff-bridge-panel">
                <div className="wb-section-block" data-testid="diff-panel">
                  <div className="wb-section-head">
                    <span className="wb-section-title">Verified Git Diff</span>
                    <span className="wb-section-sub mono">{selectedRun.branch}</span>
                  </div>

                  <div className="wb-diff-block">
                    {(selectedRun.diff ?? 'No diff captured yet.')
                      .split('\n')
                      .map((line, idx) => {
                        const cls =
                          line.startsWith('+') && !line.startsWith('+++')
                            ? 'wb-diff-line add'
                            : line.startsWith('-') && !line.startsWith('---')
                              ? 'wb-diff-line del'
                              : line.startsWith('@@')
                                ? 'wb-diff-line hunk'
                                : line.startsWith('diff --git')
                                  ? 'wb-diff-line file'
                                  : 'wb-diff-line';
                        return (
                          <div key={idx} className={cls}>
                            {line || ' '}
                          </div>
                        );
                      })}
                  </div>
                </div>

                <div className="wb-section-block" data-testid="envelope-inspector">
                  <div className="wb-section-head">
                    <span className="wb-section-title">@vesper/swarm-status-bridge</span>
                    <span className="wb-section-sub mono">external=eve</span>
                  </div>
                  <pre className="wb-code-block" data-testid="envelope-output">
                    {selectedRun.statusEnvelope}
                  </pre>
                </div>

                <div className="wb-section-block">
                  <div className="wb-section-head">
                    <span className="wb-section-title">Checkpoint JSON</span>
                    <span className="wb-section-sub mono">FileDroidCheckpointStore</span>
                  </div>
                  <pre className="wb-code-block" data-testid="checkpoint-json">
                    {JSON.stringify(checkpointSnapshot, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </aside>
      ) : null}

      {/* cmdk Command Palette / Quick Launcher */}
      <Command.Dialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        label="Launch durable run"
        data-testid="command-palette"
      >
        <div className="cmdk-input-wrap">
          <Search size={15} className="cmdk-search-ico" aria-hidden="true" />
          <Command.Input
            value={paletteSearch}
            onValueChange={setPaletteSearch}
            placeholder="Launch a scenario or type a custom Droid prompt..."
            data-testid="cmdk-input"
          />
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="Close palette"
            onClick={() => setPaletteOpen(false)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>

        <div className="cmdk-autonomy-bar">
          <span className="cmdk-autonomy-label mono">Autonomy ceiling</span>
          <div
            className="wb-segmented"
            role="group"
            aria-label="Autonomy level"
            data-testid="autonomy-toggle"
          >
            <button
              type="button"
              className={`wb-seg-btn${autonomy === 'low' ? ' active' : ''}`}
              aria-pressed={autonomy === 'low'}
              onClick={() => setAutonomy('low')}
            >
              low
            </button>
            <button
              type="button"
              className={`wb-seg-btn${autonomy === 'medium' ? ' active' : ''}`}
              aria-pressed={autonomy === 'medium'}
              onClick={() => setAutonomy('medium')}
            >
              medium
            </button>
          </div>
        </div>

        <Command.List>
          <Command.Empty>Press Enter on Custom Prompt below to launch with your text.</Command.Empty>

          <Command.Group heading="Launch Durable Run">
            <Command.Item
              value="bug-fix durable run oauth pkce callback race"
              data-testid="cmdk-launch-bug-fix"
              onSelect={() => void launchScenario('bug-fix')}
            >
              <Wrench size={14} className="cmdk-item-ico" aria-hidden="true" />
              <div className="cmdk-item-copy">
                <span className="cmdk-item-title">Bug-Fix Durable Run</span>
                <span className="cmdk-item-sub">
                  Patch OAuth PKCE race, verify tests, pause at git push
                </span>
              </div>
              <span className="cmdk-item-tag mono">bug-fix</span>
            </Command.Item>

            <Command.Item
              value="vercel preview self-healing deployment error migration"
              data-testid="cmdk-launch-preview-heal"
              onSelect={() => void launchScenario('preview-self-heal')}
            >
              <Sparkles size={14} className="cmdk-item-ico" aria-hidden="true" />
              <div className="cmdk-item-copy">
                <span className="cmdk-item-title">Vercel Preview Self-Healing</span>
                <span className="cmdk-item-sub">
                  Fetch deployment.error logs, fix build, pause at apply_migration
                </span>
              </div>
              <span className="cmdk-item-tag mono">preview-self-heal</span>
            </Command.Item>

            {paletteSearch.trim() ? (
              <Command.Item
                value={`custom prompt ${paletteSearch}`}
                data-testid="cmdk-launch-custom"
                onSelect={() => void launchScenario('bug-fix', paletteSearch)}
              >
                <Terminal size={14} className="cmdk-item-ico" aria-hidden="true" />
                <div className="cmdk-item-copy">
                  <span className="cmdk-item-title">Run Custom Prompt</span>
                  <span className="cmdk-item-sub">&ldquo;{paletteSearch.trim()}&rdquo;</span>
                </div>
                <span className="cmdk-item-tag mono">custom</span>
              </Command.Item>
            ) : null}
          </Command.Group>

          {selectedRun ? (
            <>
              <Command.Separator />
              <Command.Group heading="Active Session">
                <Command.Item
                  value="inspect trace opentelemetry waterfall spans"
                  onSelect={() => {
                    setPaletteOpen(false);
                    setInspectorTab('trace');
                    setInspectorOpen(true);
                  }}
                >
                  <Activity size={14} className="cmdk-item-ico" aria-hidden="true" />
                  <div className="cmdk-item-copy">
                    <span className="cmdk-item-title">Open Agent Runs Trace</span>
                    <span className="cmdk-item-sub">
                      Inspect {selectedRun.spans.length} OpenTelemetry spans
                    </span>
                  </div>
                </Command.Item>

                <Command.Item
                  value="diff bridge swarm status envelope checkpoint json"
                  onSelect={() => {
                    setPaletteOpen(false);
                    setInspectorTab('diff-bridge');
                    setInspectorOpen(true);
                  }}
                >
                  <GitBranch size={14} className="cmdk-item-ico" aria-hidden="true" />
                  <div className="cmdk-item-copy">
                    <span className="cmdk-item-title">Open Diff &amp; Bridge</span>
                    <span className="cmdk-item-sub">
                      View git diff, external=eve envelope, and checkpoint JSON
                    </span>
                  </div>
                </Command.Item>
              </Command.Group>
            </>
          ) : null}
        </Command.List>
      </Command.Dialog>
    </div>
  );
}
