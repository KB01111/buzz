# Buzz Agent Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an optional chat-first Buzz web console which works as an honest demo and can connect a single owner-scoped external handoff mailbox when configured.

**Architecture:** A React/TypeScript client consumes one normalized workspace API. A dependency-light Node BFF reads and mutates the explicitly configured bridge's existing REST v1 mailbox under one delegated identity, without exposing credentials or broad tool access. Buzz relay behavior remains unchanged; external agent adapters, MCP setup, and future optional mirror are explicit integration boundaries.

**Tech Stack:** React 19, TypeScript, Vite, pnpm, Node built-in `http`/`fetch`/test runner, Biome, Playwright. No new Rust/relay protocol or database migration.

**Spec:** [Buzz Agent Workspace design](../specs/2026-12-25-agent-workspace-design.md).

**Status:** reconstructed implementation/verification plan. Unchecked items are work or evidence to confirm, not an assertion that recovered work already passed.

## Global Constraints

- Optional `agent-web/` package. Do not change relay tenant identity, schema, NIPs, native apps, or agent permissions.
- Default demo is synthetic, in-memory, no fetch/provider calls or user secrets; never substitute demo for failed live mode.
- One configured bridge origin and delegated identity per server process. Verify `you_are` and explicit recipient allowlist; `BUZZ_WORKSPACE_TOKEN` independent of `BUZZ_BRIDGE_TOKEN`. No arbitrary URL/route/proxy, global mailbox, or browser-visible bridge credential.
- Same-origin allowlisted API; protect all live operations except public configuration-readiness health. Reject cross-origin, unknown/malformed/oversized requests and foreign/malformed upstream records. Treat task text as data only.
- Live submission/handoff sends only explicit selected/typed text after intentional submission; validate parent belongs to the same accessible thread, preserve idempotency and authoritative state, distinguish confirmed-write/refresh failure from uncertainty. No blind resend, fabricated response, agent presence, automatic handoff, consumer wake, verified approval, provider execution, or direct private-history import.
- Bounded mailbox/list/detail/history/response sizes, configured deadlines and clear partial/failure notices. Mode/disconnect invalidates in-flight refresh/mutation responses. Local theme only may persist in browser storage.
- No real agent/provider call, mirror posting, connector registration, deployment, paid resource or release unless explicitly authorized; public production bridge hardening and human runtime verification remain separate gates.

## Review Focus

- A live bridge unavailable or authenticating the wrong `you_are`: fail closed and remain in live mode, not fake demo or leak a different identity's mailbox.
- A stale/unknown thread, cross-thread parent, forged sender or disallowed recipient: fail before create; other agent's history is never implicitly forwarded.
- A successful write followed by failed refresh, or network failure during a write: do not double-submit or claim completion; retain/reconcile exact intent. Changed payload under same key is rejected.
- External agent text with HTML, links, @mentions, credentials, large content or malformed status: render as data, refuse configured-secret transmission, redact configured secrets in responses, keep limits and explicit partial notices; no relay side effect.
- Mode change or mobile/keyboard interaction during pending refresh: no data from another session appears, actions reflect actual busy/uncertain state, focus and narrow-screen navigation stay usable.

---

### Task 1: Shared model and two-mode API

**Files:** `agent-web/src/contracts.ts`, `agent-web/src/api.ts`, `agent-web/src/api.test.ts`; package scripts/TypeScript config in `agent-web/`.

**Interfaces:** Export `WorkspaceSnapshot`, `WorkspaceApi`, `Mode`, `AgentInfo`, `Thread`, `Task`, `Message`, `ConnectionInfo`, `DispatchInput`, and `HandoffInput`. `createDemoApi(): WorkspaceApi` and `createLiveApi(ownerToken: string, fetcher?: typeof fetch): WorkspaceApi`. Methods: `getSnapshot`, `createThread({title})`, `dispatch({threadId,agentId,text,idempotencyKey})`, `handoff({...dispatch,parentTaskId})`, `reply({taskId,text})`, `cancelTask(id)`; every successful call returns a snapshot.

- [ ] Write/run focused tests: demo remains labeled synthetic, creates new submitted tasks without response, does not contact the network, rejects conflicting retry keys and cross-thread parents, preserves selected handoff text, models sender input-required reply to submitted and terminal cancellation.
- [ ] Implement demo state in memory and typed same-origin live route wrapper. Validate every live snapshot at runtime. Reject an unexpected/demo-shaped payload in live mode, unknown status, malformed credential-independent record, and unreadable response. Attach workspace access credential only to same-origin fixed APIs. No upstream secret in the client.
- [ ] Test live request method, exact paths, payload(s) and `confirm: true`, auth header, no fallback on failure, and 30-second bounded requests. Test errors with `WorkspaceApiError` codes `request_failed`, `accepted_refresh_required`, and `operation_unconfirmed`; malformed/missing or network-failed mutation replies remain uncertain. Confirmed and uncertain errors must not be interpreted as permission to resend.
- [ ] Run `cd agent-web && pnpm typecheck && pnpm test`; review exact user/agent/system message attribution and state labels against the external contract.

### Task 2: Scoped bridge adapter and snapshot projection

**Files:** `agent-web/server/bridge.mjs`, `agent-web/server/workspace.mjs`, applicable `agent-web/server/*.test.mjs`.

**Interfaces:** `readBridgeConfig(env)`, `Bridge` (connect, list, get, create, reply, cancel), `projectWorkspace(bridge, records, drafts, options)`, `collectRecords(bridge, confirmed?)`. Fixed upstream calls: `/v1/agents`, `/v1/handoffs?box=all&limit=50`, `/v1/handoffs/:id`, `/v1/handoffs` create, `/v1/handoffs/:id/message`, `/v1/handoffs/:id/cancel`; all Bearer scoped. No approve/claim/complete or arbitrary transport in the web console.

- [ ] Implement configuration, directory authentication (`you_are` equals configured agent), recipient allowlist, fixed transport with no redirects, sanitized errors and deadlines. Validate and normalize only explicit permitted fields, rejecting malformed involved rows and filtering inaccessible nonparty rows. Bounded list/detail/history/response bytes; reduce oversized list window or return a clear partial result and retain IDs/states of summarized tasks.
- [ ] Build projection: contexts → threads, requests/events/results → attributed messages, raw handoffs → tasks, directory + observed activity → agent cards and status, connection labels and limits/partial notice. Incoming proactive work is received from the bridge, not an executed job. Never represent a registered agent as currently online. Empty drafts belong to the server only until accepted bridge creation.
- [ ] Unit/HTTP mock tests: expected identity passes; wrong/missing identity, malformed/duplicate rows, unscoped record, identity mismatch after write, `4xx` rejection, network timeout, invalid JSON, redirects, overflowing body/history, and partial details/fanout fail safely. Confirm summary states survive history truncation and mailbox order uses authoritative timestamps, not inferred presence.
- [ ] Verify `Bridge.create` matches returned from/to/context/parent/title/task even for upstream HTTP 200 idempotent retry; replies must contain the new matching recorded message, cancellations must actually return `canceled`. Reject flagged approval tasks for reply/handoff, terminal mutations, and mismatched records. If response cannot prove the requested write, return uncertainty instead of success.
- [ ] Run package test command and lint; only mock/local transport during automated tests.

### Task 3: Authenticated HTTP BFF

**Files:** `agent-web/server/index.mjs`, `agent-web/server/*.test.mjs`, `agent-web/.env.example`, package configuration.

**Interface:** `createServer({env?, distDir?})`. GET `/api/health` configuration readiness; authenticated GET `/api/workspace`, POST `/api/threads` (`{title}`), POST `/api/dispatch` (`{threadId,agentId,text,idempotencyKey,confirm:true}`), POST `/api/handoffs` (same plus `parentTaskId`), POST `/api/reply` (`{taskId,text}`), POST `/api/tasks/:id/cancel` (`{}`). Successful responses use the normalized snapshot. Errors return safe `{error, mutationOutcome?}` (`confirmed` or `unconfirmed` only where evidenced). Static client is served from the built client directory; no arbitrary upstream proxy.

- [ ] Test independent workspace access token vs upstream forwarding token, missing/malformed credentials, mismatched configured origin, unsupported methods/routes, JSON shape/size constraints and static path traversal/secret leakage. Read-only health must not claim connection proof or disclose credential/configuration details. Set no-store, CSP, frame and referrer protections; no arbitrary CORS. Bind loopback by default.
- [ ] Implement one server-side operator config: `BUZZ_WORKSPACE_HOST`, `BUZZ_WORKSPACE_PORT`, `BUZZ_WORKSPACE_TOKEN`, `BUZZ_BRIDGE_URL`, `BUZZ_BRIDGE_TOKEN`, `BUZZ_BRIDGE_AGENT_ID`, `BUZZ_ALLOWED_AGENTS`, optional `BUZZ_BRIDGE_MCP_URL`, `BUZZ_WORKSPACE_ORIGIN`, and deliberate private-network `BUZZ_BRIDGE_ALLOW_HTTP` override. Use fixed URLs, reject userinfo/query/fragment in bridge URL, never forward browser-supplied credentials or arbitrary URL. Separate secrets are held server-side except the current workspace session token entered by owner. Reject configured secrets in submitted text and redact them from projected responses/errors.
- [ ] Exercise create-thread, dispatch, child handoff, reply, cancel against a controlled mock server as the delegated identity. Assert only explicit task text and minimal empty structured context/criteria/artifacts leave the app; no sender spoofing, cross-thread transfer, unknown thread, invalid recipient, arbitrary fields, excessive hops, or advisory-approval bypass. Empty local drafts bounded; remove when accepted mailbox context becomes durable.
- [ ] Test one identical idempotent retry vs changed intent, uncertain upstream outcome, confirmed write plus refresh failure. Return correct outcome and require mailbox refresh; do not blindly retry non-idempotent operations. Test response clipping/redaction and concurrent reader/mutation state. `confirm:true` denotes intentional submission, never downstream external action approval.
- [ ] Run `cd agent-web && pnpm check`; exercise local real HTTP BFF against its mock upstream. No actual provider requests during test.

### Task 4: Responsive workspace and accessible stateful interactions

**Files:** `agent-web/src/ui/Workspace.tsx`, `Chat.tsx`, `Pages.tsx`, `Icons.tsx`, `components.tsx`, `model.ts`, `model.test.ts`, UI stylesheet(s), application entry shell, Playwright config/tests, package-local Vite config.

**Interfaces:** `Workspace` consumes a `WorkspaceApi`, current `mode`, mode-change/disconnect callbacks. It renders Threads/chat, Inbox, Tasks, Agents, Connections and thread context using `WorkspaceSnapshot`; `intentKey(previous, intent, create)` reuses key only for exactly same intent. Agent availability/active task predicates and state label functions use exact shared enums.

- [ ] Implement desktop multi-pane and iPhone-width navigation/list-to-chat, local theme toggle and clear mode/connection badges. Provide no-account in-memory demo and an explicit live connect screen for separate workspace token (never persist in URL, browser storage or logs). Display real owner identity and unknown states without inventing agent presence or provider execution. Use readable typography, responsive cards/lists, meaningful empty states, labeled controls, focus styling, keyboard navigation and polite/error status announcements.
- [ ] Exercise thread creation, selecting recipient, composing explicit text, submitting, parent-linked handoff with editable text (do not automatically forward history), replying to input-required task and cancellation. The UI presents task/source/parent/state/result/failure, active counters, and connection guidance. No automatic task actions during read polling. Do not treat a queued task as model output; connection page separates directory activity from actual verified runtime/provider connection.
- [ ] Guard generation/session and busy-state transitions: no late refresh changes mode, no overlapping write nor resend after uncertain outcome, retain draft on uncertainty, clear only when accepted, and show refresh requirement. Poll authenticated live mailbox read-only on a bounded cadence while connected; stop and clear state when disconnected or mode changes. Preserve last verified snapshot with a stale/error notice only in its original session. Mode change clears drafts and pending identity state.
- [ ] Add model tests for intent key changes, disabled/owner recipient, exact mode/status labels, and terminal task actions. Add Playwright desktop + narrow mobile scenarios for demo thread/create/dispatch, handoff/reply/cancel, inbox/agents/connections navigation, visible demo copy, theme switch, keyboard focus, and actual click flow. Assert no network handoff or new fake response in demo. Test mock live mode for auth, inaccessible configuration, no fallback, stale fetch, and uncertain write refresh behavior where practical. Do not require a consumer runtime.
- [ ] Run `cd agent-web && pnpm check && pnpm test:e2e`. Review rendered desktop and mobile screenshots/viewport behavior, including overflow and focus, and report fixture vs live results separately.

### Task 5: Integration, operator guide and release gates

**Files:** `agent-web/README.md`, repository `README.md`, workspace/package configuration if needed, this spec/plan, relevant tests.

- [ ] Ensure package installs/builds through repository pnpm workflow (`pnpm --filter buzz-agent-web ...` once included in workspace); direct package scripts are `pnpm dev`, `pnpm server`, `pnpm build`, `pnpm start`, `pnpm typecheck`, `pnpm test`, `pnpm check`, `pnpm test:e2e`. Record exact working commands in README. Setup instructions generic: server-issued workspace secret, separately delegated bridge token and identity, allowlist, HTTPS origin, optional MCP setup endpoint. No real host, API key, agent token, or credentials in repo/docs. Public health describes configuration readiness only.
- [ ] Explain ChatGPT Dot and Muse connector setup as user configuration, Grok optional API worker vs echo/demo, proactive incoming records vs an actual worker, and optional relay mirror as separately authorized integration not performed here. No claims of direct consumer wake, full A2A, private provider history, connector installation, or global admin access. Explicitly document approval/lease/webhook/OAuth prototype limitations, scoped owner instance, and no existing relay behavior changes.
- [ ] Run combined typecheck, unit tests (including HTTP contract), lint, production build, desktop/mobile browser flow and `git diff --check`; check only relevant repository-level tooling. Obtain independent review of exact change and fix concrete findings; follow repository draft-PR/human-review instructions. Record PASS/FAIL/BLOCKED with commands and source revision; do not label blocked real-provider/deployment tests as passing.
- [ ] **Separate human/live acceptance:** after the user intentionally configures and authorizes private bridge/agent access, test real read-only identity/mailbox plus a harmless explicit handoff, claim and reply from a real recipient, input-required answer, state/result refresh, and normal disconnect. Verify the selected recipient and exact text; no unintended external action. A user verifies the actual experience. No deployment, token generation, live sends, paid Grok invocation, external connector installation, relay posting or merge is part of this test plan absent the required user authorization. If no real services/credentials/trust are available, report these as blocked and ship only the tested local/demo/mock integration scope.
