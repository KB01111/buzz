import { test } from "node:test";
import assert from "node:assert/strict";
import {
  availabilityLabel,
  taskLabel,
  canAddress,
  intentKey,
} from "./model.ts";
test("verified activity is not a claim that an agent is currently online", () => {
  assert.equal(availabilityLabel("verified"), "Activity verified");
  assert.equal(availabilityLabel("waiting"), "Waiting for activity");
  assert.equal(availabilityLabel("setup_required"), "Setup required");
  assert.equal(availabilityLabel("demo"), "Demo");
  assert.equal(availabilityLabel("unavailable"), "Unavailable");
});
test("task states describe actual known delivery, not a fictional response", () => {
  assert.equal(taskLabel("submitted"), "Submitted");
  assert.equal(taskLabel("working"), "Working");
  assert.equal(taskLabel("input_required"), "Needs input");
  assert.equal(taskLabel("failed"), "Failed");
  assert.equal(taskLabel("completed"), "Completed");
  assert.equal(taskLabel("canceled"), "Canceled");
  assert.equal(taskLabel("expired"), "Expired");
});
test("composer never addresses the current bridge identity or an unconfigured agent", () => {
  assert.equal(
    canAddress({ id: "agent-1", availability: "verified" }, "agent-1"),
    false,
  );
  assert.equal(
    canAddress({ id: "agent-2", availability: "setup_required" }, null),
    false,
  );
  assert.equal(
    canAddress({ id: "agent-2", availability: "unavailable" }, null),
    false,
  );
  assert.equal(
    canAddress({ id: "agent-2", availability: "waiting" }, null),
    true,
  );
  assert.equal(canAddress({ id: "agent-2", availability: "demo" }, null), true);
});
test("retry uses the same intent key only for the same recipient, thread, content and handoff", () => {
  const request = {
    threadId: "t1",
    agentId: "a1",
    text: "review this",
    parentTaskId: undefined,
  };
  let calls = 0;
  const uuid = () => `key-${++calls}`;
  const first = intentKey(undefined, request, uuid);
  assert.equal(intentKey(first, request, uuid).key, first.key);
  assert.notEqual(
    intentKey(first, { ...request, agentId: "a2" }, uuid).key,
    first.key,
  );
  assert.notEqual(
    intentKey(first, { ...request, text: "review it" }, uuid).key,
    first.key,
  );
  assert.notEqual(
    intentKey(first, { ...request, threadId: "t2" }, uuid).key,
    first.key,
  );
  assert.notEqual(
    intentKey(first, { ...request, parentTaskId: "p1" }, uuid).key,
    first.key,
  );
});
