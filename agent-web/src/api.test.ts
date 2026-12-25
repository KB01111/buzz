import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemoApi, createLiveApi, WorkspaceApiError } from "./api.ts";
test("demo stays synthetic and new dispatches do not fabricate replies", async () => {
  const api = createDemoApi();
  let snapshot = await api.getSnapshot();
  assert.equal(snapshot.mode, "demo");
  assert.ok(snapshot.agents.every((a) => a.availability === "demo"));
  snapshot = await api.createThread({ title: "Test conversation" });
  const thread = snapshot.threads.find((t) => t.title === "Test conversation");
  assert.ok(thread);
  const input = {
    threadId: thread.id,
    agentId: "chatgpt",
    text: "Hello",
    idempotencyKey: "intent-1",
  };
  snapshot = await api.dispatch(input);
  const created = snapshot.tasks.find((t) => t.threadId === thread.id);
  assert.equal(created?.status, "submitted");
  assert.equal(created?.response, undefined);
  assert.deepEqual(
    snapshot.threads
      .find((t) => t.id === thread.id)
      ?.messages.map((m) => m.text),
    ["Hello"],
  );
  assert.equal((await api.dispatch(input)).tasks.length, snapshot.tasks.length);
  await assert.rejects(() =>
    api.dispatch({ ...input, agentId: "muse", text: "Different" }),
  );
});
test("handoff sends only explicit selected text and rejects cross-thread parent", async () => {
  const api = createDemoApi(),
    first = await api.createThread({ title: "First" });
  const thread = first.threads.find((t) => t.title === "First");
  assert.ok(thread);
  const sent = await api.dispatch({
    threadId: thread.id,
    agentId: "chatgpt",
    text: "Private context",
    idempotencyKey: "first",
  });
  const parent = sent.tasks.find((t) => t.threadId === thread.id);
  assert.ok(parent);
  const next = await api.handoff({
    threadId: thread.id,
    agentId: "muse",
    text: "Only this sentence",
    parentTaskId: parent.id,
    idempotencyKey: "second",
  });
  const child = next.tasks.find((t) => t.parentTaskId === parent.id);
  assert.equal(child?.request, "Only this sentence");
  assert.equal(child?.source, "handoff");
  const other = (await api.createThread({ title: "Elsewhere" })).threads.find(
    (t) => t.title === "Elsewhere",
  );
  assert.ok(other);
  await assert.rejects(() =>
    api.handoff({
      threadId: other.id,
      agentId: "muse",
      text: "No leakage",
      parentTaskId: parent.id,
      idempotencyKey: "third",
    }),
  );
});
test("demo input-required reply resumes submitted state and cancellation is terminal", async () => {
  const api = createDemoApi();
  const task = (await api.getSnapshot()).tasks.find(
    (t) => t.status === "input_required",
  );
  assert.ok(task);
  const reply = await api.reply({ taskId: task.id, text: "Use the draft." });
  assert.equal(reply.tasks.find((t) => t.id === task.id)?.status, "submitted");
  const canceled = await api.cancelTask(task.id);
  assert.equal(
    canceled.tasks.find((t) => t.id === task.id)?.status,
    "canceled",
  );
  await assert.rejects(() => api.reply({ taskId: task.id, text: "No" }));
});
test("live client authenticates exact routes and marks explicit dispatch, never falls back to demo", async () => {
  const calls: { path: string; init?: RequestInit }[] = [];
  const snapshot = {
    mode: "live",
    agents: [],
    threads: [],
    tasks: [],
    connections: [],
    generatedAt: "2026-01-01T00:00:00Z",
    ownerIdentity: { id: "owner", name: "Owner" },
  };
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ path: String(input), init });
    return new Response(JSON.stringify(snapshot), { status: 200 });
  };
  const api = createLiveApi("owner-secret", fetcher);
  assert.equal((await api.getSnapshot()).mode, "live");
  await api.dispatch({
    threadId: "ctx",
    agentId: "muse",
    text: "selected",
    idempotencyKey: "intent",
  });
  assert.equal(calls[0]?.path, "/api/workspace");
  assert.equal(
    new Headers(calls[0]?.init?.headers).get("Authorization"),
    "Bearer owner-secret",
  );
  assert.equal(calls[1]?.path, "/api/dispatch");
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), {
    threadId: "ctx",
    agentId: "muse",
    text: "selected",
    idempotencyKey: "intent",
    confirm: true,
  });
  await assert.rejects(
    () =>
      createLiveApi(
        "owner-secret",
        async () => new Response(JSON.stringify({ ...snapshot, mode: "demo" })),
      ).getSnapshot(),
    /invalid|mode/i,
  );
  await assert.rejects(
    () =>
      createLiveApi(
        "owner-secret",
        async () =>
          new Response(JSON.stringify({ error: "Bridge unavailable" }), {
            status: 503,
          }),
      ).getSnapshot(),
    /Bridge unavailable/,
  );
});
test("live mutation errors distinguish confirmed-refresh-required from uncertain and safe rejections", async () => {
  const fixtures = [
    {
      status: 503,
      payload: {
        error: "Accepted; refresh before retrying.",
        mutationOutcome: "confirmed",
      },
      code: "accepted_refresh_required",
    },
    {
      status: 503,
      payload: {
        error: "Operation unconfirmed.",
        mutationOutcome: "unconfirmed",
      },
      code: "operation_unconfirmed",
    },
    {
      status: 409,
      payload: { error: "Rejected before sending." },
      code: "request_failed",
    },
    {
      status: 500,
      payload: { error: "Server error." },
      code: "operation_unconfirmed",
    },
  ] as const;
  for (const fixture of fixtures) {
    const api = createLiveApi(
      "owner-secret",
      async () =>
        new Response(JSON.stringify(fixture.payload), {
          status: fixture.status,
        }),
    );
    await assert.rejects(
      () => api.reply({ taskId: "task-id", text: "One deliberate reply." }),
      (error) =>
        error instanceof WorkspaceApiError && error.code === fixture.code,
    );
  }
});
test("browser transport and unreadable success responses keep mutation outcome uncertain", async () => {
  const fail = createLiveApi("owner-secret", async () => {
    throw new TypeError("fetch failed");
  });
  const uncertain = (error: unknown) =>
    error instanceof WorkspaceApiError &&
    error.code === "operation_unconfirmed";
  await assert.rejects(
    () => fail.reply({ taskId: "task-id", text: "Do not blindly resend." }),
    uncertain,
  );
  await assert.rejects(
    () => fail.getSnapshot(),
    (error) =>
      error instanceof WorkspaceApiError && error.code === "request_failed",
  );
  await assert.rejects(
    () =>
      createLiveApi(
        "owner-secret",
        async () => new Response("broken response", { status: 200 }),
      ).cancelTask("task-id"),
    uncertain,
  );
});

test("createThread returns only the explicit created ID, regardless of mailbox order", async () => {
  const thread = (id: string, title: string) => ({
    id,
    title,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    participants: [],
    messages: [],
  });
  const snapshot = {
    mode: "live",
    agents: [],
    tasks: [],
    connections: [],
    generatedAt: "2026-01-01T00:00:00Z",
    ownerIdentity: { id: "owner", name: "Owner" },
    threads: [thread("future", "Incoming"), thread("new", "New draft")],
  };
  const makeApi = (createdThreadId?: string) =>
    createLiveApi(
      "owner-secret",
      async () =>
        new Response(JSON.stringify({ ...snapshot, createdThreadId })),
    );
  assert.equal(
    (await makeApi("new").createThread({ title: "New draft" })).createdThreadId,
    "new",
  );
  for (const id of [undefined, "missing"]) {
    await assert.rejects(
      () => makeApi(id).createThread({ title: "New draft" }),
      (error) =>
        error instanceof WorkspaceApiError &&
        error.code === "operation_unconfirmed",
    );
  }
  const demo = await createDemoApi().createThread({ title: "Synthetic" });
  assert.equal(
    demo.threads.find((t) => t.id === demo.createdThreadId)?.title,
    "Synthetic",
  );
});
