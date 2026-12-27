# Self-Hosting Vesper on Your Company's Vercel + Factory Infrastructure

Vesper is engineered for **native Vercel + Factory self-hosting**. There are no Dockerfiles, no Kubernetes manifests, and no external ingress servers to maintain. Your team deploys Vesper directly into your own Vercel team and project using `@workflow/world-vercel`, `VercelSandbox`, `VERCEL_OIDC_TOKEN`, Vercel Agent Runs OpenTelemetry, and Vercel Account Webhooks.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FCynnamoroll%2Fvesper&project-name=vesper-droid&repository-name=vesper-droid&env=VERCEL_WEBHOOK_SECRET,FACTORY_API_KEY)

## Prerequisites

- Node `24.24.0` (pinned via `.mise.toml`)
- A Vercel team/project with **Vercel Sandbox**, **Workflows (`@workflow/world-vercel`)**, and **Agent Runs** enabled
- A Factory account (either `FACTORY_API_KEY` or **Factory Sign in with Vercel AI Gateway**)

## 1. Link Your Vercel Project (`eve link`)

Clone the repository into your organization and link it to your company's Vercel team:

```bash
git clone https://github.com/Cynnamoroll/vesper.git
cd vesper
mise install
npm install
npx eve link
```

`eve link` binds `VERCEL_TEAM_ID` and `VERCEL_PROJECT_ID` and enables short-lived `VERCEL_OIDC_TOKEN` minting on Vercel deployments and `vercel env pull`.

## 2. Configure Environment Variables

Copy `.env.example` to `.env.local` for local development and mirror the production values in your Vercel Project Settings:

- **Vercel Auth (`VERCEL_OIDC_TOKEN` preferred over `VERCEL_TOKEN`)**:
  - In Vercel production and preview deployments, `VERCEL_OIDC_TOKEN` is automatically minted per invocation and takes strict precedence over `VERCEL_TOKEN`.
  - Use `VERCEL_TOKEN` only when running in environments where Vercel OIDC federation is unavailable.
- **Webhook Signing (`VERCEL_WEBHOOK_SECRET`)**:
  - Generate a high-entropy secret (`openssl rand -hex 32`, minimum 32 chars / 120 bits entropy).
  - Used by `/api/webhooks/vercel-deployment` and `/api/webhooks/vercel-sandbox` to verify `x-vercel-signature` with constant-time HMAC comparison.
- **Factory & AI Gateway (`FACTORY_API_KEY`, `VESPER_MODEL`)**:
  - Credentials are injected **exclusively at sandbox runtime** via `buildRuntimeDroidEnv` / request transformations and are **never baked into Sandbox snapshots**.
  - When using Factory's **Sign in with Vercel AI Gateway**, route model traffic via `VESPER_MODEL` (for example `anthropic/claude-sonnet-4.6`) using `VERCEL_OIDC_TOKEN`.

Validate your configuration non-destructively with the preflight CLI:

```bash
npm run setup:self-host -- --check
# Machine-readable JSON output for CI pipelines:
npm run setup:self-host -- --check --json
```

## 3. Vercel Sandbox Snapshot Preparation

`apps/demo/agent/sandbox.ts` exports `createDroidSandboxEnvironment()` from `@vesper/eve-extension-droid/sandbox` directly as its default Eve sandbox environment:

- Installs a **pinned** Factory Droid release (`VESPER_DROID_VERSION`) with `FACTORY_DROID_AUTO_UPDATE_ENABLED=false`.
- Verifies the **64-character SHA-256 digest** before any tool executes.
- Enforces an explicit `networkPolicy.allow` egress allowlist (wildcards are rejected at construction time) and denies cloud metadata CIDR `169.254.169.254/32`.
- Rejects any snapshot-level env var whose key or value resembles an API key, token, or secret.

## 4. Enable 100% Agent Runs OTel Tracing

Every Droid turn emits OpenTelemetry spans (`vesper.droid.turn` + child `vesper.droid.tool.*` spans) carrying `droid.session_id`, `droid.autonomy`, `vesper.approval.outcome`, and correlated `traceId`.

Configure 100% sampling on your durable `eve` and workflow routes so approval pauses and resumes stay stitched in Vercel Agent Runs:

```bash
vercel traces config --sample-rate 1.0 --route /eve/v1 --route /.well-known/workflow
```

## 5. Build and Deploy (`eve deploy`)

```bash
npx eve build
npx eve deploy
```

`vercel.json` builds the monorepo workspace packages (`@vesper/harness-droid`, `@vesper/eve-extension-droid`, `@vesper/swarm-status-bridge`) and deploys `apps/demo` with `withEve` routing enabled natively on Vercel.

## 6. Register Vercel Account Webhooks

In your Vercel Team Settings -> **Webhooks**, create two webhooks using the same `VERCEL_WEBHOOK_SECRET`:

1. **Preview Deployment Self-Healing**
   - URL: `https://<your-vesper-domain>/api/webhooks/vercel-deployment`
   - Events: `deployment.error`, `deployment.succeeded`
   - Behavior: Verifies `x-vercel-signature`, fetches build logs from `GET /v3/deployments/{id}/events`, summarizes root-cause errors, and launches a durable `preview-self-heal` `droid_run` workflow.
2. **Sandbox Session Lease Lifecycle**
   - URL: `https://<your-vesper-domain>/api/webhooks/vercel-sandbox`
   - Events: `sandbox.session.expiring`
   - Behavior: Verifies `x-vercel-signature`, flushes git state (`commitSha`, `branch`, `diff`) and Droid `sessionId` to durable checkpoints via `handleSandboxExpiringWebhook`, and hibernates cleanly until resumed.

## 7. Vercel Queues Burst Decoupling (`@vercel/queue`)

Webhook bursts (`deployment.error`, `sandbox.session.expiring`) can be enqueued via `enqueueDroidRun()` from `@vesper/eve-extension-droid/runtime` onto topic `VERCEL_QUEUE_TOPIC` (default `vesper-droid-dispatch`), keyed by each run's `stepKey` as the queue `idempotencyKey`.

The native consumer route `/api/queues/droid-dispatch` uses `createDroidQueueConsumer()` wrapping `@vercel/queue`'s `handleCallback`, validating every payload against `droidQueueMessageSchema`, acknowledging malformed poison messages cleanly, and applying exponential retry backoff on transient errors.

## 8. Multiplayer Chat SDK (`chat`, Slack & GitHub) and Factory Workstreams

Vesper wires Vercel's Chat SDK (`chat`, `@chat-adapter/slack`, `@chat-adapter/github`) alongside `streamdown` on `/demo` and Factory's Workstreams SDK (`@factory/droid-sdk/api`):

- **Slack (`/api/chat/webhooks/slack`)**: set `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` for `@vesper` mentions, thread steering, and native Block Kit `Approve Once` / `Deny` cards.
- **GitHub (`/api/chat/webhooks/github`)**: set `GITHUB_TOKEN` (or `GITHUB_APP_ID` + `GITHUB_PRIVATE_KEY`) and `GITHUB_WEBHOOK_SECRET` for PR/issue mentions, thread steering, and approval callbacks.
- **Linear**: set `LINEAR_API_KEY` and `LINEAR_WEBHOOK_SECRET` to trigger Droid runs from Linear issues.
- **Factory Workstreams (`workstream_handoff`)**: `eve` workflows can launch multi-agent Factory Workstreams (`createWorkstream`), inspect inbox attention (`listHomeWorkstreams`), list active workstreams (`listWorkstreams`), and read orchestrator transcripts (`getMessages`) via `@vesper/eve-extension-droid/runtime`.

Every outbound status sync into Factory sessions via `@vesper/swarm-status-bridge` tags updates with `[external=eve runId=... trace=... status=...]` and never impersonates an internal Droid session or agent sender.

## 9. Production Storage & Endpoint Authentication Notes

- **Durable checkpoint storage**: `FileDroidCheckpointStore` is a local development and reference implementation. On Vercel serverless runtimes where `/var/task` is read-only, the default file store falls back to ephemeral `/tmp`, which is not shared across serverless instances or cold starts. For multi-instance production durability across hours or days, implement `DroidCheckpointStore` on a shared store (Postgres, Redis, or Vercel KV/Blob) and register it via `setDefaultCheckpointStore(...)`.
- **Interactive simulator (`/demo`)**: The hosted `/demo` workbench runs an interactive simulator with canned Droid scenarios wired through real `@vesper/*` checkpoint, approval, and OpenTelemetry primitives.
- **API route authentication (`/api/vesper/runs/**`)**: The `/api/vesper/runs/**` demo routes do not include built-in authentication middleware yet. Before exposing a self-hosted team deployment on a public domain, protect `/api/vesper/runs/**` with Vercel Deployment Protection, SSO, or bearer-token auth middleware. Webhook routes (`/api/webhooks/*`, `/api/chat/webhooks/*`) fail closed with HTTP `500`/`503` when their signing secrets are unset.
