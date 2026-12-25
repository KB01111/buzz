export type PollResult = "success" | "failure" | "skipped";
const CADENCE = 15_000;
const MAX_FAILURES = 3;

interface Options {
  isVisible: () => boolean;
  now: () => number;
  refresh: (isCurrent: () => boolean) => Promise<PollResult>;
  // One cancellable timeout, not a repeating interval.
  schedule: (callback: () => void, delay: number) => () => void;
}

/** Visible-only, completion-paced mailbox reads. A hidden read can finish but
 * cannot publish its response or start a second read on foreground return. */
export function startVisiblePolling(options: Options) {
  let visible = options.isVisible();
  let stopped = false;
  let running = false;
  let resumeRequested = false;
  let epoch = 0;
  let resetEpoch = 0;
  let failures = 0;
  let failureDeadline = 0;
  let cancelTimer: (() => void) | undefined;

  const cancel = () => {
    cancelTimer?.();
    cancelTimer = undefined;
  };
  const remainingBackoff = () => Math.max(0, failureDeadline - options.now());
  const schedule = (delay: number) => {
    cancel();
    if (stopped || !visible || running) return;
    cancelTimer = options.schedule(() => {
      cancelTimer = undefined;
      void tick();
    }, delay);
  };
  const syncVisibility = () => {
    if (stopped) return;
    const next = options.isVisible();
    if (next === visible) return;
    visible = next;
    epoch++;
    cancel();
    resumeRequested = next && running;
    if (next && !running) schedule(remainingBackoff());
  };
  async function tick() {
    syncVisibility();
    if (stopped || !visible || running) return;
    const remaining = remainingBackoff();
    if (remaining > 0) {
      schedule(remaining);
      return;
    }
    running = true;
    const admittedEpoch = epoch;
    const admittedReset = resetEpoch;
    const isCurrent = () =>
      !stopped && visible && options.isVisible() && epoch === admittedEpoch;
    let result: PollResult = "failure";
    try {
      result = await options.refresh(isCurrent);
    } catch {
      // Unexpected adapter rejection is still a failed read, not a tight retry.
    }
    if (!stopped && admittedReset === resetEpoch) {
      // A genuine failed network read still counts if the tab hid before
      // completion. Otherwise frequent hide/show could defeat backoff.
      // A superseded read reports skipped, and later explicit success wins.
      if (result === "failure") {
        failures = Math.min(failures + 1, MAX_FAILURES);
        failureDeadline = options.now() + CADENCE * 2 ** failures;
      } else if (result === "success" && isCurrent()) {
        failures = 0;
        failureDeadline = 0;
      }
    }
    running = false;
    if (resumeRequested) {
      resumeRequested = false;
      schedule(remainingBackoff());
    } else {
      schedule(Math.max(CADENCE, remainingBackoff()));
    }
  }

  schedule(0);
  return {
    syncVisibility,
    // A verified manual refresh/mutation is fresh work; restart the normal cadence.
    resetBackoff() {
      resetEpoch++;
      failures = 0;
      failureDeadline = 0;
      if (!running) schedule(CADENCE);
    },
    stop() {
      stopped = true;
      epoch++;
      cancel();
    },
  };
}
