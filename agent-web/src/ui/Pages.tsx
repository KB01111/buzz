import type { FormEvent, ReactNode } from "react";
import type {
  AgentInfo,
  Mode,
  Task,
  Thread,
  WorkspaceSnapshot,
} from "../contracts.ts";
import {
  agentName,
  Avatar,
  AvailabilityBadge,
  Empty,
  formatDate,
  PageTitle,
  safeSetupUrl,
  SetupGuide,
  TaskBadge,
} from "./components.tsx";
import { Icon } from "./Icons.tsx";
import { activeTask, taskPeerId } from "./model.ts";
export type Page =
  | "threads"
  | "chat"
  | "inbox"
  | "tasks"
  | "agents"
  | "connections";
interface Props {
  page: Page;
  threads: Thread[];
  tasks: Task[];
  inbox: Task[];
  agents: AgentInfo[];
  ownerId: string | null;
  mode: Mode;
  modeBadge: string;
  snapshot: WorkspaceSnapshot | null;
  busy: boolean;
  creating: boolean;
  newTitle: string;
  retryRequired: boolean;
  authorizeRetry: () => void;
  setCreating: (v: boolean) => void;
  setNewTitle: (v: string) => void;
  createThread: (e: FormEvent) => void;
  openThread: (id: string) => void;
  navigate: (page: Page) => void;
  taskRow: (task: Task) => ReactNode;
  onModeChange: (mode: Mode) => void;
  onDisconnect: () => void;
}
export function Pages({
  page,
  threads,
  tasks,
  inbox,
  agents,
  ownerId,
  mode,
  modeBadge,
  snapshot,
  busy,
  creating,
  newTitle,
  retryRequired,
  authorizeRetry,
  setCreating,
  setNewTitle,
  createThread,
  openThread,
  navigate,
  taskRow,
  onModeChange,
  onDisconnect,
}: Props) {
  return (
    <section className="page-scroll">
      <div className="page-content">
        {(page === "threads" || page === "chat") && (
          <>
            <PageTitle
              title="Threads"
              subtitle="A shared place for focused conversations, instructions and handoffs."
            >
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => setCreating(true)}
              >
                <Icon name="plus" />
                New thread
              </button>
            </PageTitle>
            {creating && (
              <form
                className="surface-card form-stack"
                onSubmit={createThread}
                style={{ marginBottom: 15 }}
              >
                <div className="form-field">
                  <label htmlFor="thread-title">Thread title</label>
                  <input
                    id="thread-title"
                    maxLength={120}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Launch planning"
                    disabled={busy}
                  />
                </div>
                {retryRequired && (
                  <div className="context-card">
                    <p>
                      Creation was unconfirmed. Inspect the refreshed thread
                      list before retrying to avoid duplicate threads.
                    </p>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={authorizeRetry}
                    >
                      I checked; enable thread retry
                    </button>
                  </div>
                )}
                <div className="card-actions">
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={busy || retryRequired || !newTitle.trim()}
                  >
                    Create thread
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setCreating(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            <div className="list-stack">
              {threads.map((t) => (
                <button
                  type="button"
                  className="list-row thread-link"
                  key={t.id}
                  disabled={busy}
                  onClick={() => openThread(t.id)}
                >
                  <span className="avatar">
                    <Icon name="chat" />
                  </span>
                  <span className="list-row-copy">
                    <strong>{t.title}</strong>
                    <span className="thread-preview truncate">
                      {t.messages.at(-1)?.text ?? "No messages yet"}
                    </span>
                    <small className="muted">
                      {t.messages.length} messages · {formatDate(t.updatedAt)}
                    </small>
                  </span>
                  <Icon name="chevron" />
                </button>
              ))}
            </div>
            {!threads.length && (
              <Empty icon="chat" title="No threads yet">
                Create a thread to coordinate with your agents.
              </Empty>
            )}
          </>
        )}
        {page === "inbox" && (
          <>
            <PageTitle
              title="Inbox"
              subtitle="Requests for input, failures, and proactive work that need your attention."
            />
            <div className="list-stack">{inbox.map(taskRow)}</div>
            {!inbox.length && (
              <Empty icon="inbox" title="You're caught up">
                No input requests, failed tasks, or proactive updates.
              </Empty>
            )}
          </>
        )}
        {page === "tasks" && (
          <>
            <PageTitle
              title="Tasks"
              subtitle="Track submitted work, claims, responses, handoffs and failures."
            />
            <div className="list-stack">{tasks.map(taskRow)}</div>
            {!tasks.length && (
              <Empty icon="tasks" title="No tasks yet">
                Send a request from a thread to create a task.
              </Empty>
            )}
          </>
        )}
        {page === "agents" && (
          <>
            <PageTitle
              title="Agents"
              subtitle="Availability reflects reported bridge activity, not a guarantee of current online presence."
            />
            <div className="card-grid">
              {agents.map((a) => (
                <article className="surface-card" key={a.id}>
                  <div className="card-header">
                    <Avatar name={a.name} kind={a.kind} size="large" />
                    <div>
                      <h3>{a.name}</h3>
                      <span className="small muted">
                        {a.kind}
                        {a.id === ownerId ? " · Current identity" : ""}
                      </span>
                    </div>
                  </div>
                  <div>
                    <AvailabilityBadge state={a.availability} />
                  </div>
                  <p>{a.description}</p>
                  <div className="card-actions">
                    {a.capabilities.map((c) => (
                      <span className="badge" key={c}>
                        {c}
                      </span>
                    ))}
                  </div>
                  <p className="small">
                    Last observed:{" "}
                    {a.lastSeenAt ? formatDate(a.lastSeenAt) : "Not verified"}
                  </p>
                  <div className="card-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => navigate("connections")}
                    >
                      <Icon name="plug" size={15} />
                      Connection details
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {!agents.length && (
              <Empty icon="agents" title="No agents available">
                Connect or configure a bridge to discover the agents you can
                address.
              </Empty>
            )}
          </>
        )}
        {page === "connections" && (
          <>
            <PageTitle
              title="Connections"
              subtitle="Configure and inspect the relay, bridge, and individual agent integrations."
            />
            <article className="surface-card" style={{ marginBottom: 16 }}>
              <div className="card-header">
                <span className="avatar">
                  <Icon name="plug" size={21} />
                </span>
                <div>
                  <h3>{modeBadge}</h3>
                  <p>
                    {mode === "demo"
                      ? "Local demonstration. No external service is contacted."
                      : "Connection settings are handled by your bridge configuration. Activity verification is separate."}
                  </p>
                </div>
              </div>
              <div className="card-actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() =>
                    onModeChange(mode === "demo" ? "live" : "demo")
                  }
                >
                  {mode === "demo" ? "Connect live bridge" : "Switch to demo"}
                </button>
                {mode === "live" && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={onDisconnect}
                  >
                    Disconnect bridge
                  </button>
                )}
              </div>
            </article>
            <SetupGuide connections={snapshot?.connections ?? []} mode={mode} />
            <div className="card-grid">
              {snapshot?.connections.map((c) => (
                <article className="surface-card" key={c.id}>
                  <div className="card-header">
                    <Avatar name={c.label} />
                    <div>
                      <h3>{c.label}</h3>
                      <p className="small">{c.kind}</p>
                    </div>
                  </div>
                  <div>
                    <AvailabilityBadge state={c.state} />
                  </div>
                  <p>{c.detail}</p>
                  <p className="small">
                    Last checked:{" "}
                    {c.lastCheckedAt
                      ? formatDate(c.lastCheckedAt)
                      : "Not verified"}
                  </p>
                  {safeSetupUrl(c.setupUrl) && (
                    <a
                      className="text-button"
                      href={safeSetupUrl(c.setupUrl) ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Setup instructions <Icon name="arrow" size={13} />
                    </a>
                  )}
                </article>
              ))}
            </div>
            {!snapshot?.connections.length && (
              <Empty icon="plug" title="No connections reported">
                Configure a live bridge or explore demo mode.
              </Empty>
            )}
          </>
        )}
      </div>
    </section>
  );
}
interface TaskRowProps {
  task: Task;
  agents: AgentInfo[];
  ownerId: string | null;
  busy: boolean;
  replyTask: string;
  replyText: string;
  retryRequired: boolean;
  authorizeRetry: () => void;
  setReplyTask: (id: string) => void;
  setReplyText: (value: string) => void;
  reply: (event: FormEvent) => void;
  openThread: (id: string) => void;
  handoff: (task: Task) => void;
  cancelTask: (id: string) => void;
}
export function TaskRow({
  task,
  agents,
  ownerId,
  busy,
  replyTask,
  replyText,
  retryRequired,
  authorizeRetry,
  setReplyTask,
  setReplyText,
  reply,
  openThread,
  handoff,
  cancelTask,
}: TaskRowProps) {
  const peerId = taskPeerId(task, ownerId);
  const peerName = agentName(agents, peerId);
  return (
    <article className="list-row">
      <Avatar
        name={peerName}
        kind={agents.find((a) => a.id === peerId)?.kind}
      />
      <div className="list-row-copy">
        <div className="message-header">
          <strong>{peerName}</strong>
          <TaskBadge task={task} />
          <span className="small muted">{task.source}</span>
        </div>
        <h3>{task.request}</h3>
        <p>
          {task.failure ||
            task.response ||
            (task.status === "submitted" ? "Awaiting agent activity." : "")}
        </p>
        <div className="message-meta">
          <span className="small">{formatDate(task.updatedAt)}</span>
          <button
            type="button"
            className="text-button small"
            disabled={busy}
            onClick={() => openThread(task.threadId)}
          >
            Open thread
          </button>
        </div>
        {replyTask === task.id && (activeTask(task) || replyText.trim()) && (
          <form
            onSubmit={reply}
            className="form-stack"
            style={{ marginTop: 12 }}
          >
            <div className="form-field">
              <label htmlFor="task-reply">Reply to {peerName}</label>
              <textarea
                id="task-reply"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                rows={3}
                disabled={busy || !activeTask(task)}
              />
            </div>
            {retryRequired && activeTask(task) && (
              <div className="context-card">
                <p>
                  The reply was unconfirmed. Inspect the refreshed task history
                  before retrying to avoid duplicate messages.
                </p>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={authorizeRetry}
                >
                  I checked; enable reply retry
                </button>
              </div>
            )}
            <div className="card-actions">
              <button
                type="submit"
                className="primary-button"
                disabled={
                  busy ||
                  retryRequired ||
                  !activeTask(task) ||
                  !replyText.trim()
                }
              >
                Send reply
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setReplyTask("")}
              >
                Close
              </button>
            </div>
          </form>
        )}
      </div>
      <div className="list-row-actions">
        {(activeTask(task) || replyText.trim()) && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => setReplyTask(task.id)}
          >
            {activeTask(task) ? "Reply" : "View draft"}
          </button>
        )}
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => handoff(task)}
        >
          <Icon name="handoff" size={14} /> Handoff
        </button>
        {activeTask(task) && (
          <button
            type="button"
            className="text-button small"
            disabled={busy}
            onClick={() => cancelTask(task.id)}
          >
            Cancel task
          </button>
        )}
      </div>
    </article>
  );
}
