// Fixed server-side REST adapter for the agent-handoff bridge's v1 protocol.
// No generic tool/API proxy and no browser-visible bridge credential.
export class ApiError extends Error {
  constructor(status, message, mutationOutcome) {
    super(message);
    this.status = status;
    this.mutationOutcome = mutationOutcome;
  }
}
export class BridgeAuthError extends ApiError {
  constructor() {
    super(503, "The bridge did not accept the delegated credential.");
  }
}
class BridgeLimitError extends ApiError {
  constructor() {
    super(503, "The bridge response exceeded the mailbox size limit.");
  }
}
export const LIST_LIMIT = 50;
export const ACTIVE = new Set(["submitted", "working", "input_required"]);
const STATUSES = new Set([
  ...ACTIVE,
  "completed",
  "failed",
  "canceled",
  "expired",
]);
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_BRIDGE_BYTES = 1024 * 1024;
const MAX_LIST_BYTES = 2 * MAX_BRIDGE_BYTES;
const HISTORY_LIMIT = 100;
export class DetailBudget {
  remaining = 2 * MAX_BRIDGE_BYTES;
  get exhausted() {
    return this.remaining <= 0;
  }
  stop() {
    this.remaining = 0;
  }
  consume(bytes) {
    if (bytes > this.remaining) {
      this.stop();
      return false;
    }
    this.remaining -= bytes;
    return true;
  }
}
function hasControl(value) {
  return [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });
}
export function safeTaskId(id) {
  return typeof id === "string" && TASK_ID.test(id);
}
export function safeContextId(id) {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 256 &&
    !hasControl(id)
  );
}
function setupMcpUrl(env) {
  const value = env.BUZZ_BRIDGE_MCP_URL;
  if (typeof value !== "string" || value.length > 2000 || /[?#\s]/.test(value))
    return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !url.pathname.endsWith("/mcp")
    )
      return undefined;
    const decoded = decodeURIComponent(url.href);
    if (
      [env.BUZZ_BRIDGE_TOKEN, env.BUZZ_WORKSPACE_TOKEN].some(
        (token) =>
          typeof token === "string" &&
          token.length &&
          (url.href.includes(token) || decoded.includes(token)),
      )
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
export function readBridgeConfig(env) {
  const agentId = env.BUZZ_BRIDGE_AGENT_ID,
    token = env.BUZZ_BRIDGE_TOKEN;
  if (
    typeof agentId !== "string" ||
    !AGENT_ID.test(agentId) ||
    typeof token !== "string" ||
    !/^[!-~]{16,4096}$/.test(token)
  )
    return null;
  let base;
  try {
    base = new URL(env.BUZZ_BRIDGE_URL);
    if (
      !["https:", "http:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      return null;
    if (
      base.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) &&
      env.BUZZ_BRIDGE_ALLOW_HTTP !== "1"
    )
      return null;
    if (!base.pathname.endsWith("/")) base.pathname += "/";
  } catch {
    return null;
  }
  const allowed = new Set(
    (env.BUZZ_ALLOWED_AGENTS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => AGENT_ID.test(id) && id !== agentId),
  );
  return { base, token, agentId, allowed, setupUrl: setupMcpUrl(env) };
}
function bridgeUnavailable(
  message = "The handoff bridge is unavailable. Check its configuration and try refreshing.",
) {
  return new ApiError(503, message);
}
function mutationUnconfirmed(
  message = "The bridge operation is unconfirmed. Refresh the mailbox before retrying.",
) {
  return new ApiError(503, message, "unconfirmed");
}
async function readBridgeJson(
  response,
  { maxBytes = MAX_BRIDGE_BYTES, budget } = {},
) {
  const length = Number(response.headers.get("content-length"));
  if (length > maxBytes) {
    await response.body?.cancel();
    throw new BridgeLimitError();
  }
  if (budget && length > budget.remaining) {
    budget.stop();
    await response.body?.cancel();
    throw new BridgeLimitError();
  }
  if (!response.body)
    throw bridgeUnavailable("The handoff bridge did not return valid JSON.");
  let count = 0;
  const chunks = [];
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if ((budget && !budget.consume(value.byteLength)) || count > maxBytes) {
        await reader.cancel();
        throw new BridgeLimitError();
      }
      chunks.push(value);
    }
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks, count),
      ),
    );
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw bridgeUnavailable("The handoff bridge did not return valid JSON.");
  } finally {
    reader.releaseLock();
  }
}
function timestamp(value) {
  return typeof value === "string" &&
    value.length < 80 &&
    Number.isFinite(Date.parse(value))
    ? value
    : null;
}
function recordText(value, max) {
  return typeof value === "string" && value.length <= max ? value : null;
}
function directoryAgent(raw) {
  if (
    !raw ||
    typeof raw !== "object" ||
    typeof raw.id !== "string" ||
    !AGENT_ID.test(raw.id)
  )
    return null;
  return {
    id: raw.id,
    name: recordText(raw.display_name, 300) || raw.id,
    kind: recordText(raw.kind, 100) ?? "",
    description: recordText(raw.description, 2500) ?? "",
    capabilities: Array.isArray(raw.capabilities)
      ? raw.capabilities
          .filter((value) => typeof value === "string" && value.length <= 150)
          .slice(0, 40)
      : [],
  };
}
// Keep only authenticated-party records and explicit fields. Preserve raw
// event positions at the retained-history boundary for mutation verification.
function normalizeRecord(raw, self) {
  if (
    !raw ||
    typeof raw !== "object" ||
    ![raw.from_agent, raw.to_agent].includes(self)
  )
    return null;
  if (
    !safeTaskId(raw.id) ||
    !safeContextId(raw.context_id) ||
    typeof raw.from_agent !== "string" ||
    typeof raw.to_agent !== "string" ||
    !AGENT_ID.test(raw.from_agent) ||
    !AGENT_ID.test(raw.to_agent) ||
    raw.from_agent === raw.to_agent ||
    !STATUSES.has(raw.status) ||
    !timestamp(raw.created_at) ||
    !timestamp(raw.updated_at) ||
    recordText(raw.title, 600) === null ||
    recordText(raw.task, 200000) === null ||
    (raw.parent_id != null && !safeTaskId(raw.parent_id))
  ) {
    throw bridgeUnavailable(
      "The handoff bridge returned a malformed mailbox record.",
    );
  }
  const events = Array.isArray(raw.history) ? raw.history : [];
  const start = Math.max(0, events.length - HISTORY_LIMIT);
  const history = [];
  for (let i = start; i < events.length; i++) {
    const event = events[i];
    if (
      !event ||
      !["system", raw.from_agent, raw.to_agent].includes(event.actor) ||
      !timestamp(event.created_at) ||
      recordText(event.kind, 100) === null ||
      recordText(event.message, 8000) === null
    )
      continue;
    history.push({
      index: i,
      actor: event.actor,
      kind: event.kind,
      message: event.message,
      created_at: event.created_at,
    });
  }
  return {
    id: raw.id,
    context_id: raw.context_id,
    parent_id: raw.parent_id ?? null,
    from_agent: raw.from_agent,
    to_agent: raw.to_agent,
    title: raw.title,
    task: raw.task,
    status: raw.status,
    hop: Number.isInteger(raw.hop) && raw.hop >= 0 ? raw.hop : null,
    requires_approval: raw.requires_approval === true,
    claimed_by: [raw.from_agent, raw.to_agent].includes(raw.claimed_by)
      ? raw.claimed_by
      : null,
    result: recordText(raw.result, 200000),
    error: recordText(raw.error, 8000),
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    history,
    historyLastIndex: events.length - 1,
    historyTruncated: history.length !== events.length,
  };
}
export class Bridge {
  constructor(config, deadline = AbortSignal.timeout(12000)) {
    if (!config)
      throw bridgeUnavailable(
        "Configure the server-side handoff bridge connection before using live mode.",
      );
    this.config = config;
    this.deadline = deadline;
    this.directory = null;
    this.listTruncated = false;
  }
  async #request(path, body, options = {}) {
    const method = body === undefined ? "GET" : "POST";
    const url = new URL(path, this.config.base);
    let response;
    const unavailable = () =>
      method === "POST" ? mutationUnconfirmed() : bridgeUnavailable();
    try {
      response = await fetch(url, {
        method,
        redirect: "error",
        signal: AbortSignal.any([this.deadline, AbortSignal.timeout(5000)]),
        headers: {
          authorization: `Bearer ${this.config.token}`,
          accept: "application/json",
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw unavailable();
    }
    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        /* do not expose upstream error */
      }
      if (response.status === 401) throw new BridgeAuthError();
      if (response.status === 403 || response.status === 404) {
        if (method === "GET")
          throw new ApiError(404, "The requested handoff is not accessible.");
        throw new ApiError(403, "The bridge denied the requested operation.");
      }
      if (response.status === 409)
        throw new ApiError(
          409,
          "The bridge rejected the operation in its current state. Refresh the mailbox.",
        );
      if (response.status === 400 || response.status === 413)
        throw new ApiError(400, "The bridge rejected the request.");
      if (response.status === 429)
        throw new ApiError(
          429,
          "The bridge is rate-limiting requests. Refresh later.",
        );
      throw unavailable();
    }
    try {
      return await readBridgeJson(response, options);
    } catch (error) {
      if (method === "POST") throw mutationUnconfirmed();
      throw error;
    }
  }
  async connect() {
    const raw = await this.#request("v1/agents");
    if (
      !raw ||
      raw.you_are !== this.config.agentId ||
      !Array.isArray(raw.agents)
    )
      throw bridgeUnavailable(
        "The delegated bridge identity could not be verified.",
      );
    const directory = new Map();
    for (const entry of raw.agents) {
      const agent = directoryAgent(entry);
      if (!agent) continue;
      if (directory.has(agent.id))
        throw bridgeUnavailable("The delegated bridge directory is ambiguous.");
      directory.set(agent.id, agent);
    }
    if (!directory.has(this.config.agentId))
      throw bridgeUnavailable(
        "The delegated bridge identity is not registered.",
      );
    this.directory = directory;
    return directory;
  }
  get identity() {
    return this.config.agentId;
  }
  get setupUrl() {
    return this.config.setupUrl;
  }
  canSendTo(agent) {
    return (
      agent !== this.identity &&
      this.config.allowed.has(agent) &&
      this.directory?.has(agent)
    );
  }
  requireRecipient(agent) {
    if (typeof agent !== "string" || !this.canSendTo(agent))
      throw new ApiError(
        403,
        "This agent is not an allowed recipient of the delegated workspace.",
      );
  }
  async list() {
    // The bridge has no summary/pagination cursor. If raw records exceed the
    // fixed list cap, fetch a smaller newest window instead of retaining a
    // massive response; projection reports this partial history.
    let limit = LIST_LIMIT,
      raw;
    for (;;) {
      try {
        raw = await this.#request(
          `v1/handoffs?box=all&limit=${limit}`,
          undefined,
          { maxBytes: MAX_LIST_BYTES },
        );
        break;
      } catch (error) {
        if (!(error instanceof BridgeLimitError) || limit === 1) throw error;
        limit = Math.max(1, Math.floor(limit / 2));
      }
    }
    this.listTruncated = limit < LIST_LIMIT;
    if (!Array.isArray(raw?.handoffs))
      throw bridgeUnavailable(
        "The handoff bridge returned an invalid mailbox.",
      );
    if (raw.handoffs.length > limit)
      throw bridgeUnavailable(
        "The handoff bridge returned an unexpectedly large mailbox.",
      );
    const records = [],
      ids = new Set();
    for (const item of raw.handoffs) {
      const row = normalizeRecord(item, this.identity);
      if (!row) continue;
      if (ids.has(row.id))
        throw bridgeUnavailable(
          "The handoff bridge returned duplicate mailbox records.",
        );
      ids.add(row.id);
      records.push(row);
    }
    return records;
  }
  async get(id, budget) {
    if (!safeTaskId(id))
      throw new ApiError(404, "The requested handoff is not accessible.");
    const raw = await this.#request(
      `v1/handoffs/${encodeURIComponent(id)}`,
      undefined,
      { budget },
    );
    const row = normalizeRecord(raw, this.identity);
    if (!row || row.id !== id)
      throw new ApiError(404, "The requested handoff is not accessible.");
    // Detail reads are the mutation preflight and must contain authoritative
    // history so a repeated message cannot be mistaken for a newly appended one.
    if (!Array.isArray(raw.history))
      throw bridgeUnavailable(
        "The bridge returned an incomplete handoff history. Refresh before sending.",
      );
    return row;
  }
  async create(payload) {
    const raw = await this.#request("v1/handoffs", payload),
      row = this.#mutationRecord(raw);
    if (
      !row ||
      row.from_agent !== this.identity ||
      row.to_agent !== payload.to_agent ||
      row.context_id !== payload.context_id ||
      row.parent_id !== (payload.parent_id ?? null) ||
      row.title !== payload.title ||
      row.task !== payload.task
    )
      throw new ApiError(
        409,
        "The bridge returned a different handoff for this request. Refresh before retrying; use a new key only for a new task.",
        "unconfirmed",
      );
    return row;
  }
  requireWritable(row, { approval = false } = {}) {
    const other =
      row.from_agent === this.identity ? row.to_agent : row.from_agent;
    this.requireRecipient(other);
    if (!ACTIVE.has(row.status))
      throw new ApiError(409, "This handoff is already terminal.");
    if (approval && row.requires_approval)
      throw new ApiError(
        409,
        "This handoff carries an advisory approval flag. This workspace cannot verify or grant agent approval.",
      );
  }
  async reply(row, text) {
    this.requireWritable(row, { approval: true });
    const raw = await this.#request(
      `v1/handoffs/${encodeURIComponent(row.id)}/message`,
      { message: text },
    );
    const result = this.#mutationRecord(raw);
    this.#verifyMutation(row, result);
    if (
      !result.history.some(
        (event) =>
          event.index > row.historyLastIndex &&
          event.kind === "message" &&
          event.actor === this.identity &&
          event.message === text,
      )
    )
      throw mutationUnconfirmed(
        "The bridge message is unconfirmed. Refresh the mailbox before retrying.",
      );
    return result;
  }
  async cancel(row) {
    this.requireWritable(row);
    const raw = await this.#request(
      `v1/handoffs/${encodeURIComponent(row.id)}/cancel`,
      { reason: "Canceled by workspace owner" },
    );
    const result = this.#mutationRecord(raw);
    this.#verifyMutation(row, result);
    if (result.status !== "canceled")
      throw mutationUnconfirmed(
        "The cancellation could not be confirmed. Refresh the mailbox.",
      );
    return result;
  }
  #mutationRecord(raw) {
    try {
      return normalizeRecord(raw, this.identity);
    } catch {
      throw mutationUnconfirmed();
    }
  }
  #verifyMutation(before, after) {
    if (
      !after ||
      after.id !== before.id ||
      after.context_id !== before.context_id ||
      after.from_agent !== before.from_agent ||
      after.to_agent !== before.to_agent
    )
      throw mutationUnconfirmed();
  }
}
