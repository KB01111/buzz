import { expect, test } from "@playwright/test";

test("live workspace pauses hidden polling, resumes immediately, and manual refresh still works", async ({
  page,
}) => {
  const at = "2026-01-01T10:00:00Z";
  const snapshot = {
    mode: "live",
    generatedAt: at,
    ownerIdentity: { id: "owner", name: "Operator" },
    agents: [],
    threads: [],
    tasks: [],
    connections: [],
  };
  let reads = 0;
  await page.route("**/api/workspace", (route) => {
    reads++;
    return route.fulfill({ json: snapshot });
  });
  await page.addInitScript(() => {
    let visible = true;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (visible ? "visible" : "hidden"),
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => !visible,
    });
    window.addEventListener("buzz-test-visibility", (event) => {
      visible = (event as CustomEvent<boolean>).detail;
      document.dispatchEvent(new Event("visibilitychange"));
      if (visible) window.dispatchEvent(new Event("focus"));
    });
  });
  await page.clock.install();
  await page.goto("/");
  await page
    .getByRole("complementary", { name: "Workspace navigation" })
    .getByRole("button", { name: "Connect live bridge", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Connect to your handoff bridge",
  });
  await dialog.getByLabel("Workspace owner token").fill("fixture-only");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Live mode", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New thread", exact: true }).last(),
  ).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
  const visibility = async (visible: boolean) =>
    page.evaluate(
      (value) =>
        window.dispatchEvent(
          new CustomEvent("buzz-test-visibility", { detail: value }),
        ),
      visible,
    );
  await visibility(false);
  const before = reads;
  await page.clock.runFor(45000);
  expect(reads).toBe(before);
  await visibility(true);
  await page.clock.runFor(1);
  await expect.poll(() => reads).toBe(before + 1);
  await expect(
    page.getByRole("button", { name: "Refresh workspace", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Refresh workspace", exact: true })
    .click();
  await expect.poll(() => reads).toBe(before + 2);
});

test("failed initial read while hidden keeps manual refresh available before the backoff deadline", async ({
  page,
}) => {
  const at = "2026-01-01T10:00:00Z";
  const snapshot = {
    mode: "live",
    generatedAt: at,
    ownerIdentity: { id: "owner", name: "Operator" },
    agents: [],
    threads: [],
    tasks: [],
    connections: [],
  };
  let reads = 0;
  let finishSecond: () => void = () => {};
  let secondSettled = false;
  await page.route("**/api/workspace", async (route) => {
    reads++;
    if (reads === 2) {
      await new Promise<void>((resolve) => {
        finishSecond = resolve;
      });
      await route.fulfill({
        status: 503,
        json: { error: "Fixture failed while hidden" },
      });
      secondSettled = true;
    } else await route.fulfill({ json: snapshot });
  });
  await page.addInitScript(() => {
    let visible = true;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (visible ? "visible" : "hidden"),
    });
    window.addEventListener("buzz-test-visibility", (event) => {
      visible = (event as CustomEvent<boolean>).detail;
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });
  await page.goto("/");
  await page
    .getByRole("complementary", { name: "Workspace navigation" })
    .getByRole("button", { name: "Connect live bridge", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Connect to your handoff bridge",
  });
  await dialog.getByLabel("Workspace owner token").fill("fixture-only");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Live mode", { exact: true })).toBeVisible();
  await expect.poll(() => reads).toBe(2);
  const visibility = async (visible: boolean) =>
    page.evaluate(
      (value) =>
        window.dispatchEvent(
          new CustomEvent("buzz-test-visibility", { detail: value }),
        ),
      visible,
    );
  await visibility(false);
  finishSecond();
  await expect.poll(() => secondSettled).toBe(true);
  await visibility(true);
  const refresh = page.getByRole("button", {
    name: "Refresh workspace",
    exact: true,
  });
  await expect(refresh).toBeEnabled();
  expect(reads).toBe(2);
  await refresh.click();
  await expect.poll(() => reads).toBe(3);
  await expect(
    page.getByText("Fixture failed while hidden", { exact: false }),
  ).toHaveCount(0);
});
