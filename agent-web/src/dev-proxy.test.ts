import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceProxyTarget } from "./dev-proxy.ts";

test("dev proxy defaults to loopback port and accepts configured BFF port", () => {
  assert.equal(workspaceProxyTarget(undefined), "http://127.0.0.1:4178");
  assert.equal(workspaceProxyTarget("4218"), "http://127.0.0.1:4218");
});
test("dev proxy never interprets arbitrary URLs or invalid ports as a target", () => {
  for (const invalid of [
    "0",
    "65536",
    "localhost:4178",
    "https://example.com",
    "12/other",
    "",
  ]) {
    assert.throws(() => workspaceProxyTarget(invalid), /port/i);
  }
});
