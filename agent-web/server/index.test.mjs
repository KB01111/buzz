import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer as httpServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "./index.mjs";
const OWNER = "owner-test-token-abcdefghijklmnopqrstuvwxyz",
  BRIDGE = "bridge-test-token-abcdefghijklmnopqrstuvwxyz";
const NOW = "2026-01-02T03:04:05.001Z",
  LATER = "2026-01-02T03:05:05.001Z";
const agents = [
  {
    id: "operator",
    display_name: "Operator",
    kind: "service",
    description: "Delegated mailbox",
    capabilities: [],
  },
  {
    id: "chatgpt",
    display_name: "Assistant",
    kind: "mcp",
    description: "Connector agent",
    capabilities: ["handoff"],
  },
  {
    id: "muse",
    display_name: "Muse",
    kind: "mcp",
    description: "Connector agent",
    capabilities: ["handoff"],
  },
  {
    id: "grok",
    display_name: "Grok adapter",
    kind: "a2a",
    description: "Adapter may be inactive",
    capabilities: [],
  },
];
function record(id, overrides = {}) {
  return {
    id,
    context_id: "context-one",
    parent_id: null,
    from_agent: "operator",
    to_agent: "chatgpt",
    title: "Review design",
    task: "Review this public design",
    context: { private: "do-not-project-context" },
    acceptance_criteria: [],
    artifacts: [],
    priority: "normal",
    status: "submitted",
    hop: 0,
    requires_approval: false,
    claimed_by: null,
    lease_until: null,
    result: null,
    error: null,
    created_at: NOW,
    updated_at: NOW,
    history: [
      { actor: "operator", kind: "submitted", message: "", created_at: NOW },
    ],
    ...overrides,
  };
}
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}
function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
async function fixture(t, options = {}) {
  const calls = [],
    records = new Map(
      (options.records ?? []).map((r) => [r.id, structuredClone(r)]),
    ),
    keys = new Map();
  let next = 0,
    identity = options.identity ?? "operator";
  const upstream = httpServer(async (req, res) => {
    const url = new URL(req.url, "http://mock.invalid"),
      data =
        req.method === "POST"
          ? JSON.parse(
              await Array.fromAsync(req).then((chunks) =>
                Buffer.concat(chunks).toString(),
              ),
            )
          : null;
    calls.push({
      method: req.method,
      path: url.pathname,
      query: url.search,
      data,
      auth: req.headers.authorization,
    });
    if (req.headers.authorization !== `Bearer ${BRIDGE}`)
      return send(res, 401, { message: "invalid private key" });
    if (options.handler?.(req, res, url, data, records)) return;
    if (url.pathname === "/v1/agents")
      return send(res, 200, { you_are: identity, agents });
    if (url.pathname === "/v1/handoffs" && req.method === "GET")
      return send(res, 200, {
        handoffs: [...records.values()]
          .slice(0, Number(url.searchParams.get("limit") ?? 50))
          .map(({ history, ...r }) => r),
      });
    if (url.pathname === "/v1/handoffs" && req.method === "POST") {
      if (keys.has(data.idempotency_key))
        return send(res, 200, records.get(keys.get(data.idempotency_key)));
      const r = record(`ho_new_${++next}`, {
        title: data.title,
        task: data.task,
        context_id: data.context_id,
        to_agent: data.to_agent,
        from_agent: identity,
        parent_id: data.parent_id ?? null,
        context: data.context ?? {},
      });
      records.set(r.id, r);
      keys.set(data.idempotency_key, r.id);
      return send(res, 201, r);
    }
    const match = /^\/v1\/handoffs\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname);
    if (!match) return send(res, 404, { message: "secret unsupported path" });
    const r = records.get(match[1]);
    if (!r || ![r.from_agent, r.to_agent].includes(identity))
      return send(res, 403, { message: "private other tenant record" });
    if (req.method === "GET" && !match[2]) return send(res, 200, r);
    if (req.method === "POST" && match[2] === "message") {
      r.history.push({
        actor: identity,
        kind: "message",
        message: data.message,
        created_at: LATER,
      });
      if (r.from_agent === identity && r.status === "input_required")
        r.status = "submitted";
      r.updated_at = LATER;
      return send(res, 200, r);
    }
    if (req.method === "POST" && match[2] === "cancel") {
      r.status = "canceled";
      r.updated_at = LATER;
      return send(res, 200, r);
    }
    return send(res, 404, { message: "unknown operation" });
  });
  const bridgeUrl = await listen(upstream);
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const env = {
    BUZZ_WORKSPACE_TOKEN: OWNER,
    BUZZ_BRIDGE_URL: bridgeUrl,
    BUZZ_BRIDGE_TOKEN: BRIDGE,
    BUZZ_BRIDGE_AGENT_ID: "operator",
    BUZZ_ALLOWED_AGENTS: "chatgpt,muse",
    ...options.env,
  };
  const bff = createServer({
    env,
    ...(options.distDir ? { distDir: options.distDir } : {}),
  });
  const url = await listen(bff);
  t.after(() => new Promise((resolve) => bff.close(resolve)));
  async function request(
    path,
    { method = "GET", body, token = OWNER, origin, headers = {} } = {},
  ) {
    return fetch(url + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(origin ? { origin } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
  }
  async function post(path, body) {
    return request(path, { method: "POST", body, origin: url });
  }
  return {
    request,
    post,
    calls,
    records,
    url,
    setIdentity: (value) => {
      identity = value;
    },
  };
}
test("health is minimal; unauthorized/cross-origin requests never contact the bridge", async (t) => {
  const f = await fixture(t);
  const h = await f.request("/api/health", { token: null });
  assert.equal(h.status, 200);
  assert.deepEqual(await h.json(), { mode: "live", ready: true });
  assert.equal(
    (await f.request("/api/workspace", { token: "bad" })).status,
    401,
  );
  assert.equal(
    (
      await f.request("/api/threads", {
        method: "POST",
        body: { title: "X" },
        origin: "https://evil.example",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await f.request("/api/workspace", {
        headers: { "sec-fetch-site": "cross-site" },
      })
    ).status,
    403,
  );
  assert.equal((await f.request("/api/raw/v1/agents")).status, 404);
  assert.equal(f.calls.length, 0);
});
test("missing configuration and mismatched delegated identity fail closed", async (t) => {
  const missing = await fixture(t, { env: { BUZZ_BRIDGE_TOKEN: "" } });
  assert.deepEqual(await (await missing.request("/api/health")).json(), {
    mode: "live",
    ready: false,
  });
  assert.equal((await missing.request("/api/workspace")).status, 503);
  assert.equal(missing.calls.length, 0);
  const wrong = await fixture(t, { identity: "someone-else" }),
    r = await wrong.request("/api/workspace");
  assert.equal(r.status, 503);
  assert.deepEqual(
    wrong.calls.map((c) => c.path),
    ["/v1/agents"],
  );
  const text = await r.text();
  assert.ok(!text.includes(BRIDGE) && !text.includes("someone-else"));
});
test("workspace groups scoped real tasks and observed history without leaking context/foreign data", async (t) => {
  const f = await fixture(t, {
    records: [
      record("ho_1", {
        status: "completed",
        result: "Actual result",
        updated_at: LATER,
        history: [
          {
            actor: "operator",
            kind: "submitted",
            message: "",
            created_at: NOW,
          },
          {
            actor: "chatgpt",
            kind: "working",
            message: "Actual progress",
            created_at: LATER,
          },
          {
            actor: "chatgpt",
            kind: "completed",
            message: "Actual result excerpt",
            created_at: LATER,
          },
          {
            actor: "unrelated",
            kind: "message",
            message: "foreign history secret",
            created_at: LATER,
          },
        ],
      }),
      record("ho_2", { to_agent: "muse" }),
      record("ho_foreign", {
        from_agent: "stranger",
        to_agent: "grok",
        task: "foreign task secret",
      }),
    ],
  });
  const response = await f.request("/api/workspace");
  assert.equal(response.status, 200);
  const r = await response.json();
  assert.equal(r.mode, "live");
  assert.equal(r.ownerIdentity.id, "operator");
  assert.deepEqual(r.tasks.map((x) => x.id).sort(), ["ho_1", "ho_2"]);
  assert.equal(r.threads.length, 1);
  assert.equal(r.threads[0].id, "context-one");
  assert.equal(
    r.agents.find((x) => x.id === "chatgpt").availability,
    "verified",
  );
  assert.equal(r.agents.find((x) => x.id === "muse").availability, "waiting");
  assert.equal(
    r.agents.find((x) => x.id === "grok").availability,
    "setup_required",
  );
  const s = JSON.stringify(r);
  assert.ok(s.includes("Actual progress") && s.includes("Actual result"));
  const result = r.threads[0].messages.find((m) => m.id === "ho_1:result");
  assert.equal(result?.role, "agent");
  assert.equal(result?.agentId, "chatgpt");
  for (const privateValue of [
    "do-not-project-context",
    "foreign task secret",
    "foreign history secret",
    BRIDGE,
    OWNER,
  ])
    assert.ok(!s.includes(privateValue));
});
test("results from the owner and tied history retain their attribution and order", async (t) => {
  const f = await fixture(t, {
    records: [
      record("ho_incoming", {
        from_agent: "muse",
        to_agent: "operator",
        task: "Review this incoming request",
        status: "completed",
        result: "Owner result",
        history: Array.from({ length: 11 }, (_, i) => ({
          actor: "operator",
          kind: "message",
          message: i === 2 || i === 10 ? `Owner update ${i}` : "",
          created_at: NOW,
        })),
      }),
    ],
  });
  const response = await f.request("/api/workspace");
  assert.equal(response.status, 200);
  const { threads } = await response.json();
  assert.deepEqual(
    threads[0].messages.map(({ text, role, agentId }) => [text, role, agentId]),
    [
      ["Review this incoming request", "agent", "muse"],
      ["Owner update 2", "user", undefined],
      ["Owner update 10", "user", undefined],
      ["Owner result", "user", undefined],
    ],
  );
});
test("thread creation identifies the draft even when another thread sorts first", async (t) => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const f = await fixture(t, {
    records: [
      record("ho_future", {
        context_id: "incoming-context",
        from_agent: "muse",
        to_agent: "operator",
        title: "Incoming future-dated context",
        created_at: future,
        updated_at: future,
      }),
    ],
  });
  const response = await f.post("/api/threads", { title: "My new draft" });
  assert.equal(response.status, 200);
  const { threads, createdThreadId } = await response.json();
  assert.equal(threads[0].id, "incoming-context");
  assert.notEqual(createdThreadId, threads[0].id);
  const draft = threads.find((thread) => thread.id === createdThreadId);
  assert.equal(draft?.title, "My new draft");
  assert.deepEqual(draft.messages, []);
  assert.equal(f.calls.filter((call) => call.method === "POST").length, 0);
});
test("dispatch requires confirmation and allowlisted non-self recipient; durable thread and stable same-intent retry", async (t) => {
  const f = await fixture(t),
    draft = await f.post("/api/threads", { title: "Build a tool" });
  assert.equal(draft.status, 200);
  const { threads, createdThreadId } = await draft.json();
  const thread = threads.find((item) => item.id === createdThreadId);
  assert.equal(thread?.title, "Build a tool");
  const base = {
    threadId: thread.id,
    agentId: "chatgpt",
    text: "Write the requested tool",
    idempotencyKey: "request-123",
    confirm: true,
  };
  assert.equal(
    (await f.post("/api/dispatch", { ...base, confirm: false })).status,
    400,
  );
  for (const agentId of ["grok", "operator", "unknown"])
    assert.equal(
      (await f.post("/api/dispatch", { ...base, agentId })).status,
      403,
    );
  assert.equal(
    (await f.post("/api/dispatch", { ...base, threadId: "unrecognized" }))
      .status,
    404,
  );
  assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
  const sent = await f.post("/api/dispatch", base);
  assert.equal(sent.status, 200);
  const s = await sent.json();
  assert.equal(s.tasks.length, 1);
  assert.equal(s.tasks[0].status, "submitted");
  assert.equal(s.threads[0].id, thread.id);
  const write = f.calls.find((c) => c.method === "POST");
  assert.equal(write.path, "/v1/handoffs");
  assert.equal(write.data.to_agent, "chatgpt");
  assert.equal(write.data.context_id, thread.id);
  assert.equal(write.data.task, base.text);
  assert.equal(write.data.idempotency_key, base.idempotencyKey);
  assert.deepEqual(write.data.context, {});
  assert.ok(!("from_agent" in write.data) && !("hop" in write.data));
  assert.equal((await f.post("/api/dispatch", base)).status, 200);
  assert.equal(f.records.size, 1);
  const conflict = await f.post("/api/dispatch", {
    ...base,
    text: "Different request",
  });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).mutationOutcome, undefined);
  assert.equal(f.records.size, 1);
  const second = await f.post("/api/dispatch", {
    ...base,
    agentId: "muse",
    text: "Separate task",
    idempotencyKey: "request-456",
  });
  assert.equal(second.status, 200);
  const secondWrite = f.calls.filter((c) => c.method === "POST").at(-1);
  assert.equal(secondWrite.data.title, "Workspace task");
  assert.equal(secondWrite.data.task, "Separate task");
  assert.equal(
    (await second.json()).threads.find((t) => t.id === thread.id).title,
    "Build a tool",
  );
  assert.equal((await f.post("/api/dispatch", base)).status, 200);
  assert.equal(f.records.size, 2);
});
test("empty allowlist does not authorize dispatch", async (t) => {
  const f = await fixture(t, {
    env: { BUZZ_ALLOWED_AGENTS: "" },
    records: [record("ho_1")],
  });
  assert.equal(
    (
      await f.post("/api/dispatch", {
        threadId: "context-one",
        agentId: "chatgpt",
        text: "task",
        idempotencyKey: "request-123",
        confirm: true,
      })
    ).status,
    403,
  );
  assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
});
test("handoff checks parent visibility, context, recipient and advisory approval", async (t) => {
  const f = await fixture(t, {
    records: [
      record("ho_parent"),
      record("ho_approval", { requires_approval: true }),
      record("ho_other", { context_id: "context-two" }),
      record("ho_foreign", { from_agent: "stranger", to_agent: "grok" }),
    ],
  });
  const base = {
    threadId: "context-one",
    agentId: "muse",
    text: "Independent review",
    parentTaskId: "ho_parent",
    idempotencyKey: "child-123",
    confirm: true,
  };
  assert.equal(
    (await f.post("/api/handoffs", { ...base, parentTaskId: "ho_foreign" }))
      .status,
    404,
  );
  assert.equal(
    (await f.post("/api/handoffs", { ...base, parentTaskId: "ho_other" }))
      .status,
    409,
  );
  assert.equal(
    (await f.post("/api/handoffs", { ...base, agentId: "chatgpt" })).status,
    409,
  );
  assert.equal(
    (await f.post("/api/handoffs", { ...base, parentTaskId: "ho_approval" }))
      .status,
    409,
  );
  assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
  const r = await f.post("/api/handoffs", base);
  assert.equal(r.status, 200);
  const task = (await r.json()).tasks.find(
    (x) => x.parentTaskId === "ho_parent",
  );
  assert.ok(task);
  assert.equal(task.source, "handoff");
  assert.equal(task.threadId, "context-one");
  const write = f.calls.filter((c) => c.method === "POST").at(-1);
  assert.equal(write.data.title, "Workspace handoff");
  assert.equal(write.data.task, base.text);
  assert.deepEqual(write.data.context, {});
});
test("reply/cancel only involved allowlisted nonterminal tasks and return actual states", async (t) => {
  const f = await fixture(t, {
    records: [
      record("ho_waiting", { status: "input_required" }),
      record("ho_incoming", {
        from_agent: "muse",
        to_agent: "operator",
        status: "working",
      }),
      record("ho_done", { status: "completed" }),
      record("ho_grok", { to_agent: "grok" }),
      record("ho_foreign", { from_agent: "stranger", to_agent: "grok" }),
    ],
  });
  for (const [taskId, status] of [
    ["ho_foreign", 404],
    ["ho_done", 409],
    ["ho_grok", 403],
  ])
    assert.equal(
      (await f.post("/api/reply", { taskId, text: "bad" })).status,
      status,
    );
  const r = await f.post("/api/reply", {
    taskId: "ho_waiting",
    text: "Requested input",
  });
  assert.equal(r.status, 200);
  assert.equal(
    (await r.json()).tasks.find((x) => x.id === "ho_waiting").status,
    "submitted",
  );
  const inbound = await f.post("/api/reply", {
    taskId: "ho_incoming",
    text: "Operator response",
  });
  assert.equal(inbound.status, 200);
  assert.equal(
    (await inbound.json()).tasks.find((x) => x.id === "ho_incoming").status,
    "working",
  );
  const c = await f.post("/api/tasks/ho_waiting/cancel", {});
  assert.equal(c.status, 200);
  assert.equal(
    (await c.json()).tasks.find((x) => x.id === "ho_waiting").status,
    "canceled",
  );
  assert.equal((await f.post("/api/tasks/ho_waiting/cancel", {})).status, 409);
  assert.equal((await f.post("/api/tasks/ho_foreign/cancel", {})).status, 404);
  assert.ok(
    f.calls.every(
      (c) => !c.path.includes("/complete") && !c.path.includes("/claim"),
    ),
  );
});
test("bridge redirects not followed, raw upstream errors not exposed", async (t) => {
  let leaked = 0;
  const sink = httpServer((_req, res) => {
    leaked++;
    res.end("bad");
  });
  const sinkUrl = await listen(sink);
  t.after(() => new Promise((resolve) => sink.close(resolve)));
  const redirect = await fixture(t, {
    handler: (_req, res, url) => {
      if (url.pathname !== "/v1/agents") return false;
      res.writeHead(302, { location: sinkUrl });
      res.end();
      return true;
    },
  });
  assert.equal((await redirect.request("/api/workspace")).status, 503);
  assert.equal(leaked, 0);
  const error = await fixture(t, {
    handler: (_req, res, url) => {
      if (url.pathname !== "/v1/agents") return false;
      send(res, 503, { message: "upstream-secret-error" });
      return true;
    },
  });
  const r = await error.request("/api/workspace");
  assert.equal(r.status, 503);
  assert.ok(!(await r.text()).includes("upstream-secret-error"));
});
test("production static serves only dist assets, no API fallback", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "buzz-web-static-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "index.html"), "<html>workspace</html>");
  await writeFile(join(dir, "assets", "app.js"), "console.log(1)");
  const f = await fixture(t, { distDir: dir });
  assert.equal(
    await (await f.request("/threads", { token: null })).text(),
    "<html>workspace</html>",
  );
  const asset = await f.request("/assets/app.js", { token: null });
  assert.equal(asset.status, 200);
  assert.ok(asset.headers.get("content-type").includes("javascript"));
  assert.equal((await f.request("/api/no-such-route")).status, 404);
  assert.equal(
    (await f.request("/assets/nope.js", { token: null })).status,
    404,
  );
});
test("only explicit credential-free HTTPS MCP setup URL projected", async (t) => {
  const valid = "https://handoff.example.org/team/mcp",
    f = await fixture(t, { env: { BUZZ_BRIDGE_MCP_URL: valid } }),
    snap = await (await f.request("/api/workspace")).json();
  for (const kind of ["bridge", "dot", "muse"])
    assert.equal(snap.connections.find((x) => x.kind === kind).setupUrl, valid);
  assert.equal(
    snap.connections.find((x) => x.kind === "grok").setupUrl,
    undefined,
  );
  for (const bad of [
    "http://handoff.example.org/mcp",
    "https://user:pass@handoff.example.org/mcp",
    "https://handoff.example.org/mcp?secret=1",
    "https://handoff.example.org/mcp#fragment",
    "https://handoff.example.org/other",
  ]) {
    const invalid = await fixture(t, { env: { BUZZ_BRIDGE_MCP_URL: bad } });
    assert.ok(
      (
        await (await invalid.request("/api/workspace")).json()
      ).connections.every((x) => x.setupUrl === undefined),
    );
  }
});
test("server credentials redacted even if upstream echoes them; dispatch never sends them", async (t) => {
  const f = await fixture(t, {
    records: [
      record("ho_secret", {
        task: `Unexpected echo: ${BRIDGE}`,
        title: `Unexpected owner access echo: ${OWNER}`,
        history: [
          {
            actor: "chatgpt",
            kind: "working",
            message: `echo ${BRIDGE}`,
            created_at: NOW,
          },
        ],
      }),
    ],
  });
  const r = await f.request("/api/workspace");
  assert.equal(r.status, 200);
  const s = await r.text();
  assert.ok(
    !s.includes(BRIDGE) &&
      !s.includes(OWNER) &&
      s.includes("[redacted configured credential]"),
  );
  assert.equal(
    (
      await f.post("/api/dispatch", {
        threadId: "context-one",
        agentId: "chatgpt",
        text: `Oops ${OWNER}`,
        idempotencyKey: "request-secret",
        confirm: true,
      })
    ).status,
    400,
  );
  assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
});
test("successful HTTP reply without newly appended message is unconfirmed", async (t) => {
  const row = record("ho_old", {
    status: "working",
    history: [
      {
        actor: "operator",
        kind: "message",
        message: "Same reply text",
        created_at: NOW,
      },
    ],
  });
  const f = await fixture(t, {
    records: [row],
    handler: (req, res, url) => {
      if (req.method !== "POST" || !url.pathname.endsWith("/message"))
        return false;
      send(res, 200, row);
      return true;
    },
  });
  const r = await f.post("/api/reply", {
    taskId: "ho_old",
    text: "Same reply text",
  });
  assert.equal(r.status, 503);
  const problem = await r.json();
  assert.match(problem.error, /unconfirmed/i);
  assert.equal(problem.mutationOutcome, "unconfirmed");
  assert.equal(f.calls.filter((c) => c.path.endsWith("/message")).length, 1);
});
test("auth loss reading history fails closed instead of exposing stale record", async (t) => {
  const f = await fixture(t, {
    records: [record("ho_secret", { task: "private record" })],
    handler: (_req, res, url) => {
      if (url.pathname !== "/v1/handoffs/ho_secret") return false;
      send(res, 401, { message: "upstream-secret-error" });
      return true;
    },
  });
  const r = await f.request("/api/workspace");
  assert.equal(r.status, 503);
  assert.ok(!(await r.text()).includes("private record"));
});
test("accepted reply with lost/malformed response explicitly unconfirmed; never auto resend", async (t) => {
  const f = await fixture(t, {
    records: [record("ho_reply", { status: "working" })],
    handler: (req, res, url, data, records) => {
      if (req.method !== "POST" || !url.pathname.endsWith("/message"))
        return false;
      records.get("ho_reply").history.push({
        actor: "operator",
        kind: "message",
        message: data.message,
        created_at: LATER,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{malformed");
      return true;
    },
  });
  const r = await f.post("/api/reply", {
    taskId: "ho_reply",
    text: "One actual reply",
  });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).mutationOutcome, "unconfirmed");
  assert.equal(f.calls.filter((c) => c.path.endsWith("/message")).length, 1);
  const refreshed = await (await f.request("/api/workspace")).json();
  assert.equal(
    refreshed.threads[0].messages.filter((m) => m.text === "One actual reply")
      .length,
    1,
  );
});
test("confirmed cancellation followed by failed mailbox refresh is confirmed not retryable", async (t) => {
  let accepted = false;
  const f = await fixture(t, {
    records: [record("ho_cancel", { status: "working" })],
    handler: (req, res, url, _data, records) => {
      if (req.method === "POST" && url.pathname.endsWith("/cancel")) {
        const row = records.get("ho_cancel");
        row.status = "canceled";
        row.updated_at = LATER;
        accepted = true;
        send(res, 200, row);
        return true;
      }
      if (accepted && url.pathname === "/v1/agents") {
        send(res, 503, { message: "offline" });
        return true;
      }
      return false;
    },
  });
  const r = await f.post("/api/tasks/ho_cancel/cancel", {});
  assert.equal(r.status, 503);
  assert.equal((await r.json()).mutationOutcome, "confirmed");
  assert.equal(f.records.get("ho_cancel").status, "canceled");
  assert.equal(f.calls.filter((c) => c.path.endsWith("/cancel")).length, 1);
});
test("definitive preflight and bridge conflicts don't mark mutation outcomes", async (t) => {
  const f = await fixture(t, {
    records: [record("ho_1", { status: "working" })],
    handler: (req, res, url) => {
      if (req.method === "POST" && url.pathname.endsWith("/message")) {
        send(res, 409, { message: "state conflict" });
        return true;
      }
      return false;
    },
  });
  let r = await f.post("/api/dispatch", {
    threadId: "context-one",
    agentId: "chatgpt",
    text: "X",
    idempotencyKey: "key",
    confirm: false,
  });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).mutationOutcome, undefined);
  r = await f.post("/api/reply", { taskId: "ho_1", text: "X" });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).mutationOutcome, undefined);
});
test("large mailbox detail fan-out/content bounded with task IDs/status and partial notice", async (t) => {
  const records = Array.from({ length: 12 }, (_, i) =>
    record(`ho_big_${i}`, {
      status: i % 2 ? "completed" : "working",
      result: i % 2 ? "Result" : "",
      history: Array.from({ length: 250 }, (_, j) => ({
        actor: "chatgpt",
        kind: "working",
        message: `event ${j} ${"a".repeat(2400)}`,
        created_at: LATER,
      })),
    }),
  );
  const f = await fixture(t, { records }),
    r = await f.request("/api/workspace");
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.ok(Buffer.byteLength(body) <= 2 * 1024 * 1024);
  const snap = JSON.parse(body);
  assert.equal(snap.tasks.length, 12);
  for (const row of records)
    assert.equal(
      snap.tasks.find((task) => task.id === row.id).status,
      row.status,
    );
  assert.match(snap.notice, /partial|truncat|omit|limit/i);
  assert.ok(
    f.calls.filter((c) => c.path.startsWith("/v1/handoffs/")).length <
      records.length,
    "shared detail budget stops scheduling",
  );
  assert.ok(snap.threads[0].messages.length < 300);
});
test("reply ack retains original history index at cap boundary", async (t) => {
  const history = Array.from({ length: 120 }, (_, i) => ({
    actor: "operator",
    kind: "message",
    message: i === 119 ? "repeat this" : "prior",
    created_at: NOW,
  }));
  const f = await fixture(t, {
    records: [record("ho_history", { status: "working", history })],
  });
  const r = await f.post("/api/reply", {
    taskId: "ho_history",
    text: "repeat this",
  });
  assert.equal(r.status, 200);
  const snap = await r.json();
  assert.ok(snap.threads[0].messages.some((m) => m.text === "repeat this"));
  assert.match(snap.notice, /partial|truncat|omit|limit/i);
  assert.equal(f.records.get("ho_history").history.length, 121);
});
test("missing authoritative preflight history cannot confirm a later reply", async (t) => {
  const r = record("ho_no_history", { status: "working" });
  const f = await fixture(t, {
    records: [r],
    handler: (req, res, url) => {
      if (req.method !== "GET" || url.pathname !== "/v1/handoffs/ho_no_history")
        return false;
      const { history, ...summary } = r;
      assert.ok(history);
      send(res, 200, summary);
      return true;
    },
  });
  const result = await f.post("/api/reply", {
    taskId: "ho_no_history",
    text: "A new reply",
  });
  assert.equal(result.status, 503);
  assert.equal((await result.json()).mutationOutcome, undefined);
  assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
});
test("oversized raw list retries a smaller newest window with explicit partial notice", async (t) => {
  const records = Array.from({ length: 50 }, (_, i) =>
    record(`ho_list_${i}`, { context: { private: "x".repeat(50000) } }),
  );
  const f = await fixture(t, { records }),
    response = await f.request("/api/workspace");
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(Buffer.byteLength(body) <= 2 * 1024 * 1024);
  const snap = JSON.parse(body);
  assert.equal(snap.tasks.length, 25);
  assert.match(snap.notice, /partial/i);
  assert.ok(
    f.calls.some(
      (c) => c.path === "/v1/handoffs" && c.query.includes("limit=25"),
    ),
  );
});
