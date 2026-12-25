import { createServer as httpServer } from "node:http";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ApiError,
  Bridge,
  readBridgeConfig,
  safeContextId,
  safeTaskId,
} from "./bridge.mjs";
import {
  collectRecords,
  MAX_SNAPSHOT_BYTES,
  projectWorkspace,
} from "./workspace.mjs";
const MAX_BODY_BYTES = 64 * 1024,
  MAX_DRAFTS = 100;
const IDEMPOTENCY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function hasControl(value) {
  return [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });
}
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};
const DEFAULT_DIST = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../dist",
);
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
function ownerDigest(env) {
  const token = env.BUZZ_WORKSPACE_TOKEN;
  if (
    typeof token !== "string" ||
    !/^[!-~]{32,4096}$/.test(token) ||
    token === env.BUZZ_BRIDGE_TOKEN
  )
    return null;
  return createHash("sha256").update(token).digest();
}
function authenticate(req, expected) {
  if (!expected)
    throw new ApiError(
      503,
      "Configure a separate workspace access token before using live mode.",
    );
  const header = req.headers.authorization;
  const match =
    typeof header === "string" && /^Bearer ([!-~]{1,4096})$/.exec(header);
  if (
    !match ||
    !timingSafeEqual(createHash("sha256").update(match[1]).digest(), expected)
  )
    throw new ApiError(401, "Workspace access token required.");
}
function configuredOrigin(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    if (
      !["https:", "http:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.pathname !== "/"
    )
      return false;
    return u.origin;
  } catch {
    return false;
  }
}
function sameOrigin(req, expected) {
  if (req.headers["sec-fetch-site"] === "cross-site") return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== "string" || origin === "null") return false;
  if (expected) return origin === expected;
  try {
    const incoming = new URL(origin),
      host = req.headers.host;
    if (
      typeof host !== "string" ||
      incoming.origin !== origin ||
      !["http:", "https:"].includes(incoming.protocol)
    )
      return false;
    const requested = new URL(`${incoming.protocol}//${host}`);
    return (
      requested.pathname === "/" &&
      !requested.username &&
      !requested.password &&
      !requested.search &&
      !requested.hash &&
      requested.host === incoming.host
    );
  } catch {
    return false;
  }
}
function headers(type) {
  return {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy": CSP,
    "x-frame-options": "DENY",
  };
}
function json(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, headers("application/json; charset=utf-8"));
  res.end(JSON.stringify(body));
}
async function bodyObject(req, allowed, { empty = false } = {}) {
  const len = Number(req.headers["content-length"]);
  if (len > MAX_BODY_BYTES) throw new ApiError(413, "Request is too large.");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      req.resume();
      throw new ApiError(413, "Request is too large.");
    }
    chunks.push(chunk);
  }
  if (!bytes && empty) return {};
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
    throw new ApiError(415, "A JSON request body is required.");
  let value;
  try {
    value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks, bytes),
      ),
    );
  } catch {
    throw new ApiError(400, "Invalid JSON request.");
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new ApiError(400, "Unexpected request fields.");
  return value;
}
function text(value, max, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    value.includes("\0")
  )
    throw new ApiError(
      400,
      `${label} is required and must be at most ${max} characters.`,
    );
  return value.trim();
}
function within(root, path) {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
async function serveStatic(req, res, path, distDir) {
  if (!["GET", "HEAD"].includes(req.method))
    return json(res, 405, { error: "Method not allowed." });
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return json(res, 400, { error: "Invalid path." });
  }
  if (
    hasControl(decoded) ||
    decoded.includes("\\") ||
    decoded.split("/").includes("..")
  )
    return json(res, 404, { error: "Not found." });
  let root;
  try {
    root = await realpath(distDir);
  } catch {
    return json(res, 503, {
      error: "Build the web client before starting the production server.",
    });
  }
  let candidate = resolve(root, `.${decoded}`);
  if (!within(root, candidate)) return json(res, 404, { error: "Not found." });
  try {
    if (!(await stat(candidate)).isFile()) throw new Error("not file");
  } catch {
    if (decoded.startsWith("/assets/") || extname(decoded))
      return json(res, 404, { error: "Not found." });
    candidate = resolve(root, "index.html");
  }
  try {
    const actual = await realpath(candidate);
    if (!within(root, actual) || !(await stat(actual)).isFile())
      return json(res, 404, { error: "Not found." });
    const body = await readFile(actual);
    res.writeHead(200, {
      ...headers(
        MIME[extname(candidate).toLowerCase()] ?? "application/octet-stream",
      ),
      "content-length": body.length,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    json(res, 404, { error: "Not found." });
  }
}
export function createServer({
  env = process.env,
  distDir = DEFAULT_DIST,
} = {}) {
  const accessToken = ownerDigest(env),
    bridgeConfig = readBridgeConfig(env),
    origin = configuredOrigin(env.BUZZ_WORKSPACE_ORIGIN);
  const ready = !!accessToken && !!bridgeConfig && origin !== false;
  const drafts = new Map(),
    intents = new Map();
  const secrets = [env.BUZZ_WORKSPACE_TOKEN, env.BUZZ_BRIDGE_TOKEN].filter(
    (s) => typeof s === "string" && s.length >= 16,
  );
  function containsCredential(value) {
    return (
      typeof value === "string" &&
      secrets.some((secret) => value.includes(secret))
    );
  }
  function rejectCredentials(data) {
    if (Object.values(data).some(containsCredential))
      throw new ApiError(
        400,
        "Remove configured workspace or bridge credentials from this request.",
      );
  }
  function redact(value) {
    if (typeof value === "string") {
      for (const secret of secrets)
        value = value.replaceAll(
          secret,
          secret.length >= 32
            ? "[redacted configured credential]"
            : "[redacted]",
        );
      return value;
    }
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, v]) => [key, redact(v)]),
      );
    return value;
  }
  function workspace(res, value, confirmed = false) {
    const safe = redact(value);
    if (Buffer.byteLength(JSON.stringify(safe)) > MAX_SNAPSHOT_BYTES)
      throw new ApiError(
        503,
        "The projected mailbox exceeds the workspace size limit. Refresh before resending.",
        confirmed ? "confirmed" : undefined,
      );
    return json(res, 200, safe);
  }
  async function connected() {
    if (!ready)
      throw new ApiError(
        503,
        "Live mode is not configured. Configure the workspace token, bridge URL, delegated identity and bridge token on the server.",
      );
    const bridge = new Bridge(bridgeConfig);
    await bridge.connect();
    return bridge;
  }
  function forgetDurable(records) {
    for (const record of records) drafts.delete(record.context_id);
  }
  async function snapshot(bridge, confirmed) {
    const { records, partial } = await collectRecords(bridge, confirmed);
    forgetDurable(records);
    return projectWorkspace(bridge, records, drafts, { partial });
  }
  async function confirmedSnapshot(confirmed) {
    try {
      return await snapshot(await connected(), confirmed);
    } catch {
      throw new ApiError(
        503,
        "The bridge accepted the operation, but the mailbox refresh failed. Do not resend; refresh the workspace.",
        "confirmed",
      );
    }
  }
  async function dispatch(req, child) {
    const data = await bodyObject(
      req,
      child
        ? [
            "threadId",
            "agentId",
            "text",
            "parentTaskId",
            "idempotencyKey",
            "confirm",
          ]
        : ["threadId", "agentId", "text", "idempotencyKey", "confirm"],
    );
    if (data.confirm !== true)
      throw new ApiError(
        400,
        "Explicit confirmation is required to send a handoff.",
      );
    rejectCredentials(data);
    if (
      !safeContextId(data.threadId) ||
      typeof data.idempotencyKey !== "string" ||
      !IDEMPOTENCY.test(data.idempotencyKey)
    )
      throw new ApiError(
        400,
        "A valid thread and idempotency key are required.",
      );
    const task = text(data.text, 16000, "Task"),
      bridge = await connected();
    bridge.requireRecipient(data.agentId);
    let title, parentId;
    if (child) {
      const parent = await bridge.get(data.parentTaskId);
      if (parent.context_id !== data.threadId)
        throw new ApiError(409, "The parent is in another thread.");
      const otherParent =
        parent.from_agent === bridge.identity
          ? parent.to_agent
          : parent.from_agent;
      bridge.requireRecipient(otherParent);
      if (
        data.agentId === otherParent ||
        data.agentId === parent.to_agent ||
        parent.requires_approval ||
        (parent.hop !== null && parent.hop >= 8)
      )
        throw new ApiError(
          409,
          "The selected parent cannot be handed off to this agent.",
        );
      title = "Workspace handoff";
      parentId = parent.id;
    } else {
      const current = await bridge.list(),
        known = current
          .filter((row) => row.context_id === data.threadId)
          .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)),
        draft = drafts.get(data.threadId);
      if (!known.length && !draft)
        throw new ApiError(404, "The thread is not accessible.");
      title =
        draft?.title ??
        known.find(
          (row) =>
            row.from_agent === bridge.identity &&
            row.to_agent === data.agentId &&
            !row.parent_id,
        )?.title ??
        "Workspace task";
    }
    if (containsCredential(title))
      title = child ? "Workspace handoff" : "Workspace task";
    const fingerprint = createHash("sha256")
        .update(
          JSON.stringify([data.threadId, data.agentId, task, parentId ?? null]),
        )
        .digest("hex"),
      prior = intents.get(data.idempotencyKey);
    if (prior && prior.fingerprint !== fingerprint)
      throw new ApiError(
        409,
        "This idempotency key already belongs to a different task.",
      );
    if (prior) title = prior.title;
    else {
      if (intents.size >= 1000) intents.delete(intents.keys().next().value);
      intents.set(data.idempotencyKey, { fingerprint, title });
    }
    // Only the explicit user's typed text, no previous private context.
    const payload = {
      to_agent: data.agentId,
      title: [...title.trim()].slice(0, 300).join(""),
      task,
      context_id: data.threadId,
      context: {},
      acceptance_criteria: [],
      artifacts: [],
      priority: "normal",
      idempotency_key: data.idempotencyKey,
      ...(parentId ? { parent_id: parentId } : {}),
    };
    const accepted = await bridge.create(payload);
    drafts.delete(accepted.context_id);
    return confirmedSnapshot(accepted);
  }
  async function handle(req, res) {
    if (!req.url?.startsWith("/") || req.url.startsWith("//"))
      return json(res, 400, { error: "Invalid request target." });
    const path = new URL(req.url, "http://workspace.invalid").pathname;
    if (!path.startsWith("/api/") && path !== "/api")
      return serveStatic(req, res, path, distDir);
    if (path === "/api/health" && req.method === "GET")
      return json(res, 200, { mode: "live", ready });
    if (origin === false || !sameOrigin(req, origin))
      throw new ApiError(403, "Cross-origin API requests are not allowed.");
    authenticate(req, accessToken);
    if (req.method === "GET" && path === "/api/workspace")
      return workspace(res, await snapshot(await connected()));
    if (req.method === "POST" && path === "/api/threads") {
      const data = await bodyObject(req, ["title"]);
      rejectCredentials(data);
      const title = text(data.title, 120, "Thread title");
      const bridge = await connected(),
        { records, partial } = await collectRecords(bridge);
      forgetDurable(records);
      if (drafts.size >= MAX_DRAFTS)
        throw new ApiError(
          409,
          "Too many local empty threads. Dispatch existing drafts before creating another.",
        );
      const id = randomUUID(),
        now = new Date().toISOString();
      drafts.set(id, { id, title, createdAt: now, updatedAt: now });
      return workspace(res, {
        ...projectWorkspace(bridge, records, drafts, { partial }),
        createdThreadId: id,
      });
    }
    if (req.method === "POST" && path === "/api/dispatch")
      return workspace(res, await dispatch(req, false), true);
    if (req.method === "POST" && path === "/api/handoffs")
      return workspace(res, await dispatch(req, true), true);
    if (req.method === "POST" && path === "/api/reply") {
      const data = await bodyObject(req, ["taskId", "text"]);
      rejectCredentials(data);
      const message = text(data.text, 4000, "Reply");
      const bridge = await connected(),
        row = await bridge.get(data.taskId);
      return workspace(
        res,
        await confirmedSnapshot(await bridge.reply(row, message)),
        true,
      );
    }
    const cancel =
      /^\/api\/tasks\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/cancel$/.exec(path);
    if (req.method === "POST" && cancel && safeTaskId(cancel[1])) {
      rejectCredentials({ id: cancel[1] });
      await bodyObject(req, [], { empty: true });
      const bridge = await connected(),
        row = await bridge.get(cancel[1]);
      return workspace(
        res,
        await confirmedSnapshot(await bridge.cancel(row)),
        true,
      );
    }
    return json(res, 404, { error: "Not found." });
  }
  const server = httpServer((req, res) => {
    handle(req, res).catch((error) => {
      if (error instanceof ApiError)
        json(res, error.status, {
          error: error.message,
          ...(error.mutationOutcome
            ? { mutationOutcome: error.mutationOutcome }
            : {}),
        });
      else
        json(res, 500, {
          error: "The workspace could not process the request.",
        });
    });
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.maxHeadersCount = 50;
  return server;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const host = process.env.BUZZ_WORKSPACE_HOST ?? "127.0.0.1",
    port = Number(process.env.BUZZ_WORKSPACE_PORT ?? process.env.PORT ?? 4178);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid workspace server port.");
  createServer().listen(port, host, () =>
    console.log(`Buzz Agent Workspace listening on ${host}:${port}`),
  );
}
