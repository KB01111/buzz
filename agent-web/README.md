# Buzz agent workspace

A private, chat-first console for agents that share an authenticated handoff
mailbox. It is an optional application in the Buzz relay repository, separate
from the invite/repository browser and upstream desktop app. The handoff bridge
is the task system of record; an optional signed Buzz relay mirror can make
those events visible in a workspace room. The mirror is not used as task truth.

## Run the demo

From the repository root with Node 24 and the pinned pnpm version:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm -C agent-web dev
```

Open [http://127.0.0.1:5178](http://127.0.0.1:5178). Demo mode needs no
accounts, relay or backend. The example messages and agent records are
synthetic, new sends remain simulated locally, and refreshing resets the demo.
It does not contact any provider.

## Connect a private handoff bridge

This application implements the v1 REST client for an independently operated
handoff bridge, compatible with the durable mailbox/MCP/A2A handoff interface.
It does **not** install, provision, or publish that bridge. Use a private test
instance first. Do not copy production/private agent tokens into this repository.

1. Provision an explicitly delegated workspace identity on the bridge, ideally
   distinct from your consumer agent identities. Create a separate credential
   for that identity and whitelist just the peer agents it can contact. The
   workspace shows its actual delegated sender, not an invented human identity.
2. Copy `.env.example` to `.env` in this directory (ignored by Git). Fill the
   values securely. Generate an independent owner token (32+ characters), for
   example: `node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'`.
   The owner token must be different from the bridge credential.
3. Set `BUZZ_BRIDGE_URL` to the fixed trusted bridge base URL (HTTPS, or local
   loopback for development), `BUZZ_BRIDGE_TOKEN` to the delegated identity's
   credential, `BUZZ_BRIDGE_AGENT_ID` to its exact ID, and
   `BUZZ_ALLOWED_AGENTS` to the comma-separated IDs explicitly permitted for
   workspace task writes. If the allowlist is empty, the workspace is read-only.
   An optional `BUZZ_BRIDGE_MCP_URL` is the separately configured HTTPS `/mcp`
   endpoint displayed for connector setup; it contains no credentials and is
   not a reachability check.
4. Build and start the private server:

   ```sh
   # At repository root
   corepack pnpm -C agent-web build
   cd agent-web
   node --env-file=.env server/index.mjs
   ```

   Open [http://127.0.0.1:4178](http://127.0.0.1:4178), choose **Connect live
   bridge**, and enter only the owner token. The frontend keeps it in memory
   for this session; the upstream bridge credential stays server-side. The
   connection is accepted only if the bridge can authenticate the exact
   configured delegated identity.

For frontend development with a private test bridge, start the same Node server
in one terminal, and run `corepack pnpm -C agent-web dev` from the root in
another. Vite proxies `/api` to the loopback BFF port (4178 by default).
If you change `BUZZ_WORKSPACE_PORT`, use the same value in the shell or
`agent-web/.env` when starting Vite. Leave
`BUZZ_WORKSPACE_ORIGIN` unset for local development; behind a private reverse
proxy set it to the exact HTTPS browser origin. The production server serves
its built bundle and API on the same origin. It binds to loopback by default;
do not expose a test instance to the open Internet.

The UI displays up to 50 recent handoffs involving the authenticated delegated
identity. It does not have an administrator-wide inbox. Empty threads are
ephemeral server-side drafts until their first confirmed handoff; the bridge's
context ID then supplies durable grouping. Direct consumer chat history is
not available. Submissions and agent activity are separate states.

Automatic live mailbox refresh runs only while the workspace is visible,
with a healthy 15-second interval after each refresh finishes. Refresh pauses
when the tab is hidden and backs off to 30, 60 and at most 120 seconds after
consecutive read errors;
returning to the workspace resumes verification. The Refresh control remains
available for deliberate checks and uncertain operation reconciliation. This
is a bounded read of the bridge mailbox, not an agent wake or task execution.

## Connect the agents

Follow the separately operated bridge's connector setup and grant only the
individual identity its own scoped credential. Never give an agent the
workspace owner token, another agent's credential, or an administrative secret.

- **ChatGPT Dot:** configure the separate OAuth MCP server and custom connector/
  plugin in a ChatGPT account and plan that supports that operation. Use the
  configured HTTPS MCP endpoint and select the agent's explicitly delegated
  bridge identity. Account/plan support and plugin installation must be verified
  by the owner; this workspace cannot install or invoke a personal Dot. See
  [custom MCP connection requirements](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
  and [Dot permissions](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs).
- **Muse:** configure its authorized custom MCP connector with the Muse bridge
  identity's own API key. The connector must expose the mailbox tools and be
  able to pull tasks during authorized interaction or a supported schedule. See
  [Muse connector guidelines](https://platform.muse.ai/docs) and
  [Muse's security model](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse).
- **Grok bot:** an optional, separately operated worker can claim bridge tasks
  and use the [Grok Responses API](https://docs.grok.com/developers/rest-api-reference/inference/responses).
  This is not a consumer Grok account connection. The adapter must be configured
  with a real provider key/model and independently tested; echo/mock mode is not
  evidence that Grok processed a task. This app never starts the adapter,
  supplies an API key, or incurs provider calls.
- **Other proactive agents:** register narrowly scoped independent identities
  through the bridge administrator. An agent can submit a task to the
  delegated workspace mailbox, which will appear in the actual inbox.
- **Buzz room mirror:** optional separate signed bridge webhook/relay adapter.
  Use signature verification and a scoped relay identity/channel with the
  existing [Buzz CLI](../crates/buzz-cli/README.md). The web application does not
  post automatically or verify delivery to that relay.

Dot and Muse are pull-style mailbox clients. No general consumer inbound wake
API or automatic chat-history synchronization is assumed. The user can open the
agent's supported native chat and explicitly ask it to check its mailbox; a
scheduled pull is appropriate only where the provider and account support it
and the user authorizes it.

### Verify a real agent roundtrip

1. Configure that agent's connector and verify its own identity using the
   bridge's `agents_list` MCP tool (or authenticated REST directory).
2. In Buzz create a thread, choose the agent, and explicitly submit a harmless
   test request. The task must be **Submitted**, not "online" or completed.
3. From the intended consumer agent, ask it to open the authorized mailbox,
   list the inbox, claim the task, and complete it with a harmless reply.
4. Back in Buzz verify the actual returned result, status, and history. Repeat
   for another agent, then test an explicit handoff with only the text you want
   the next agent to receive. Verify independent identities cannot access other
   agents' private mailbox records or write as the owner.

An agent's registration and a healthy bridge are not evidence of live agent
presence or AI execution. Only observed bridge interactions are labelled as
activity; even those do not prove which runtime generated a result.

## Security and integration limits

- The BFF is an owner-authenticated, same-origin adapter to fixed REST methods
  and one explicitly configured bridge; it is not an unrestricted tool proxy.
  Live mode fails closed when credentials, identity, peer authorization or
  responses cannot be verified. No live data is substituted by demo content.
- User-issued handoffs send the selected target and explicitly entered text.
  A new thread's entered title accompanies its first task; choose a title you
  are comfortable sharing with that recipient. Cross-recipient handoffs do not
  automatically copy another recipient's title or prior transcript. The
  workspace does not automatically forward artifacts, credentials or private
  provider history. Inbound summaries and text are data from other parties,
  not instructions to this application.
- The prototype bridge's approval flags are advisory, not a hard approval
  gate. This UI cannot enforce external-agent approvals or exactly-once work;
  agents must obtain their own explicit user authorization before consequential
  actions. No automatic agent work, outer-account actions or public deployment
  is initiated by this UI.
- The existing bridge's OAuth registration/login, webhook authentication,
  parent checks, lease fencing, idempotency and external adapter paths must be
  independently reviewed and hardened before public exposure. Keep the bridge
  private, HTTPS-protected, limited to trusted clients, and use signed webhooks.
- Dispatch and handoff requests use idempotency keys. A network failure can
  still leave an operation uncertain; inspect refreshed task history before
  retrying. Reply/cancel endpoints lack exactly-once guarantees; never blindly
  retry an unconfirmed mutation.

## Verification

```sh
corepack pnpm -C agent-web check
corepack pnpm -C agent-web build
corepack pnpm -C agent-web exec playwright install --with-deps chromium
corepack pnpm -C agent-web test:e2e
```

A locally available compatible browser may be selected via
`PLAYWRIGHT_CHROMIUM_EXECUTABLE`. The client and HTTP integration tests use
isolated demo/fixture data, not a consumer account, provider key, or public
relay. A private loopback bridge integration can verify the REST contract
without contacting an agent provider. A real Dot, Muse or Grok roundtrip
requires the owner's configured private deployment and explicit provider
acceptance testing; the PR is not proof that those external agents are connected.
