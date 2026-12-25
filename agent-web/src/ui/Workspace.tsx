import { useEffect, useRef, useState, type FormEvent } from "react";
import { WorkspaceApiError } from "../api.ts";
import type {
  Mode,
  Task,
  Thread,
  WorkspaceApi,
  WorkspaceSnapshot,
} from "../contracts.ts";
import {
  activeTask,
  availabilityLabel,
  canAddress,
  intentKey,
  type IntentToken,
} from "./model.ts";
import { Icon, type IconName } from "./Icons.tsx";
import { Avatar, Empty } from "./components.tsx";
import { Chat, ContextPanel } from "./Chat.tsx";
import { Pages, TaskRow, type Page } from "./Pages.tsx";
import { startVisiblePolling, type PollResult } from "./poll.ts";
import "./workspace.css";
interface Props {
  api: WorkspaceApi;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  onDisconnect: () => void;
}
const nav: { id: Exclude<Page, "chat">; title: string; icon: IconName }[] = [
  { id: "threads", title: "Threads", icon: "chat" },
  { id: "inbox", title: "Inbox", icon: "inbox" },
  { id: "tasks", title: "Tasks", icon: "tasks" },
  { id: "agents", title: "Agents", icon: "agents" },
  { id: "connections", title: "Connections", icon: "plug" },
];
const errorText = (err: unknown) =>
  err instanceof Error ? err.message : "The request could not be confirmed.";
export default function Workspace({
  api,
  mode,
  onModeChange,
  onDisconnect,
}: Props) {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [page, setPage] = useState<Page>("threads");
  const [threadId, setThreadId] = useState("");
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return localStorage.getItem("buzz-agent-theme") === "light"
        ? "light"
        : "dark";
    } catch {
      return "dark";
    }
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [recipient, setRecipient] = useState("");
  const [handoffTask, setHandoffTask] = useState("");
  const [replyTask, setReplyTask] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyRetry, setReplyRetry] = useState<Record<string, boolean>>({});
  const [createRetry, setCreateRetry] = useState(false);
  const [ownSendSequence, setOwnSendSequence] = useState(0);
  const generation = useRef(0);
  const session = useRef(0);
  const busyRef = useRef(false);
  const pendingRequest = useRef(false);
  const pollLoop = useRef<ReturnType<typeof startVisiblePolling> | null>(null);
  const refreshRequired = useRef(false);
  const intents = useRef(new Map<string, IntentToken>());
  useEffect(() => {
    try {
      localStorage.setItem("buzz-agent-theme", theme);
    } catch {
      /* preference remains in session */
    }
  }, [theme]);
  useEffect(() => {
    let alive = true;
    const currentSession = ++session.current;
    ++generation.current;
    let initialized = false;
    busyRef.current = false;
    pendingRequest.current = false;
    refreshRequired.current = false;
    setNeedsRefresh(false);
    setSnapshot(null);
    setLoading(true);
    setBusy(false);
    setError("");
    setRefreshError("");
    setPage("threads");
    setThreadId("");
    setRecipient("");
    setDrafts({});
    setHandoffTask("");
    setReplyTask("");
    setReplyDrafts({});
    setReplyRetry({});
    setCreateRetry(false);
    setOwnSendSequence(0);
    setCreating(false);
    setNewTitle("");
    intents.current.clear();
    const refresh = async (isCurrent: () => boolean): Promise<PollResult> => {
      if (!isCurrent() || busyRef.current || pendingRequest.current)
        return "skipped";
      pendingRequest.current = true;
      const request = ++generation.current;
      const mayPublish = () =>
        alive &&
        session.current === currentSession &&
        generation.current === request &&
        !busyRef.current &&
        isCurrent();
      try {
        const result = await api.getSnapshot();
        if (!mayPublish()) return "skipped";
        if (result.mode !== mode) {
          setRefreshError("Workspace returned an unexpected connection mode.");
          return "failure";
        }
        setSnapshot(result);
        setRefreshError("");
        refreshRequired.current = false;
        setNeedsRefresh(false);
        if (!initialized) {
          initialized = true;
          if (
            result.threads[0] &&
            window.matchMedia("(min-width: 641px)").matches
          ) {
            setThreadId(result.threads[0].id);
            setPage("chat");
          }
        }
        return "success";
      } catch (err) {
        // An actual failure affects cadence even when visibility changed,
        // unless a newer mutation/session superseded this read.
        if (
          !alive ||
          session.current !== currentSession ||
          generation.current !== request ||
          busyRef.current
        )
          return "skipped";
        if (mayPublish()) setRefreshError(errorText(err));
        return "failure";
      } finally {
        if (alive && session.current === currentSession) {
          // Only the admitted read releases its slot, even if a mutation
          // superseded its generation. No replacement read can overlap it.
          pendingRequest.current = false;
          if (generation.current === request) setLoading(false);
        }
      }
    };
    const loop =
      mode === "live"
        ? startVisiblePolling({
            isVisible: () => document.visibilityState === "visible",
            now: () => performance.now(),
            schedule: (callback, delay) => {
              const id = window.setTimeout(callback, delay);
              return () => window.clearTimeout(id);
            },
            refresh,
          })
        : null;
    pollLoop.current = loop;
    if (loop) {
      document.addEventListener("visibilitychange", loop.syncVisibility);
      // A focus event catches a missed visibility transition without starting
      // an extra read while the tab remains visible or bypassing backoff.
      window.addEventListener("focus", loop.syncVisibility);
    } else {
      void refresh(() => true);
    }
    return () => {
      alive = false;
      ++session.current;
      ++generation.current;
      if (loop) {
        loop.stop();
        document.removeEventListener("visibilitychange", loop.syncVisibility);
        window.removeEventListener("focus", loop.syncVisibility);
      }
      if (pollLoop.current === loop) pollLoop.current = null;
    };
  }, [api, mode]);
  const agents = snapshot?.agents ?? [];
  const threads = snapshot?.threads ?? [];
  const tasks = snapshot?.tasks ?? [];
  const ownerId = snapshot?.ownerIdentity?.id ?? null;
  const thread = threads.find((t) => t.id === threadId);
  const actionableAgents = agents.filter((a) => canAddress(a, ownerId));
  const selectedRecipient = actionableAgents.find((a) => a.id === recipient);
  const draftKey = JSON.stringify([threadId, handoffTask]);
  const draft = drafts[draftKey] ?? "";
  const visibleTasks = tasks.filter((t) => t.threadId === threadId);
  const inbox = tasks.filter(
    (t) =>
      t.status === "input_required" ||
      t.status === "failed" ||
      t.status === "expired" ||
      (t.source === "proactive" && activeTask(t)),
  );
  const working = tasks.filter(activeTask);
  const canSend = Boolean(
    snapshot?.mode === mode &&
      thread &&
      selectedRecipient &&
      draft.trim() &&
      !busy &&
      !loading &&
      !needsRefresh &&
      (!handoffTask || visibleTasks.some((t) => t.id === handoffTask)),
  );
  const selectedHandoff = visibleTasks.find((t) => t.id === handoffTask);
  const selectedReply = tasks.find((t) => t.id === replyTask);
  const replyText = replyDrafts[replyTask] ?? "";
  const connection = snapshot?.connections.find((c) => c.kind === "bridge");
  const title =
    page === "chat"
      ? (thread?.title ?? "Thread")
      : (nav.find((n) => n.id === page)?.title ?? "Workspace");
  // A mutation invalidates any earlier poll; no optimistic delivered message or fake task is inserted.
  const mutation = async <Result extends WorkspaceSnapshot>(
    work: () => Promise<Result>,
    after?: (result: Result) => void,
    reconcile?: (
      outcome: "accepted_refresh_required" | "operation_unconfirmed",
    ) => void,
    refreshing = false,
  ) => {
    if (
      busyRef.current ||
      (refreshRequired.current && !refreshing) ||
      (snapshot && snapshot.mode !== mode)
    )
      return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const g = ++generation.current;
    const s = session.current;
    try {
      const result = await work();
      if (
        session.current !== s ||
        generation.current !== g ||
        result.mode !== mode
      )
        return false;
      setSnapshot(result);
      setRefreshError("");
      refreshRequired.current = false;
      setNeedsRefresh(false);
      pollLoop.current?.resetBackoff();
      after?.(result);
      return true;
    } catch (err) {
      if (session.current === s && generation.current === g) {
        setError(errorText(err));
        const code = err instanceof WorkspaceApiError ? err.code : undefined;
        const outcome =
          code === "accepted_refresh_required" ||
          code === "operation_unconfirmed"
            ? code
            : null;
        if (!refreshing && outcome) {
          refreshRequired.current = true;
          setNeedsRefresh(true);
          reconcile?.(outcome);
        }
      }
      return false;
    } finally {
      if (session.current === s && generation.current === g) {
        busyRef.current = false;
        setBusy(false);
        setLoading(false);
      }
    }
  };
  const manualRefresh = async () => {
    if (busyRef.current || pendingRequest.current) return;
    await mutation(() => api.getSnapshot(), undefined, undefined, true);
  };
  const openThread = (id: string) => {
    setThreadId(id);
    setPage("chat");
    setRecipient("");
    setHandoffTask("");
    setReplyTask("");
  };
  const navigate = (next: Page) => {
    setPage(next);
    setHandoffTask("");
    setReplyTask("");
  };
  const createThread = async (event: FormEvent) => {
    event.preventDefault();
    const value = newTitle.trim();
    if (
      !value ||
      busy ||
      createRetry ||
      refreshRequired.current ||
      snapshot?.mode !== mode
    )
      return;
    await mutation(
      () => api.createThread({ title: value }),
      ({ createdThreadId }) => {
        setNewTitle("");
        setCreating(false);
        setCreateRetry(false);
        openThread(createdThreadId);
      },
      (outcome) => {
        if (outcome === "accepted_refresh_required") {
          setNewTitle("");
          setCreating(false);
          setCreateRetry(false);
        } else {
          setCreateRetry(true);
        }
      },
    );
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (
      !canSend ||
      !thread ||
      !selectedRecipient ||
      busyRef.current ||
      refreshRequired.current
    )
      return;
    const input = {
      threadId: thread.id,
      agentId: selectedRecipient.id,
      text: draft.trim(),
      ...(selectedHandoff ? { parentTaskId: selectedHandoff.id } : {}),
    };
    const fingerprint = JSON.stringify([
      input.threadId,
      input.agentId,
      input.text,
      selectedHandoff?.id ?? null,
    ]);
    const intent = intentKey(intents.current.get(fingerprint), input, () =>
      crypto.randomUUID(),
    );
    intents.current.set(fingerprint, intent);
    const clearAcceptedIntent = () => {
      setDrafts((prev) => ({ ...prev, [draftKey]: "" }));
      setHandoffTask("");
      intents.current.delete(fingerprint);
      setOwnSendSequence((n) => n + 1);
    };
    await mutation(
      () =>
        selectedHandoff
          ? api.handoff({
              ...input,
              parentTaskId: selectedHandoff.id,
              idempotencyKey: intent.key,
            })
          : api.dispatch({ ...input, idempotencyKey: intent.key }),
      clearAcceptedIntent,
      (outcome) => {
        if (outcome === "accepted_refresh_required") clearAcceptedIntent();
      },
    );
  };
  // Handoff draft is separate: do not copy transcript or discard a normal thread draft.
  const handoff = (task: Task) => {
    openThread(task.threadId);
    setHandoffTask(task.id);
  };
  const reply = async (event: FormEvent) => {
    event.preventDefault();
    if (
      !selectedReply ||
      !activeTask(selectedReply) ||
      !replyText.trim() ||
      busy ||
      refreshRequired.current ||
      replyRetry[selectedReply.id]
    )
      return;
    const clear = () => {
      setReplyTask("");
      setReplyDrafts((prev) => ({ ...prev, [selectedReply.id]: "" }));
      setReplyRetry((prev) => ({ ...prev, [selectedReply.id]: false }));
      setOwnSendSequence((n) => n + 1);
    };
    await mutation(
      () => api.reply({ taskId: selectedReply.id, text: replyText.trim() }),
      clear,
      (outcome) => {
        if (outcome === "accepted_refresh_required") clear();
        else setReplyRetry((prev) => ({ ...prev, [selectedReply.id]: true }));
      },
    );
  };
  const modeBadge = mode === "demo" ? "Demo workspace" : "Live bridge";
  const pageMode = mode === "demo" ? "Demo mode" : "Live mode";
  const navButton = (item: (typeof nav)[number]) => (
    <button
      key={item.id}
      type="button"
      className="nav-item"
      aria-current={
        page === item.id || (page === "chat" && item.id === "threads")
          ? "page"
          : undefined
      }
      disabled={busy}
      onClick={() => navigate(item.id)}
    >
      <Icon name={item.icon} />
      <span>{item.title}</span>
      {item.id === "inbox" && inbox.length > 0 && (
        <span className="nav-count">{inbox.length}</span>
      )}
      {item.id === "tasks" && working.length > 0 && (
        <span className="nav-count">{working.length}</span>
      )}
    </button>
  );
  const threadButton = (t: Thread) => (
    <button
      type="button"
      key={t.id}
      className="thread-item"
      aria-current={threadId === t.id && page === "chat" ? "page" : undefined}
      disabled={busy}
      onClick={() => openThread(t.id)}
    >
      <Icon name="chat" size={16} />
      <span className="thread-copy">
        <span className="thread-title truncate">{t.title}</span>
        <span className="thread-preview truncate">
          {t.messages.at(-1)?.text ?? "No messages yet"}
        </span>
      </span>
    </button>
  );
  const taskRow = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      agents={agents}
      ownerId={ownerId}
      busy={busy || needsRefresh}
      replyTask={replyTask}
      replyText={replyDrafts[task.id] ?? ""}
      retryRequired={Boolean(replyRetry[task.id])}
      authorizeRetry={() =>
        setReplyRetry((prev) => ({ ...prev, [task.id]: false }))
      }
      setReplyTask={setReplyTask}
      setReplyText={(value) =>
        setReplyDrafts((prev) => ({ ...prev, [task.id]: value }))
      }
      reply={reply}
      openThread={openThread}
      handoff={handoff}
      cancelTask={(id) => void mutation(() => api.cancelTask(id))}
    />
  );
  const themeName =
    theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <div
      className="buzz-workspace"
      data-theme={theme}
      data-wide={page === "chat" ? "false" : "true"}
    >
      <aside className="sidebar" aria-label="Workspace navigation">
        <div className="brand">
          <div className="brand-mark">
            <Icon name="buzz" size={24} />
          </div>
          <div>
            <strong>Buzz</strong>
            <span className="muted">Agent workspace</span>
          </div>
        </div>
        <div className="sidebar-scroll">
          <div className="sidebar-section">
            <span className="eyebrow">Workspace</span>
          </div>
          <nav className="nav-list" aria-label="Main navigation">
            {nav.map(navButton)}
          </nav>
          <div className="sidebar-section">
            <span className="eyebrow">Threads</span>
            <button
              type="button"
              className="icon-button"
              disabled={busy}
              aria-label="New thread"
              onClick={() => {
                setPage("threads");
                setCreating(true);
              }}
            >
              <Icon name="plus" size={16} />
            </button>
          </div>
          <div className="nav-list">
            {threads.map(threadButton)}
            {!threads.length && (
              <p className="muted small" style={{ padding: "5px 10px" }}>
                {loading ? "Loading threads…" : "No threads yet"}
              </p>
            )}
          </div>
        </div>
        <div className="sidebar-footer">
          <div className="workspace-profile">
            <Avatar name={snapshot?.ownerIdentity?.name ?? "You"} kind="user" />
            <div>
              <strong className="truncate">
                {snapshot?.ownerIdentity?.name ?? "Workspace owner"}
              </strong>
              <div className="small muted">{modeBadge}</div>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label={themeName}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} />
            </button>
          </div>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => onModeChange(mode === "demo" ? "live" : "demo")}
          >
            <Icon name="plug" size={15} />
            {mode === "demo" ? "Connect live bridge" : "Switch to demo"}
          </button>
        </div>
      </aside>
      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left">
            {page === "chat" ? (
              <button
                type="button"
                className="icon-button mobile-only"
                aria-label="Back to threads"
                disabled={busy}
                onClick={() => navigate("threads")}
              >
                <Icon name="back" />
              </button>
            ) : (
              <div className="brand-mark mobile-only">
                <Icon name="buzz" size={21} />
              </div>
            )}
            <div>
              <h1>{title}</h1>
              <p className="topbar-subtitle">
                {page === "chat"
                  ? "Shared conversation · explicit agent delivery"
                  : "Your shared agent coordination workspace"}
              </p>
            </div>
          </div>
          <div className="topbar-actions">
            <span
              className="badge"
              data-tone={mode === "demo" ? "accent" : "neutral"}
            >
              {pageMode}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label="Refresh workspace"
              disabled={busy || loading}
              onClick={() => void manualRefresh()}
            >
              <Icon name="refresh" />
            </button>
            <button
              type="button"
              className="icon-button mobile-only"
              aria-label={themeName}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} />
            </button>
          </div>
        </header>
        <div className="mode-banner">
          <Icon name="info" size={15} />
          <span>
            {mode === "demo" ? (
              <>
                <strong>Demo only.</strong>{" "}
                {snapshot?.notice ??
                  "Example data and actions do not contact external agents."}
              </>
            ) : (
              <>
                <strong>Live bridge mode.</strong>{" "}
                {connection
                  ? availabilityLabel(connection.state)
                  : "Connection not yet verified"}
                . Submission is not proof of receipt or current presence.
              </>
            )}
          </span>
        </div>
        {error && (
          <div
            className="mode-banner"
            role="alert"
            style={{ color: "var(--danger)" }}
          >
            <Icon name="info" />
            <span>{error}</span>
            <button
              type="button"
              className="text-button"
              onClick={() => setError("")}
            >
              Dismiss
            </button>
          </div>
        )}
        {needsRefresh && (
          <div className="mode-banner" role="status">
            <Icon name="info" />
            <span>
              Refresh and inspect the task history before submitting more work.
            </span>
          </div>
        )}
        {refreshError && (
          <div
            className="mode-banner"
            role="status"
            style={{ color: "var(--warning)" }}
          >
            <Icon name="info" />
            <span>
              Could not refresh workspace: {refreshError}.{" "}
              {snapshot
                ? "Showing the last verified snapshot."
                : "No workspace data received."}
            </span>
          </div>
        )}
        {mode === "live" && snapshot?.notice && (
          <div className="mode-banner" role="status">
            <Icon name="info" />
            <span>{snapshot.notice}</span>
          </div>
        )}
        {loading && !snapshot ? (
          <div className="page-scroll">
            <Empty icon="refresh" title="Loading workspace">
              Checking the current workspace snapshot.
            </Empty>
          </div>
        ) : page === "chat" && thread ? (
          <Chat
            thread={thread}
            ownSendSequence={ownSendSequence}
            agents={agents}
            tasks={tasks}
            ownerId={ownerId}
            ownerName={snapshot?.ownerIdentity?.name}
            mode={mode}
            busy={busy || needsRefresh}
            canSend={canSend}
            selectedHandoff={selectedHandoff}
            selectedRecipient={selectedRecipient}
            actionableAgents={actionableAgents}
            draft={draft}
            setDraft={(value) =>
              setDrafts((prev) => ({ ...prev, [draftKey]: value }))
            }
            setRecipient={setRecipient}
            handoff={handoff}
            removeHandoff={() => setHandoffTask("")}
            send={send}
          />
        ) : (
          <Pages
            page={page}
            threads={threads}
            tasks={tasks}
            inbox={inbox}
            agents={agents}
            ownerId={ownerId}
            mode={mode}
            modeBadge={modeBadge}
            snapshot={snapshot}
            busy={busy || needsRefresh}
            creating={creating}
            newTitle={newTitle}
            retryRequired={createRetry}
            authorizeRetry={() => setCreateRetry(false)}
            setCreating={setCreating}
            setNewTitle={setNewTitle}
            createThread={createThread}
            openThread={openThread}
            navigate={navigate}
            taskRow={taskRow}
            onModeChange={onModeChange}
            onDisconnect={onDisconnect}
          />
        )}
      </main>
      {page === "chat" && (
        <ContextPanel
          agents={agents}
          visibleTasks={visibleTasks}
          ownerId={ownerId}
          busy={busy || needsRefresh}
          mode={mode}
          modeBadge={modeBadge}
          detail={connection?.detail}
          navigate={navigate}
          handoff={handoff}
        />
      )}
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {nav.map((n) => (
          <button
            type="button"
            key={n.id}
            aria-current={
              page === n.id || (page === "chat" && n.id === "threads")
                ? "page"
                : undefined
            }
            disabled={busy}
            onClick={() => navigate(n.id)}
          >
            <Icon name={n.icon} size={19} />
            <span>
              {n.title === "Connections" ? "Connect" : n.title}
              {n.id === "inbox" && inbox.length > 0 ? ` (${inbox.length})` : ""}
            </span>
          </button>
        ))}
      </nav>
    </div>
  );
}
