import { test } from "node:test";
import assert from "node:assert/strict";
import { startVisiblePolling, type PollResult } from "./poll.ts";

function harness(initialVisible = true) {
  let visible = initialVisible;
  let now = 0;
  let timer: { callback: () => void; delay: number } | undefined;
  const calls: {
    current: () => boolean;
    settle: (result: PollResult) => void;
  }[] = [];
  const loop = startVisiblePolling({
    isVisible: () => visible,
    now: () => now,
    refresh: (current) =>
      new Promise<PollResult>((settle) => calls.push({ current, settle })),
    schedule: (callback, delay) => {
      assert.equal(timer, undefined, "only one scheduled poll");
      const scheduled = { callback, delay };
      timer = scheduled;
      return () => {
        if (timer === scheduled) timer = undefined;
      };
    },
  });
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  return {
    calls,
    loop,
    advance: (ms: number) => {
      now += ms;
    },
    delay: () => timer?.delay,
    visible: (next: boolean) => {
      visible = next;
      loop.syncVisibility();
    },
    fire: async () => {
      assert.ok(timer);
      const next = timer;
      timer = undefined;
      now += next.delay;
      next.callback();
      await flush();
    },
    settle: async (result: PollResult) => {
      const call = calls.at(-1);
      assert.ok(call);
      call.settle(result);
      await flush();
    },
  };
}
test("a hidden session starts no network requests and visibility resumes exactly once", async () => {
  const h = harness(false);
  assert.equal(h.delay(), undefined);
  h.visible(true);
  assert.equal(h.delay(), 0);
  h.visible(true);
  h.loop.syncVisibility();
  assert.equal(h.delay(), 0);
  await h.fire();
  assert.equal(h.calls.length, 1);
  assert.equal(h.delay(), undefined);
  await h.settle("success");
  assert.equal(h.delay(), 15000);
  h.visible(false);
  assert.equal(h.delay(), undefined);
  assert.equal(h.calls.length, 1);
  h.visible(true);
  assert.equal(h.delay(), 0);
  await h.fire();
  assert.equal(h.calls.length, 2);
  h.loop.stop();
  await h.settle("success");
  assert.equal(h.delay(), undefined);
});
test("errors back off 30s/60s/120s, success and explicit success reset to 15s", async () => {
  const h = harness();
  for (const delay of [30000, 60000, 120000, 120000]) {
    await h.fire();
    await h.settle("failure");
    assert.equal(h.delay(), delay);
    h.loop.syncVisibility();
    assert.equal(h.delay(), delay);
  }
  await h.fire();
  await h.settle("success");
  assert.equal(h.delay(), 15000);
  await h.fire();
  await h.settle("failure");
  assert.equal(h.delay(), 30000);
  h.loop.resetBackoff();
  assert.equal(h.delay(), 15000);
  h.visible(false);
  h.loop.resetBackoff();
  assert.equal(h.delay(), undefined);
  h.loop.stop();
});
test("hiding invalidates an in-flight read; foreground waits then requests one fresh snapshot", async () => {
  const h = harness();
  await h.fire();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].current(), true);
  h.visible(false);
  assert.equal(h.calls[0].current(), false);
  h.visible(true);
  assert.equal(h.delay(), undefined);
  assert.equal(h.calls[0].current(), false);
  h.loop.syncVisibility();
  assert.equal(h.calls.length, 1);
  await h.settle("skipped");
  assert.equal(h.delay(), 0);
  await h.fire();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].current(), true);
  await h.settle("skipped");
  assert.equal(h.delay(), 15000);
  h.loop.stop();
  assert.equal(h.delay(), undefined);
});

test("visibility toggles cannot bypass a failure deadline", async () => {
  const h = harness();
  await h.fire();
  await h.settle("failure");
  assert.equal(h.delay(), 30000);
  h.advance(5000);
  h.visible(false);
  assert.equal(h.delay(), undefined);
  h.advance(3000);
  h.visible(true);
  assert.equal(h.delay(), 22000);
  h.visible(false);
  h.visible(true);
  assert.equal(h.delay(), 22000);
  h.visible(false);
  h.advance(30000);
  h.visible(true);
  assert.equal(h.delay(), 0);
  await h.fire();
  await h.settle("success");
  assert.equal(h.delay(), 15000);
  h.loop.stop();
});

test("an admitted read failing while hidden still backs off; explicit success supersedes it", async () => {
  const h = harness();
  await h.fire();
  h.visible(false);
  h.visible(true);
  await h.settle("failure");
  assert.equal(h.delay(), 30000);
  await h.fire();
  h.visible(false);
  h.loop.resetBackoff();
  h.visible(true);
  await h.settle("failure");
  assert.equal(h.delay(), 0);
  await h.fire();
  await h.settle("success");
  assert.equal(h.delay(), 15000);
  h.loop.stop();
});
