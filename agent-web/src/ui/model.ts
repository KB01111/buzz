import type { AgentInfo, Availability, Task } from "../contracts.ts";
const availability: Record<Availability, string> = {
  demo: "Demo",
  setup_required: "Setup required",
  waiting: "Waiting for activity",
  verified: "Activity verified",
  unavailable: "Unavailable",
};
const tasks: Record<Task["status"], string> = {
  submitted: "Submitted",
  working: "Working",
  input_required: "Needs input",
  completed: "Completed",
  failed: "Failed",
  canceled: "Canceled",
  expired: "Expired",
};
export const availabilityLabel = (state: Availability) => availability[state];
export const taskLabel = (status: Task["status"]) => tasks[status];
export const availabilityTone = (state: Availability) =>
  state === "verified"
    ? "success"
    : state === "setup_required" || state === "waiting"
      ? "warning"
      : state === "unavailable"
        ? "danger"
        : "accent";
export const taskTone = (state: Task["status"]) =>
  state === "completed"
    ? "success"
    : state === "failed" || state === "expired"
      ? "danger"
      : state === "input_required"
        ? "warning"
        : state === "working" || state === "submitted"
          ? "accent"
          : "neutral";
export const canAddress = (
  agent: Pick<AgentInfo, "id" | "availability">,
  ownerId: string | null,
) =>
  agent.id !== ownerId &&
  (agent.availability === "demo" ||
    agent.availability === "verified" ||
    agent.availability === "waiting");
export interface Intent {
  threadId: string;
  agentId: string;
  text: string;
  parentTaskId?: string;
}
export interface IntentToken {
  key: string;
  input: Intent;
}
export function intentKey(
  previous: IntentToken | undefined,
  input: Intent,
  create: () => string,
): IntentToken {
  const prior = previous?.input;
  if (
    previous &&
    prior?.threadId === input.threadId &&
    prior.agentId === input.agentId &&
    prior.text === input.text &&
    prior.parentTaskId === input.parentTaskId
  )
    return previous;
  return { key: create(), input: { ...input } };
}
export const taskPeerId = (task: Task, ownerId: string | null) =>
  task.agentId === ownerId ? task.fromAgentId : task.agentId;
export const activeTask = (task: Task) =>
  ["submitted", "working", "input_required"].includes(task.status);
