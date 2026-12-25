export type Mode = "demo" | "live";
export type Availability =
  | "demo"
  | "setup_required"
  | "waiting"
  | "verified"
  | "unavailable";
export interface AgentInfo {
  id: string;
  name: string;
  kind: "dot" | "muse" | "grok" | "custom";
  description: string;
  availability: Availability;
  capabilities: string[];
  lastSeenAt: string | null;
}
export interface Message {
  id: string;
  threadId: string;
  role: "user" | "agent" | "system";
  agentId?: string;
  text: string;
  createdAt: string;
  taskId?: string;
}
export interface Thread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  participants: string[];
  messages: Message[];
}
export type TaskStatus =
  | "submitted"
  | "working"
  | "input_required"
  | "completed"
  | "failed"
  | "canceled"
  | "expired";
export interface Task {
  id: string;
  threadId: string;
  agentId: string;
  fromAgentId: string;
  createdAt: string;
  updatedAt: string;
  status: TaskStatus;
  request: string;
  response?: string;
  source: "dispatch" | "handoff" | "proactive";
  parentTaskId?: string;
  failure?: string;
}
export interface ConnectionInfo {
  id: string;
  agentId?: string;
  label: string;
  kind: "bridge" | "relay" | "dot" | "muse" | "grok" | "custom";
  state: Availability;
  detail: string;
  setupUrl?: string;
  lastCheckedAt?: string;
}
export interface WorkspaceSnapshot {
  mode: Mode;
  agents: AgentInfo[];
  threads: Thread[];
  tasks: Task[];
  connections: ConnectionInfo[];
  generatedAt: string;
  ownerIdentity: { id: string; name: string } | null;
  notice?: string;
}
export interface DispatchInput {
  threadId: string;
  agentId: string;
  text: string;
  idempotencyKey: string;
}
export interface HandoffInput extends DispatchInput {
  parentTaskId: string;
}
export interface WorkspaceApi {
  getSnapshot(): Promise<WorkspaceSnapshot>;
  /** Return the updated snapshot and the ID of the newly created thread. */
  createThread(input: {
    title: string;
  }): Promise<WorkspaceSnapshot & { createdThreadId: string }>;
  dispatch(input: DispatchInput): Promise<WorkspaceSnapshot>;
  handoff(input: HandoffInput): Promise<WorkspaceSnapshot>;
  reply(input: { taskId: string; text: string }): Promise<WorkspaceSnapshot>;
  cancelTask(id: string): Promise<WorkspaceSnapshot>;
}
