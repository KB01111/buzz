import {
  ApiError,
  BridgeAuthError,
  DetailBudget,
  LIST_LIMIT,
} from "./bridge.mjs";
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_AGENTS = 100;

function sortTime(a, b) {
  return Date.parse(a) - Date.parse(b);
}
function kindOf(agent) {
  const id = agent.id.toLowerCase(),
    kind = agent.kind.toLowerCase();
  if (["chatgpt", "dot"].includes(id) || kind === "dot") return "dot";
  if (id === "muse" || kind === "muse") return "muse";
  if (id === "grok" || kind === "grok") return "grok";
  return "custom";
}
function message(id, threadId, role, text, createdAt, taskId, agentId) {
  return {
    id,
    threadId,
    role,
    ...(agentId ? { agentId } : {}),
    text,
    createdAt,
    taskId,
  };
}
function cost(value) {
  return Buffer.byteLength(JSON.stringify(value));
}
/** Budget actual JSON string bytes, including escapes and duplicate fields. */
function clipper(limit, onTruncate) {
  let remaining = limit;
  return (value, maxBytes, weight = 1) => {
    if (!value) return "";
    const allowance = Math.min(maxBytes, Math.floor(remaining / weight));
    if (cost(value) <= allowance) {
      remaining -= cost(value) * weight;
      return value;
    }
    onTruncate();
    const suffix = "… [truncated]";
    if (allowance < cost(suffix)) return "";
    let low = 0,
      high = Math.min(value.length, allowance);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (cost(value.slice(0, mid) + suffix) <= allowance) low = mid;
      else high = mid - 1;
    }
    // Avoid ending a displayed excerpt on an unpaired UTF-16 high surrogate.
    if (
      low > 0 &&
      value.charCodeAt(low - 1) >= 0xd800 &&
      value.charCodeAt(low - 1) <= 0xdbff
    )
      low--;
    const clipped = value.slice(0, low) + suffix;
    remaining -= cost(clipped) * weight;
    return clipped;
  };
}
function seenActivity(records, identity) {
  const seen = new Map();
  function note(id, at) {
    if (id === identity || id === "system") return;
    if (!seen.has(id) || sortTime(seen.get(id), at) < 0) seen.set(id, at);
  }
  for (const r of records) {
    note(r.from_agent, r.created_at);
    if (
      ["working", "input_required", "completed", "failed"].includes(r.status) &&
      r.claimed_by === r.to_agent
    )
      note(r.to_agent, r.updated_at);
    for (const e of r.history) note(e.actor, e.created_at);
  }
  return seen;
}
function buildProjection(
  bridge,
  records,
  drafts,
  { partial = false, compact = false } = {},
) {
  const identity = bridge.identity,
    owner = bridge.directory.get(identity),
    seen = seenActivity(records, identity);
  let truncated = compact || records.some((r) => r.historyTruncated);
  const mark = () => {
    truncated = true;
  };
  // Keep participants and allowed agents ahead of merely registered choices.
  const involved = new Set(records.flatMap((r) => [r.from_agent, r.to_agent]));
  const candidates = [...bridge.directory.values()].filter(
    (agent) => agent.id !== identity,
  );
  candidates.sort(
    (a, b) =>
      Number(involved.has(b.id)) - Number(involved.has(a.id)) ||
      Number(!!bridge.canSendTo(b.id)) - Number(!!bridge.canSendTo(a.id)),
  );
  if (candidates.length > MAX_AGENTS) mark();
  const agentClip = clipper(compact ? 24 * 1024 : 128 * 1024, mark);
  const agents = candidates.slice(0, MAX_AGENTS).map((agent) => {
    const lastSeenAt = seen.get(agent.id) ?? null,
      allowed = bridge.canSendTo(agent.id);
    if (agent.capabilities.length > 10) mark();
    return {
      id: agent.id,
      name: agentClip(agent.name, 300) || agent.id,
      kind: kindOf(agent),
      description: agentClip(agent.description, compact ? 80 : 500),
      capabilities: agent.capabilities
        .slice(0, compact ? 2 : 10)
        .map((cap) => agentClip(cap, 100))
        .filter(Boolean),
      availability: !allowed
        ? "setup_required"
        : lastSeenAt
          ? "verified"
          : "waiting",
      lastSeenAt,
    };
  });

  const threadsById = new Map(),
    tasks = [];
  const totalTextBudget = compact ? 128 * 1024 : 768 * 1024;
  const perRecord = Math.min(
    64 * 1024,
    Math.floor(totalTextBudget / Math.max(1, records.length)),
  );
  for (const row of [...records].sort(
    (a, b) => sortTime(a.created_at, b.created_at) || a.id.localeCompare(b.id),
  )) {
    let thread = threadsById.get(row.context_id);
    const clip = clipper(perRecord, mark);
    if (!thread) {
      thread = {
        id: row.context_id,
        title: clip(row.title, 300) || "Workspace thread",
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        participants: [],
        messages: [],
      };
      threadsById.set(thread.id, thread);
    }
    if (sortTime(thread.updatedAt, row.updated_at) < 0)
      thread.updatedAt = row.updated_at;
    for (const id of [row.from_agent, row.to_agent])
      if (!thread.participants.includes(id)) thread.participants.push(id);
    // Each request/result appears both in the task and in its thread; charge
    // twice. Every returned task retains identity, state and timestamps even
    // when long content must be excerpted.
    const request =
      clip(
        row.task,
        Math.min(compact ? 800 : 8000, Math.floor(perRecord / 5)),
        2,
      ) || "[Content omitted by mailbox limit]";
    const response =
      row.status === "completed" && row.result
        ? clip(
            row.result,
            Math.min(compact ? 500 : 12000, Math.floor(perRecord / 4)),
            2,
          ) || "[Content omitted by mailbox limit]"
        : undefined;
    const failure =
      row.status === "failed" && row.error
        ? clip(
            row.error,
            Math.min(compact ? 300 : 2000, Math.floor(perRecord / 4)),
            2,
          ) || "[Content omitted by mailbox limit]"
        : undefined;
    const messages = [
      message(
        `${row.id}:request`,
        row.context_id,
        row.from_agent === identity ? "user" : "agent",
        request,
        row.created_at,
        row.id,
        row.from_agent === identity ? undefined : row.from_agent,
      ),
    ];
    const useful = row.history.filter(
      (e) =>
        e.message &&
        [
          "message",
          "working",
          "input_required",
          "canceled",
          "expired",
        ].includes(e.kind),
    );
    if (useful.length > (compact ? 0 : 20)) mark();
    for (const e of compact ? [] : useful.slice(-20)) {
      const excerpt = clip(e.message, 2000);
      if (!excerpt) continue;
      const role =
        e.actor === "system" || ["canceled", "expired"].includes(e.kind)
          ? "system"
          : e.actor === identity
            ? "user"
            : "agent";
      messages.push(
        message(
          `${row.id}:event:${e.index}`,
          row.context_id,
          role,
          excerpt,
          e.created_at,
          row.id,
          role === "agent" ? e.actor : undefined,
        ),
      );
    }
    if (response)
      messages.push(
        message(
          `${row.id}:result`,
          row.context_id,
          row.to_agent === identity ? "user" : "agent",
          response,
          row.updated_at,
          row.id,
          row.to_agent === identity ? undefined : row.to_agent,
        ),
      );
    if (failure)
      messages.push(
        message(
          `${row.id}:error`,
          row.context_id,
          "system",
          failure,
          row.updated_at,
          row.id,
        ),
      );
    thread.messages.push(...messages);
    // A reply in working state changes history but need not update task state timestamp.
    for (const e of row.history)
      if (sortTime(thread.updatedAt, e.created_at) < 0)
        thread.updatedAt = e.created_at;
    tasks.push({
      id: row.id,
      threadId: row.context_id,
      agentId: row.to_agent,
      fromAgentId: row.from_agent,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      status: row.status,
      request,
      ...(response ? { response } : {}),
      ...(failure ? { failure } : {}),
      source: row.parent_id
        ? "handoff"
        : row.from_agent === identity
          ? "dispatch"
          : "proactive",
      ...(row.parent_id ? { parentTaskId: row.parent_id } : {}),
    });
  }
  for (const d of drafts.values())
    if (!threadsById.has(d.id))
      threadsById.set(d.id, { ...d, participants: [], messages: [] });
  const threads = [...threadsById.values()].sort((a, b) =>
    sortTime(b.updatedAt, a.updatedAt),
  );
  // Stable sorting keeps requests and recorded history in order for ties.
  for (const thread of threads)
    thread.messages.sort((a, b) => sortTime(a.createdAt, b.createdAt));
  tasks.sort((a, b) => sortTime(b.createdAt, a.createdAt));
  const generatedAt = new Date().toISOString();
  const connections = [
    {
      id: "bridge",
      label: "Handoff bridge",
      kind: "bridge",
      state: "verified",
      lastCheckedAt: generatedAt,
      ...(bridge.setupUrl ? { setupUrl: bridge.setupUrl } : {}),
      detail:
        "Authenticated delegated mailbox observed. This is not agent runtime/online verification.",
    },
    {
      id: "relay",
      label: "Buzz relay mirror",
      kind: "relay",
      state: "setup_required",
      detail:
        "No relay posting or mirror delivery is verified by this web app.",
    },
    ...agents.map((agent) => ({
      id: `agent:${agent.id}`,
      agentId: agent.id,
      label: agent.name,
      kind: agent.kind,
      state: agent.availability,
      lastCheckedAt: generatedAt,
      ...(bridge.setupUrl && ["dot", "muse"].includes(agent.kind)
        ? { setupUrl: bridge.setupUrl }
        : {}),
      detail:
        agent.availability === "setup_required"
          ? "Not enabled for workspace dispatch. Configure the server recipient allowlist."
          : agent.availability === "verified"
            ? "Activity observed in the bridge mailbox, not proof of AI execution or current presence."
            : "Registered with the bridge; no activity observed in this mailbox.",
    })),
  ];
  let notice = `Showing up to ${LIST_LIMIT} recent handoffs involving the delegated identity, not a global agent inbox. Agent cards indicate bridge activity only; a registered adapter may be inactive. Explicitly submitted text may be delivered by the bridge’s configured webhooks. Approval flags are advisory, not a web approval mechanism. Empty threads are local to this server until their first confirmed handoff.`;
  if (partial)
    notice +=
      " This mailbox is partial because some recent records or histories could not be refreshed within the read limits; available task summaries reflect the observed bridge list.";
  if (truncated)
    notice +=
      " Long content, history or directory entries were truncated or omitted to fit mailbox limits; returned task IDs and states are preserved.";
  return {
    mode: "live",
    agents,
    threads,
    tasks,
    connections,
    generatedAt,
    ownerIdentity: { id: identity, name: owner.name },
    notice,
  };
}
export function projectWorkspace(bridge, records, drafts, options = {}) {
  const projected = buildProjection(bridge, records, drafts, options);
  if (Buffer.byteLength(JSON.stringify(projected)) <= MAX_SNAPSHOT_BYTES)
    return projected;
  // Metadata may be larger than usual. Preserve task IDs/status but omit
  // detailed history rather than emitting an oversized live response.
  const compact = buildProjection(bridge, records, drafts, {
    ...options,
    compact: true,
  });
  if (Buffer.byteLength(JSON.stringify(compact)) > MAX_SNAPSHOT_BYTES)
    throw new ApiError(
      503,
      "The mailbox metadata exceeds the workspace size limit.",
    );
  return compact;
}
/** Bounded concurrent history reads: no global inbox or unbounded fan-out. */
export async function collectRecords(bridge, confirmed) {
  const records = await bridge.list(),
    budget = new DetailBudget();
  const detailed = [...records];
  let partial = bridge.listTruncated,
    next = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, records.length) }, async () => {
      for (;;) {
        if (budget.exhausted) {
          partial = true;
          return;
        }
        const i = next++;
        if (i >= records.length) return;
        const row = records[i];
        try {
          detailed[i] = await bridge.get(row.id, budget);
        } catch (error) {
          if (error instanceof BridgeAuthError) throw error;
          partial = true;
          if (error instanceof ApiError && error.status === 404)
            detailed[i] = undefined;
        }
      }
    }),
  );
  const result = detailed.filter(Boolean);
  if (confirmed && !result.some((r) => r.id === confirmed.id)) {
    if (budget.exhausted)
      throw new ApiError(
        503,
        "The mailbox detail budget was exhausted before confirming the older record.",
      );
    result.push(await bridge.get(confirmed.id, budget));
  }
  return { records: result, partial };
}
