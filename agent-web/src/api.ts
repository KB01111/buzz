import type {
  AgentInfo,
  ConnectionInfo,
  DispatchInput,
  Message,
  Task,
  TaskStatus,
  Thread,
  WorkspaceApi,
  WorkspaceSnapshot,
} from "./contracts.ts";

const OWNER = { id: "demo-owner", name: "Demo owner" };
const TERMINAL = new Set<TaskStatus>([
  "completed",
  "failed",
  "canceled",
  "expired",
]);
const AVAILABILITY = new Set([
  "demo",
  "setup_required",
  "waiting",
  "verified",
  "unavailable",
]);
const TASK_STATUS = new Set([
  "submitted",
  "working",
  "input_required",
  "completed",
  "failed",
  "canceled",
  "expired",
]);
const AGENT_KINDS = new Set(["dot", "muse", "grok", "custom"]);
const CONNECTION_KINDS = new Set(["bridge", "relay", ...AGENT_KINDS]);
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

function requiredText(value: string, label: string, max = 64_000): string {
  const clean = value.trim();
  if (!clean || clean.length > max)
    throw new Error(
      `${label} is required and must be at most ${max} characters.`,
    );
  return clean;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function strings(value: Record<string, unknown>, ...keys: string[]): boolean {
  return keys.every((key) => typeof value[key] === "string");
}
function optionalStrings(
  value: Record<string, unknown>,
  ...keys: string[]
): boolean {
  return keys.every(
    (key) => value[key] === undefined || typeof value[key] === "string",
  );
}
function stringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}
function validAgent(v: unknown): boolean {
  return (
    record(v) &&
    strings(v, "id", "name", "kind", "description", "availability") &&
    AGENT_KINDS.has(String(v.kind)) &&
    AVAILABILITY.has(String(v.availability)) &&
    stringArray(v.capabilities) &&
    (v.lastSeenAt === null || typeof v.lastSeenAt === "string")
  );
}
function validMessage(v: unknown): boolean {
  return (
    record(v) &&
    strings(v, "id", "threadId", "role", "text", "createdAt") &&
    ["user", "agent", "system"].includes(String(v.role)) &&
    optionalStrings(v, "agentId", "taskId")
  );
}
function validThread(v: unknown): boolean {
  return (
    record(v) &&
    strings(v, "id", "title", "createdAt", "updatedAt") &&
    stringArray(v.participants) &&
    Array.isArray(v.messages) &&
    v.messages.every(validMessage)
  );
}
function validTask(v: unknown): boolean {
  return (
    record(v) &&
    strings(
      v,
      "id",
      "threadId",
      "agentId",
      "fromAgentId",
      "createdAt",
      "updatedAt",
      "status",
      "request",
      "source",
    ) &&
    TASK_STATUS.has(String(v.status)) &&
    ["dispatch", "handoff", "proactive"].includes(String(v.source)) &&
    optionalStrings(v, "response", "parentTaskId", "failure")
  );
}
function validConnection(v: unknown): boolean {
  return (
    record(v) &&
    strings(v, "id", "label", "kind", "state", "detail") &&
    CONNECTION_KINDS.has(String(v.kind)) &&
    AVAILABILITY.has(String(v.state)) &&
    optionalStrings(v, "agentId", "setupUrl", "lastCheckedAt")
  );
}
function parseLiveSnapshot(v: unknown): WorkspaceSnapshot {
  if (
    !record(v) ||
    v.mode !== "live" ||
    typeof v.generatedAt !== "string" ||
    !Array.isArray(v.agents) ||
    !v.agents.every(validAgent) ||
    !Array.isArray(v.threads) ||
    !v.threads.every(validThread) ||
    !Array.isArray(v.tasks) ||
    !v.tasks.every(validTask) ||
    !Array.isArray(v.connections) ||
    !v.connections.every(validConnection) ||
    (v.ownerIdentity !== null &&
      (!record(v.ownerIdentity) || !strings(v.ownerIdentity, "id", "name"))) ||
    !optionalStrings(v, "notice")
  )
    throw new Error(
      "Invalid live workspace response. No demo data was substituted.",
    );
  return v as unknown as WorkspaceSnapshot;
}

export type WorkspaceErrorCode =
  | "accepted_refresh_required"
  | "operation_unconfirmed"
  | "request_failed";
/** Distinguish a definite rejection from an uncertain or confirmed write. */
export class WorkspaceApiError extends Error {
  readonly code: WorkspaceErrorCode;
  constructor(message: string, code: WorkspaceErrorCode) {
    super(message);
    this.name = "WorkspaceApiError";
    this.code = code;
  }
}

/** Owner token is kept in this closure only. Upstream credentials are server-side. */
export function createLiveApi(
  ownerToken: string,
  fetcher: typeof fetch = globalThis.fetch,
): WorkspaceApi {
  const token = requiredText(ownerToken, "Owner token", 4096);
  async function request(
    path: string,
    body?: unknown,
  ): Promise<WorkspaceSnapshot> {
    const mutation = body !== undefined;
    const uncertain = () =>
      new WorkspaceApiError(
        "The workspace operation is unconfirmed. Refresh the mailbox before deciding what to do next.",
        "operation_unconfirmed",
      );
    let response: Response;
    try {
      response = await fetcher(path, {
        method: mutation ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(mutation ? { "Content-Type": "application/json" } : {}),
        },
        body: mutation ? JSON.stringify(body) : undefined,
        credentials: "same-origin",
        cache: "no-store",
        // Mutation preflight plus post-write refresh can each consume a bridge deadline.
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (mutation) throw uncertain();
      throw new WorkspaceApiError(
        "Could not contact the private workspace. Check the connection and refresh.",
        "request_failed",
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (mutation) throw uncertain();
      throw new WorkspaceApiError(
        `Workspace returned an unreadable response (${response.status}).`,
        "request_failed",
      );
    }
    if (!response.ok) {
      const reason =
        record(payload) && typeof payload.error === "string"
          ? payload.error
          : `Workspace unavailable (${response.status}).`;
      const outcome = record(payload) ? payload.mutationOutcome : undefined;
      const code: WorkspaceErrorCode = !mutation
        ? "request_failed"
        : outcome === "confirmed"
          ? "accepted_refresh_required"
          : outcome === "unconfirmed" || response.status >= 500
            ? "operation_unconfirmed"
            : "request_failed";
      throw new WorkspaceApiError(reason, code);
    }
    try {
      return parseLiveSnapshot(payload);
    } catch (error) {
      if (mutation) throw uncertain();
      throw new WorkspaceApiError(
        error instanceof Error
          ? error.message
          : "Invalid live workspace response.",
        "request_failed",
      );
    }
  }
  return {
    getSnapshot: () => request("/api/workspace"),
    async createThread(input) {
      const snapshot = await request("/api/threads", input);
      const createdThreadId =
        "createdThreadId" in snapshot ? snapshot.createdThreadId : undefined;
      if (
        typeof createdThreadId !== "string" ||
        !snapshot.threads.some((thread) => thread.id === createdThreadId)
      )
        throw new WorkspaceApiError(
          "The created thread could not be identified. Refresh the mailbox before trying again.",
          "operation_unconfirmed",
        );
      return { ...snapshot, createdThreadId };
    },
    dispatch: (input) => request("/api/dispatch", { ...input, confirm: true }),
    handoff: (input) => request("/api/handoffs", { ...input, confirm: true }),
    reply: (input) => request("/api/reply", input),
    cancelTask: (taskId) =>
      request(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {}),
  };
}

function demoSnapshot(): WorkspaceSnapshot {
  const date = now();
  const agents: AgentInfo[] = [
    {
      id: "chatgpt",
      name: "ChatGPT Dot",
      kind: "dot",
      description: "Personal agent · pull via authorized MCP",
      availability: "demo",
      capabilities: ["Chat", "Handoffs"],
      lastSeenAt: null,
    },
    {
      id: "muse",
      name: "Muse",
      kind: "muse",
      description: "Research and proactive tasks · pull connector",
      availability: "demo",
      capabilities: ["Research", "Handoffs"],
      lastSeenAt: null,
    },
    {
      id: "grok",
      name: "Grok bot",
      kind: "grok",
      description: "Optional xAI API worker, not a consumer account",
      availability: "demo",
      capabilities: ["Analysis", "Handoffs"],
      lastSeenAt: null,
    },
    {
      id: "reviewer",
      name: "Proactive reviewer",
      kind: "custom",
      description: "Example scoped mailbox agent",
      availability: "demo",
      capabilities: ["Review", "Updates"],
      lastSeenAt: null,
    },
  ];
  const tasks: Task[] = [
    {
      id: "demo-task-1",
      threadId: "demo-thread-1",
      fromAgentId: OWNER.id,
      agentId: "chatgpt",
      createdAt: date,
      updatedAt: date,
      status: "completed",
      request: "What should I focus on this morning?",
      response:
        "Demo response: review the open decisions and pick one meaningful next step.",
      source: "dispatch",
    },
    {
      id: "demo-task-2",
      threadId: "demo-thread-2",
      fromAgentId: OWNER.id,
      agentId: "muse",
      createdAt: date,
      updatedAt: date,
      status: "input_required",
      request: "Prepare a compact research brief.",
      source: "dispatch",
    },
    {
      id: "demo-task-3",
      threadId: "demo-thread-3",
      fromAgentId: "reviewer",
      agentId: OWNER.id,
      createdAt: date,
      updatedAt: date,
      status: "submitted",
      request: "Demo proactive update: one decision is waiting for your input.",
      source: "proactive",
    },
  ];
  const threads: Thread[] = [
    {
      id: "demo-thread-1",
      title: "Morning briefing",
      createdAt: date,
      updatedAt: date,
      participants: ["chatgpt"],
      messages: [
        {
          id: "demo-message-1",
          threadId: "demo-thread-1",
          role: "user",
          text: tasks[0].request,
          createdAt: date,
          taskId: tasks[0].id,
        },
        {
          id: "demo-message-2",
          threadId: "demo-thread-1",
          role: "agent",
          agentId: "chatgpt",
          text: tasks[0].response ?? "",
          createdAt: date,
          taskId: tasks[0].id,
        },
      ],
    },
    {
      id: "demo-thread-2",
      title: "Research brief",
      createdAt: date,
      updatedAt: date,
      participants: ["muse"],
      messages: [
        {
          id: "demo-message-3",
          threadId: "demo-thread-2",
          role: "user",
          text: tasks[1].request,
          createdAt: date,
          taskId: tasks[1].id,
        },
        {
          id: "demo-message-4",
          threadId: "demo-thread-2",
          role: "agent",
          agentId: "muse",
          text: "Demo question: should this cover the current project or the wider market?",
          createdAt: date,
          taskId: tasks[1].id,
        },
      ],
    },
    {
      id: "demo-thread-3",
      title: "Proactive review",
      createdAt: date,
      updatedAt: date,
      participants: ["reviewer"],
      messages: [
        {
          id: "demo-message-5",
          threadId: "demo-thread-3",
          role: "agent",
          agentId: "reviewer",
          text: tasks[2].request,
          createdAt: date,
          taskId: tasks[2].id,
        },
      ],
    },
  ];
  const connections: ConnectionInfo[] = [
    {
      id: "bridge",
      label: "Handoff bridge",
      kind: "bridge",
      state: "demo",
      detail:
        "No external bridge is connected in demo mode. Configure the private bridge URL and delegated credentials on the server for live use.",
    },
    {
      id: "relay",
      label: "Buzz relay mirror",
      kind: "relay",
      state: "demo",
      detail:
        "The optional signed relay mirror is separate from task state. This demo does not connect to a relay.",
    },
    ...agents.map(
      (a): ConnectionInfo => ({
        id: `connection-${a.id}`,
        agentId: a.id,
        label: a.name,
        kind: a.kind,
        state: "demo",
        detail: a.description,
      }),
    ),
  ];
  return {
    mode: "demo",
    ownerIdentity: OWNER,
    agents,
    threads,
    tasks,
    connections,
    generatedAt: date,
    notice:
      "This is a local, synthetic demo. New requests are not sent, no agent is online, and changes reset when you refresh.",
  };
}

/** Local synthetic workspace. Never invokes fetch or uses browser storage. */
export function createDemoApi(): WorkspaceApi {
  const snapshot = demoSnapshot();
  const intents = new Map<string, string>();
  function output(): WorkspaceSnapshot {
    snapshot.generatedAt = now();
    return structuredClone(snapshot);
  }
  function threadById(threadId: string): Thread {
    const thread = snapshot.threads.find((t) => t.id === threadId);
    if (!thread) throw new Error("Thread not found.");
    return thread;
  }
  function taskById(taskId: string): Task {
    const task = snapshot.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error("Task not found.");
    return task;
  }
  function append(
    thread: Thread,
    text: string,
    taskId?: string,
    role: Message["role"] = "user",
  ): void {
    const timestamp = now();
    thread.messages.push({
      id: id(),
      threadId: thread.id,
      role,
      text,
      createdAt: timestamp,
      ...(taskId ? { taskId } : {}),
    });
    thread.updatedAt = timestamp;
  }
  function submit(
    input: DispatchInput,
    parentTaskId?: string,
  ): WorkspaceSnapshot {
    const thread = threadById(input.threadId);
    if (!snapshot.agents.some((a) => a.id === input.agentId))
      throw new Error("Select an available demo agent.");
    const text = requiredText(input.text, "Message");
    const key = requiredText(input.idempotencyKey, "Idempotency key", 128);
    if (parentTaskId && taskById(parentTaskId).threadId !== thread.id)
      throw new Error("Parent task does not belong to this thread.");
    const signature = JSON.stringify([
      thread.id,
      input.agentId,
      text,
      parentTaskId,
    ]);
    const prior = intents.get(key);
    if (prior !== undefined) {
      if (prior !== signature)
        throw new Error(
          "Idempotency key already used for a different request.",
        );
      return output();
    }
    const timestamp = now();
    const task: Task = {
      id: id(),
      threadId: thread.id,
      agentId: input.agentId,
      fromAgentId: OWNER.id,
      createdAt: timestamp,
      updatedAt: timestamp,
      status: "submitted",
      request: text,
      source: parentTaskId ? "handoff" : "dispatch",
      ...(parentTaskId ? { parentTaskId } : {}),
    };
    snapshot.tasks.push(task);
    if (!thread.participants.includes(input.agentId))
      thread.participants.push(input.agentId);
    append(thread, text, task.id);
    intents.set(key, signature);
    return output();
  }
  return {
    async getSnapshot() {
      return output();
    },
    async createThread({ title }) {
      const timestamp = now(),
        createdThreadId = id();
      snapshot.threads.unshift({
        id: createdThreadId,
        title: requiredText(title, "Title", 120),
        createdAt: timestamp,
        updatedAt: timestamp,
        participants: [],
        messages: [],
      });
      return { ...output(), createdThreadId };
    },
    async dispatch(input) {
      return submit(input);
    },
    async handoff(input) {
      return submit(input, input.parentTaskId);
    },
    async reply({ taskId, text }) {
      const task = taskById(taskId);
      if (TERMINAL.has(task.status))
        throw new Error("This task is already closed.");
      append(threadById(task.threadId), requiredText(text, "Reply"), task.id);
      if (task.status === "input_required" && task.fromAgentId === OWNER.id)
        task.status = "submitted";
      task.updatedAt = now();
      return output();
    },
    async cancelTask(taskId) {
      const task = taskById(taskId);
      if (TERMINAL.has(task.status))
        throw new Error("This task is already closed.");
      task.status = "canceled";
      task.updatedAt = now();
      append(
        threadById(task.threadId),
        "Canceled locally (demo).",
        task.id,
        "system",
      );
      return output();
    },
  };
}
