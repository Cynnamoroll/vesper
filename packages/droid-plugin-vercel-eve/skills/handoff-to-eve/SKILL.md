---
name: handoff-to-eve
description: Explicitly hand off a long-running engineering task to your team's deployed Vesper eve endpoint. Never intercepts normal Factory Droid work; runs only when the user invokes /handoff-to-eve.
disable-model-invocation: true
---

# Hand off to Vesper (`eve`)

Use this skill **only** when the user explicitly invokes `/handoff-to-eve`.

## Non-Interception Contract

- This plugin has zero background hooks, zero tool interceptors, and zero hosted bridge servers.
- It must **never** intercept, wrap, or alter normal Factory Droid sessions, turns, or tool calls.
- Execute this procedure only on explicit `/handoff-to-eve` invocation.

## Handoff Procedure

1. Confirm the team's deployed Vesper `eve` endpoint URL (`VESPER_EVE_ENDPOINT_URL`) and auth token (`VESPER_EVE_AUTH_TOKEN` or Vercel OIDC token) are configured in the environment. If missing, ask the user for the endpoint URL and stop.
2. Collect concise handoff context from the current repository:
   - Repository remote URL, current branch, and `HEAD` commit SHA (`git rev-parse HEAD`).
   - The user's task description and acceptance criteria.
   - The repository autonomy ceiling (`maxAutonomyCeiling`, defaulting to `medium`).
   - Never include raw API keys, `.env` contents, or secrets in the task payload.
3. POST the handoff payload to the team's Vesper `eve` endpoint to start a durable `droid_run` workflow.
4. Report the handoff receipt directly to the user with:
   - **Workflow Run ID** (`runId`)
   - **Vercel Agent Runs Trace Link** (`traceUrl` / `traceId`)
   - **Slack or Web Thread Link** (`threadUrl`) where human approvals and progress updates will appear
5. Return control immediately to the local Factory Droid session without polling in a loop.
