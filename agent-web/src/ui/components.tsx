import { useState, type ReactNode } from "react";
import type {
  AgentInfo,
  Availability,
  Mode,
  Task,
  WorkspaceSnapshot,
} from "../contracts.ts";
import {
  availabilityLabel,
  availabilityTone,
  taskLabel,
  taskTone,
} from "./model.ts";
import { Icon, type IconName } from "./Icons.tsx";
export const formatDate = (date: string) => {
  const d = new Date(date);
  return Number.isNaN(d.getTime())
    ? "Unknown time"
    : new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(d);
};
export const agentName = (list: AgentInfo[], id?: string) =>
  list.find((a) => a.id === id)?.name ?? (id ? "Unknown agent" : "Workspace");
export function Avatar({
  name,
  kind,
  size = "normal",
}: {
  name: string;
  kind?: AgentInfo["kind"] | "user" | "system";
  size?: "normal" | "small" | "large";
}) {
  return (
    <span
      aria-hidden="true"
      className="avatar"
      data-color={
        kind === "grok"
          ? "orange"
          : kind === "muse"
            ? "green"
            : kind === "user" || kind === "system"
              ? "neutral"
              : undefined
      }
      data-size={size}
    >
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p.charAt(0).toUpperCase())
        .join("") || "?"}
    </span>
  );
}
export const AvailabilityBadge = ({ state }: { state: Availability }) => (
  <span className="badge" data-tone={availabilityTone(state)}>
    <span className="status-dot" data-tone={availabilityTone(state)} />
    {availabilityLabel(state)}
  </span>
);
export const TaskBadge = ({ task }: { task: Task }) => (
  <span className="badge" data-tone={taskTone(task.status)}>
    <span className="status-dot" data-tone={taskTone(task.status)} />
    {taskLabel(task.status)}
  </span>
);
export const Empty = ({
  icon,
  title,
  children,
}: {
  icon: IconName;
  title: string;
  children: ReactNode;
}) => (
  <div className="empty-state">
    <Icon name={icon} size={29} />
    <h3>{title}</h3>
    <p>{children}</p>
  </div>
);
export const PageTitle = ({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) => (
  <div className="page-title">
    <div>
      <h2>{title}</h2>
      <p>{subtitle}</p>
    </div>
    {children}
  </div>
);
export function safeSetupUrl(value?: string) {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}
export function SetupGuide({
  connections,
  mode,
}: {
  connections: WorkspaceSnapshot["connections"];
  mode: Mode;
}) {
  const endpoint = safeSetupUrl(
    connections.find((c) => c.kind === "bridge")?.setupUrl,
  );
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const copy = async () => {
    if (!endpoint) return;
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopied(true);
      setCopyError("");
    } catch {
      setCopyError(
        "Copy unavailable. Select the endpoint text to copy it manually.",
      );
    }
  };
  return (
    <article className="surface-card setup-guide" style={{ marginBottom: 16 }}>
      <div>
        <h3>Connect your agents</h3>
        <p>
          Each agent needs a separately provisioned credential and explicitly
          authorized access. No personal account or chat history is connected
          automatically.
        </p>
      </div>
      {endpoint && mode === "live" ? (
        <div className="form-field">
          <label htmlFor="mcp-endpoint">MCP endpoint</label>
          <div className="endpoint-row">
            <input id="mcp-endpoint" readOnly value={endpoint} />
            <button
              type="button"
              className="secondary-button"
              onClick={() => void copy()}
            >
              {copied ? "Copied" : "Copy URL"}
            </button>
          </div>
          {copyError && (
            <span role="alert" className="small">
              {copyError}
            </span>
          )}
        </div>
      ) : (
        <p className="small">
          MCP endpoint is not reported by the configured bridge. Configure the
          bridge before connecting an agent.
        </p>
      )}
      <div className="setup-steps">
        <div>
          <span className="badge">1</span>
          <div>
            <h3>Provision access</h3>
            <p>
              Generate one agent credential in the bridge administrator setup.
              Enter it only in that consumer's connector; never share
              administrator or other agent credentials.
            </p>
          </div>
        </div>
        <div>
          <span className="badge">2</span>
          <div>
            <h3>Configure the consumer</h3>
            <p>
              <strong>Dot:</strong> configure and independently review OAuth MCP
              on the separately operated bridge. Use a custom MCP connector only
              where your ChatGPT account and plan permit it; this workspace does
              not install or authorize that connector. <strong>Muse:</strong>{" "}
              use its custom MCP connector with the agent API key. Both pull
              their mailbox during an authorized interaction or schedule; there
              is no remote wake guarantee.
            </p>
            <p>
              <strong>Grok:</strong> use an optional managed xAI API integration
              configured by the bridge operator, not a consumer Grok account.
            </p>
          </div>
        </div>
        <div>
          <span className="badge">3</span>
          <div>
            <h3>Verify a round trip</h3>
            <p>
              Open the intended consumer agent and ask it to list its inbox,
              claim the task you send from Buzz, and post its result. Check the
              actual task history here. Verified activity is evidence of a
              bridge interaction, not proof the agent is online now.
            </p>
          </div>
        </div>
      </div>
      <p className="small">
        Direct consumer conversation history is unavailable; only explicitly
        shared workspace tasks and messages appear here.
      </p>
    </article>
  );
}
