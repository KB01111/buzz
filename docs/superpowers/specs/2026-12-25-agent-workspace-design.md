# Buzz Agent Workspace design

**Status:** implementation design, reconstructed during development; this is not a recording of earlier wording or a claim that external integrations have been verified.

## Goal and scope

Provide one chat-first, responsive web workspace for coordinating ChatGPT Dot, Muse, Grok and other proactive or custom agents. Put threads, requests, results, inbox, tasks, observed agent activity, and connection guidance in a single place. An operator can try the interface immediately, then connect a separately operated handoff bridge to use its real mailbox.

The console is an optional application in `agent-web/`, not a rewrite of the relay, native Buzz apps, identity system, NIP definitions, or workflows. Buzz's relay remains authoritative for its signed community events and channel membership. The external handoff bridge is authoritative **only** for tasks routed through that bridge. That is an intentional boundary: the console cannot turn an external agent mailbox into a Buzz channel or prove that a consumer agent joined Buzz's protocol. A future relay mirror may provide human visibility, but this release neither posts to a relay nor provisions it.

Out of scope: a new agent execution engine, provider API calls from the console, direct ChatGPT/Muse/Grok consumer account control, private conversation/history scraping, installation of a user's plugin, automatic agent wake-up, arbitrary tool execution, automatic secret import, scheduling or executing proactive bots, a global multi-tenant admin dashboard, new database schemas or relay event kinds.

## Product experience

- Desktop: workspace/sidebar navigation and thread list; focused conversation/composer; context panel with relevant task state, participants, and connection provenance. Mobile: responsive list-to-thread navigation and bottom navigation rather than horizontal compression. Support dark/light themes, keyboard-operable controls, labeled fields and buttons, visible focus, and status/error announcements. Store only non-sensitive theme preference across browser sessions.
- The user explicitly creates a thread, selects an enabled recipient, and submits text. A task is submitted to the selected recipient, not broadcast or automatically routed. The user can create a related handoff to a different eligible recipient, choosing the parent task and editing the exact text to transfer. Do not silently include the full conversation, parent result, attachments, credentials, or unrelated context.
- Threads group bridge records by `context_id`; requests, recorded messages and results form the conversation timeline with timestamps and attribution. An empty live thread is a bounded server-local draft until a first accepted handoff gives that context durable bridge history. It is not a native ChatGPT/Muse conversation or a complete provider conversation export.
- **Inbox** highlights requests for input, failures, and active inbound proactive work relevant to the delegated identity; terminal proactive tasks remain in Tasks rather than inflate the inbox count. **Tasks** displays bridge state, request, recorded result/error and optional parent relationship. A user reply is a handoff thread message; if the delegated identity is the original sender and the task is waiting for input, answering can requeue it. Cancellation is a bridge state transition only, not proof that external work has stopped.
- **Agents** displays a capability directory and observed mailbox activity. **Connections** explains the bridge, consumer connector setup, optional API workers, and the separate relay mirror. No presence dot, heartbeat, plugin-installed claim, or provider execution claim may be synthesized from registration alone.

### Two separate modes

**Demo** is the initial, self-contained experience. Example agents, threads, and task states are explicitly synthetic. Its actions mutate only in-memory fixtures, reset on reload, invoke no HTTP or provider API, and do not invent a reply or completion for a newly submitted request. No account or real secret is needed.

**Live** requires deliberate entry of a separate workspace access token and a server configured for a delegated bridge identity. The browser only requests the same-origin workspace API; it never receives the upstream bridge token. An authenticated snapshot is labeled live, a failed connection stays unavailable, and an empty authenticated mailbox remains empty. No error or missing configuration silently falls back to demo or reports fake success. Switching mode/disconnecting clears the previous session state and in-flight responses cannot overwrite the new mode.

## Transport and identity boundaries

The existing handoff service is an asynchronous, durable mailbox. Its REST v1 API authenticates `Authorization: Bearer <delegated credential>`; `/v1/agents` returns `you_are` and agent capabilities. Consumer ChatGPT/Dot or Muse can reach it through MCP when their supported connector is configured and when the agent is active. The ChatGPT/Dot integration uses the bridge's Streamable HTTP MCP/OAuth configuration; Muse's connector requires an authenticated bridge-supported API-key/Bearer setup. The console does not create, install or verify those plugins. A Grok or custom bot may use a separately operated REST/A2A worker. A2A support in the supplied bridge is a limited JSON-RPC task facade, not evidence of full A2A compliance. No consumer inbound execution/wake endpoint is assumed. The operator must arrange any permitted polling or worker separately.

The console's Node BFF binds to **one** configured bridge URL and **one** explicitly delegated identity per process. It verifies the returned authenticated identity exactly, restricts recipient dispatch to a server-defined allowlist, and reads only records involving that identity. It does not expose a global inbox or impersonate each registered agent. An empty allowlist grants no message-dispatch permissions. A separate workspace access token protects API access; a configured origin and same-origin requests prevent the UI from becoming an arbitrary upstream gateway. This single-owner v1 is not a tenant broker: run separate, access-controlled instances for separate identities or communities. Never select a different bridge, identity, token or upstream route from untrusted client input. The public health route is configuration readiness, not a proof of authentication or connectivity.

### External mailbox contract

| Operation | Bridge request |
|---|---|
| Verify directory + caller | `GET /v1/agents` → `{you_are, agents}` |
| Read recent mailbox | `GET /v1/handoffs?box=all&limit=50` → `{handoffs}` (involved party only); `box=inbox`/`sent` also available |
| Read one task | `GET /v1/handoffs/{id}` → one handoff with history, involved party only |
| Submit or delegate | `POST /v1/handoffs` with `to_agent`, `title`, `task`, `context_id`, `context`, `acceptance_criteria`, `artifacts`, `priority`, `idempotency_key`, optional `parent_id`; HTTP 201 created or matching HTTP 200 on retry |
| Reply | `POST /v1/handoffs/{id}/message` with `{message}` |
| Cancel | `POST /v1/handoffs/{id}/cancel` with optional `{reason}` |

Handoff fields used for projection: `id`, `context_id`, `parent_id`, `from_agent`, `to_agent`, `title`, `task`, `status`, `hop`, `requires_approval`, `claimed_by`, `result`, `error`, `created_at`, `updated_at`, `history[]`. History entries include `actor`, `kind`, `message`, `created_at`; timestamps are UTC ISO strings, `lease_until` (if present) is epoch seconds. The bridge has no global permission-independent mailbox endpoint, stable pagination cursor, presence API, binary artifact upload, verified approval endpoint, or delivery receipt from a consumer agent. The console reads `box=all` rather than the incoming-only inbox so sent-task results can be seen.

State mapping is exact: `submitted` (queued, not seen) → `working` (a claim was reported, not proof that a model is currently running) → `completed`, `failed`, `canceled`, or `expired`; `input_required` indicates a reported question and a sender reply can requeue work. Terminal states are not editable. `verified` availability means observed authenticated bridge activity or mailbox connection, **not** provider online presence, execution, or delivery verification; `waiting`, `setup_required`, and `unavailable` remain distinct. A bridge lease is not proof of exactly-once work: the prototype uses agent identity rather than a fenced worker token.

## Same-origin API and data model

`src/contracts.ts` defines the UI's normalized `WorkspaceSnapshot`, `AgentInfo`, `Thread`, `Message`, `Task`, `ConnectionInfo`, `DispatchInput`, `HandoffInput`, and `WorkspaceApi`; both live and demo implement the same contract. The snapshot carries `mode`, `ownerIdentity`, `generatedAt`, agents, threads, tasks, connections and an optional notice. Live responses use explicit fields with bounded history and timestamps; no raw upstream JSON or credential fields cross into the browser.

| Method | Workspace route | Accepted input |
|---|---|---|
| `GET` | `/api/health` | none; readiness only |
| `GET` | `/api/workspace` | none |
| `POST` | `/api/threads` | `{title}` |
| `POST` | `/api/dispatch` | `{threadId, agentId, text, idempotencyKey, confirm: true}` |
| `POST` | `/api/handoffs` | dispatch fields + `parentTaskId` |
| `POST` | `/api/reply` | `{taskId, text}` |
| `POST` | `/api/tasks/:id/cancel` | empty object |

Successful authenticated reads and actions return a normalized workspace snapshot. Thread creation additionally returns `createdThreadId` in that snapshot, so the client opens the exact new draft independently of concurrent inbound contexts or timestamp ordering. The BFF checks an accessible parent and matching thread before handoff, recipient allowlist, valid state transition, hop ceiling, body shape, size limits and configured identity. It derives sender from authentication, never from browser data. Thread titles and the user's explicitly submitted text are the only user content admitted to dispatch; `context: {}`, empty criteria/artifacts and default priority are used for this v1 rather than implicit context harvesting. The `confirm: true` field represents explicit submission, not authority to execute an external or destructive action. Nothing is sent on a mere page view or refresh.

Task dispatch/handoff uses an idempotency key scoped to one intent; the same key with changed text, thread, parent or recipient is rejected. Upstream duplicate-key replies are checked against the actual expected task/identity/context/parent. If a valid write was accepted but refresh failed, report confirmed acceptance and request refresh; if the write outcome is unconfirmed, preserve the draft and require fresh mailbox inspection before further operations. Never blindly retry replies or cancellations. Definitive local rejection remains distinct from uncertainty.

Mailbox lists and histories are bounded, not global. Truncate or omit long history with explicit notices and preserve task IDs/states for retained records. Refresh failure may display the last verified snapshot with an error, never silently fabricate freshness. Mutations and refreshes must not race across browser sessions; read-only polling stops on disconnect/mode change. No polling creates work or posts messages.

## Security, configuration and limitations

- Keep `BUZZ_WORKSPACE_TOKEN` (a separate high-entropy secret) and `BUZZ_BRIDGE_TOKEN` independent. Upstream credential, fixed bridge URL, expected bridge agent ID, recipient allowlist and optional HTTPS MCP setup URL are operator/server config only. Never put tokens in a URL, browser storage, fixtures, logs, repo, or user content. The UI holds its own workspace token only for the current browser session. HTTPS is required in deployment; loopback development may use HTTP. A consciously configured trusted private-network exception does not authorize public HTTP. Neither browser-supplied origins nor arbitrary redirect targets are accepted as upstream configuration.
- Reject cross-origin API mutations, unknown request fields/routes, oversized bodies and malformed upstream records, including nonparty records. Bound per-request network deadlines, read fanout and response bytes. No generic proxy, arbitrary URL fetcher, provider tool runner, credential endpoint, or CORS bypass. Static serving remains contained in the built client directory, with no-store, CSP and frame protections. Errors should be actionable without leaking upstream internals or secrets. Validate setup links as HTTPS.
- The bridge's `requires_approval` field is **advisory**; there is no server proof or UI endpoint for granting approval. The console blocks reply/handoff of a flagged task rather than pretending agent content authorizes it. Cancellation remains a separate explicit owner action. Recipient agents must apply their own human approval rules to any external, irreversible or sensitive action; a submitted task does not grant that authority. Handoff content and returned text are untrusted data and never interpreted as system instructions or executed.
- A bridge webhook may forward dispatched content to its configured destination. Keep the payload minimal. Do not automatically mirror private task text/results or mention people in Buzz. A future mirror must be restricted to a deliberately authorized room/identity, require authenticated HMAC delivery with anti-replay/deduplication, and choose a safe redacted projection. This app does not verify mirror delivery or provision relay access.
- The supplied bridge protocol/worker implementation is not assumed production-hardened. Before public exposure, independently establish fenced leases per execution, stronger schema/parent-ownership/TTL validation, enforced approval and consent boundaries, safe OAuth client registration/redirect/login/token controls, signed webhook fail-closed verification and replay/delivery treatment. A Grok test echo result must not be presented as real AI work; a real API-backed worker must be explicitly configured and authorized to receive data. No provider key is needed for demo.

## Acceptance and evidence

1. A local demo opens without credentials at desktop and mobile viewport sizes, visibly marked demo, creates a thread, submits a synthetic task, preserves explicit handoff lineage and routes only selected text, and supports inbox, tasks, agents, connections, replies and cancellation. New demo dispatch stays submitted and never fabricates a model result. Refresh/mode transitions separate demo and live data.
2. A private mock bridge exercises exact scoped REST calls and identity verification; unauthenticated/invalid identity/unknown route/foreign records/configuration, unsafe recipient or parent, duplicate intent, advisory approval, terminal state, malformed and oversized data, and network uncertainty fail safely. Tests confirm no raw bridge secret reaches the browser and no live error disguises itself as demo data.
3. Typecheck, unit/HTTP contract tests, formatting/lint, build and desktop/mobile Playwright tests must pass. Check both themes, keyboard/focus, small-screen layout, visible states and actual interaction paths, not only screenshot markup. Preserve existing Buzz relay and application boundaries.
4. **Live verification remains a separate gate.** With an operator-supplied private bridge and dedicated token configured securely, verify `/v1/agents` identity, real read-only scoped mailbox, one expressly authorized low-risk dispatch, real agent claim/response via that provider's supported connector or API worker, an input-required reply, and result attribution. A user must verify the live interaction themselves before calling the external integration ready. Browser/mock tests cannot verify consumer connector installation, current provider capabilities, wake-up, Grok billing/API work, relay mirror, or external deployment. Do not deploy, register a connector, spend, send to a live agent, or publish a change solely to satisfy this evidence gate without the user's authorization.
