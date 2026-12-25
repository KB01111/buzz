import { useLayoutEffect, useRef, type FormEvent } from "react";
import type { AgentInfo, Mode, Task, Thread } from "../contracts.ts";
import { availabilityLabel, availabilityTone, taskPeerId } from "./model.ts";
import {
  agentName,
  Avatar,
  Empty,
  formatDate,
  TaskBadge,
} from "./components.tsx";
import { Icon } from "./Icons.tsx";
interface ChatProps {
  thread: Thread;
  ownSendSequence: number;
  agents: AgentInfo[];
  tasks: Task[];
  ownerId: string | null;
  ownerName?: string;
  mode: Mode;
  busy: boolean;
  canSend: boolean;
  selectedHandoff?: Task;
  selectedRecipient?: AgentInfo;
  actionableAgents: AgentInfo[];
  draft: string;
  setDraft: (value: string) => void;
  setRecipient: (id: string) => void;
  handoff: (task: Task) => void;
  removeHandoff: () => void;
  send: (event: FormEvent) => void;
}
export function Chat({
  thread,
  ownSendSequence,
  agents,
  tasks,
  ownerId,
  ownerName,
  mode,
  busy,
  canSend,
  selectedHandoff,
  selectedRecipient,
  actionableAgents,
  draft,
  setDraft,
  setRecipient,
  handoff,
  removeHandoff,
  send,
}: ChatProps) {
  const conversation = useRef<HTMLElement>(null);
  const nearBottom = useRef(true);
  const lastThread = useRef("");
  const lastOwnSend = useRef(ownSendSequence);
  // Capture proximity before the next layout; a background update must not yank a reader from history.
  const updateNearBottom = (element: HTMLElement) => {
    nearBottom.current =
      element.scrollHeight - element.scrollTop - element.clientHeight <= 96;
  };
  useLayoutEffect(() => {
    const element = conversation.current;
    const switched = lastThread.current !== thread.id;
    const ownSend = lastOwnSend.current !== ownSendSequence;
    lastThread.current = thread.id;
    lastOwnSend.current = ownSendSequence;
    if (
      element &&
      (switched ||
        ownSend ||
        (thread.messages.length > 0 && nearBottom.current))
    ) {
      element.scrollTop = element.scrollHeight;
      nearBottom.current = true;
    }
  }, [thread.id, thread.messages.length, ownSendSequence]);
  return (
    <>
      <section
        ref={conversation}
        onScroll={(e) => updateNearBottom(e.currentTarget)}
        className="conversation"
        aria-label="Thread messages"
      >
        <div className="conversation-inner">
          <div className="conversation-intro">
            <div className="avatar" data-size="large">
              <Icon name="chat" size={24} />
            </div>
            <div>
              <h2>{thread.title}</h2>
              <p>
                Every message stays in this thread. Choose a recipient to ask
                one agent to act, or hand off a task with your own instructions.
              </p>
            </div>
          </div>
          <div className="date-divider">Conversation</div>
          {thread.messages.map((m) => {
            const a = agents.find((a) => a.id === m.agentId);
            const name =
              m.role === "user"
                ? (ownerName ?? "You")
                : m.role === "system"
                  ? "Workspace"
                  : (a?.name ?? "Unknown agent");
            const task = tasks.find((t) => t.id === m.taskId);
            return (
              <article className="message" key={m.id}>
                <Avatar
                  name={name}
                  kind={
                    m.role === "user"
                      ? "user"
                      : m.role === "system"
                        ? "system"
                        : a?.kind
                  }
                />
                <div className="message-content">
                  <div className="message-header">
                    <strong>{name}</strong>
                    {m.role === "agent" && (
                      <span
                        className="badge"
                        data-tone={mode === "demo" ? "accent" : "neutral"}
                      >
                        {mode === "demo" ? "Demo agent" : "Agent"}
                      </span>
                    )}
                    <time dateTime={m.createdAt}>
                      {formatDate(m.createdAt)}
                    </time>
                  </div>
                  <p className="message-text">{m.text}</p>
                  {task && (
                    <div className="message-meta">
                      <TaskBadge task={task} />
                      <button
                        type="button"
                        className="text-button small"
                        disabled={busy}
                        onClick={() => handoff(task)}
                      >
                        Handoff
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
          {!thread.messages.length && (
            <Empty icon="chat" title="Start the conversation">
              Write an explicit request and select the agent who should receive
              it.
            </Empty>
          )}
        </div>
      </section>
      <div className="composer-region">
        <form className="composer-shell" onSubmit={send}>
          {selectedHandoff && (
            <div className="composer-recipient">
              <Icon name="handoff" />
              <span className="truncate">
                Handoff ·{" "}
                {agentName(agents, taskPeerId(selectedHandoff, ownerId))}
              </span>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={removeHandoff}
              >
                Remove
              </button>
            </div>
          )}
          <div className="composer-recipient">
            <label htmlFor="recipient">Send to</label>
            <select
              id="recipient"
              value={selectedRecipient?.id ?? ""}
              onChange={(e) => setRecipient(e.target.value)}
              disabled={busy}
            >
              <option value="">Choose an agent</option>
              {actionableAgents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {availabilityLabel(a.availability)}
                </option>
              ))}
            </select>
          </div>
          <label className="sr-only" htmlFor="composer">
            Message
          </label>
          <textarea
            id="composer"
            placeholder={
              selectedHandoff
                ? "Describe what the next agent should do. No transcript is automatically shared."
                : "Write an instruction, question or task…"
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
          />
          <div className="composer-footer">
            <span>
              {selectedRecipient
                ? selectedRecipient.availability === "waiting"
                  ? "Waiting for agent activity"
                  : "Explicit recipient selected"
                : "Select a recipient before sending"}
            </span>
            <button
              type="submit"
              className="primary-button"
              disabled={!canSend}
            >
              {busy ? "Submitting…" : selectedHandoff ? "Send handoff" : "Send"}{" "}
              <Icon name="send" size={16} />
            </button>
          </div>
        </form>
        <p className="composer-note">
          {mode === "demo"
            ? "Demo actions are simulated locally."
            : "Sending submits a task; delivery and agent activity are separate states."}
        </p>
      </div>
    </>
  );
}
interface ContextProps {
  agents: AgentInfo[];
  visibleTasks: Task[];
  ownerId: string | null;
  busy: boolean;
  mode: Mode;
  modeBadge: string;
  detail?: string;
  navigate: (page: "agents" | "tasks" | "connections") => void;
  handoff: (task: Task) => void;
}
export function ContextPanel({
  agents,
  visibleTasks,
  ownerId,
  busy,
  mode,
  modeBadge,
  detail,
  navigate,
  handoff,
}: ContextProps) {
  return (
    <aside className="context-panel" aria-label="Conversation context">
      <div className="context-title">
        <span>Thread context</span>
        <Icon name="info" size={17} />
      </div>
      <div className="context-body">
        <section className="context-section">
          <div className="context-section-title">
            <span className="eyebrow">Agents in workspace</span>
            <button
              type="button"
              className="text-button small"
              disabled={busy}
              onClick={() => navigate("agents")}
            >
              View all
            </button>
          </div>
          {agents.map((a) => (
            <div className="agent-row" key={a.id}>
              <Avatar name={a.name} kind={a.kind} size="small" />
              <div className="agent-row-copy">
                <strong className="truncate">{a.name}</strong>
                <span className="muted">
                  {availabilityLabel(a.availability)}
                </span>
              </div>
              <span
                className="status-dot"
                data-tone={availabilityTone(a.availability)}
              />
            </div>
          ))}
        </section>
        <section className="context-section">
          <div className="context-section-title">
            <span className="eyebrow">Thread tasks</span>
            <button
              type="button"
              className="text-button small"
              disabled={busy}
              onClick={() => navigate("tasks")}
            >
              All tasks
            </button>
          </div>
          {visibleTasks.map((t) => (
            <div className="context-card" key={t.id}>
              <TaskBadge task={t} />
              <h3>{t.request}</h3>
              <p>{agentName(agents, taskPeerId(t, ownerId))}</p>
              <button
                type="button"
                className="text-button small"
                disabled={busy}
                onClick={() => handoff(t)}
              >
                Handoff
              </button>
            </div>
          ))}
          {!visibleTasks.length && (
            <p className="muted small">No submitted tasks in this thread.</p>
          )}
        </section>
        <section className="context-section">
          <span className="eyebrow">Connection</span>
          <div className="context-card">
            <h3>{modeBadge}</h3>
            <p>
              {mode === "demo"
                ? "External agents are not connected."
                : (detail ?? "No bridge status has been returned.")}
            </p>
            <button
              type="button"
              className="text-button small"
              disabled={busy}
              onClick={() => navigate("connections")}
            >
              Connection settings
            </button>
          </div>
        </section>
      </div>
    </aside>
  );
}
