# Vesper

**Factory Droid, native to Vercel `eve 1.0` and AI SDK `HarnessV2`.**

Vesper is an open-source TypeScript monorepo (`@vesper/*`) that bridges Factory Droid with Vercel's native agent runtime stack: durable workflows (`@workflow/world-vercel`), snapshot-backed `VercelSandbox` isolation, multiplayer human-in-the-loop approvals, OpenTelemetry Agent Runs tracing, and preview deployment self-healing.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FCynnamoroll%2Fvesper&project-name=vesper-droid&repository-name=vesper-droid&env=VERCEL_WEBHOOK_SECRET,FACTORY_API_KEY)

## Verified Ecosystem Gap Matrix

| Capability | Before Vesper | With Vesper (`@vesper/*`) | Status |
| --- | --- | --- | --- |
| **AI SDK `HarnessV2` Adapter** | No official Factory Droid `HarnessV2` implementation | `@vesper/harness-droid` implements full `HarnessV2` streaming, resume, cancellation, and guardrails | Verified |
| **Durable Pause & Resume** | Ephemeral CLI sessions lose state on timeout or restart | Pluggable `DroidCheckpointStore` (`FileDroidCheckpointStore` local reference; Redis/Postgres/KV in production) + `@workflow/world-vercel` resume via `resumeSession(sessionId)` without duplicating steps | Verified |
| **Multiplayer HITL Approvals** | Single-terminal prompts without Slack/GitHub/Web bridge | `DroidApprovalBridge` maps per-person allow/deny decisions to `ToolConfirmationOutcome` within `maxAutonomyCeiling` | Verified |
| **Snapshot `VercelSandbox`** | Custom VMs or Dockerfiles with baked secrets | Pinned Droid SHA-256 bootstrap, auto-update disabled, explicit `networkPolicy.allow`, runtime-only OIDC/secret injection | Verified |
| **Vercel Agent Runs OTel** | Opaque subprocess logs disconnected from request traces | Structured `vesper.droid.turn` + `vesper.droid.tool.*` child spans with `traceId` propagation | Verified |
| **Preview Self-Healing** | Manual build log triage on failed previews | HMAC-verified `deployment.error` webhook fetches `/v3/deployments/{id}/events` and starts a durable fix run | Verified |
| **Regression Evals (`eve eval`)** | Ad-hoc prompt checks | Built-in `eve eval` fixtures testing autonomy ceiling enforcement and resume idempotency | Verified |

## Monorepo Package Map

| Workspace | Package | Purpose |
| --- | --- | --- |
| `packages/harness-droid` | `@vesper/harness-droid` | `HarnessV2` adapter over `@factory/droid-sdk/node`, SHA-256 `VercelSandbox` bootstrap, OTel `DroidEventMapper`, and `DroidApprovalBridge` |
| `packages/eve-extension-droid` | `@vesper/eve-extension-droid` | `eve 1.0` extension with durable `droid_run` & `droid_status` workflow tools, `createDroidSandboxEnvironment`, `handleSandboxExpiringWebhook`, and `eve eval` suite |
| `packages/droid-plugin-vercel-eve` | `@vesper/droid-plugin-vercel-eve` | Zero-footprint Factory Droid plugin providing the optional `/handoff-to-eve` skill for team deployments |
| `packages/swarm-status-bridge` | `@vesper/swarm-status-bridge` | Zero-ingress outbound status bridge posting `eve` updates into Factory sessions with `[external=eve runId=... trace=...]` attribution |
| `apps/demo` | `@vesper/demo` | Next.js 16 + React 19 launch website (`/`), interactive simulator workbench (`/demo`), Vercel webhook routes, and `e2e.com` browser test suite |

## Self-Host on Your Own Vercel + Factory Infra

Vesper self-hosts natively on Vercel with **zero Dockerfiles**. See [docs/self-hosting.md](./docs/self-hosting.md) for the complete company deployment guide.

```bash
# 1. Link your company Vercel team/project
npx eve link

# 2. Run the non-destructive preflight validator
npm run setup:self-host -- --check

# 3. Enable 100% Agent Runs tracing on durable endpoints and deploy
vercel traces config --sample-rate 1.0 --route /eve/v1 --route /.well-known/workflow
npx eve deploy
```

## Local Development & Verification

Node `24.24.0` is pinned via `.mise.toml`.

```bash
git clone https://github.com/Cynnamoroll/vesper.git
cd vesper
mise install
npm install
npm run lint
npm run typecheck
npm run build
npm test
```

To run the Next.js 16 launch site and interactive workbench locally:

```bash
npm run dev --workspace=@vesper/demo
# Open http://localhost:3000 and http://localhost:3000/demo
```
