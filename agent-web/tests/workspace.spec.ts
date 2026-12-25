import { expect, test } from "@playwright/test";
test("demo desktop requires an explicit recipient and renders submitted tasks", async ({
  page,
}) => {
  await page.goto("/");
  const messages = page.getByRole("region", { name: "Thread messages" });
  await expect(messages).toBeVisible();
  await expect(page.getByText("Demo only.", { exact: true })).toBeVisible();
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeDisabled();
  await page
    .getByLabel("Message", { exact: true })
    .fill("Review the launch plan");
  await expect(send).toBeDisabled();
  await page.getByLabel("Send to").selectOption({ index: 1 });
  await expect(send).toBeEnabled();
  await send.click();
  await expect(
    messages.getByText("Review the launch plan", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Message", { exact: true })).toBeEmpty();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("button", { name: /^Tasks/ }).click();
  await expect(
    page
      .locator("main")
      .getByRole("heading", { name: "Review the launch plan", exact: true }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Connect your agents", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Switch to light theme", exact: true })
    .click();
  await expect(page.locator(".buzz-workspace")).toHaveAttribute(
    "data-theme",
    "light",
  );
});
test("mobile threads open and use bottom navigation with no horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("button", { name: "New thread", exact: true }),
  ).toBeVisible();
  await page.locator(".thread-link").first().click();
  await expect(page.getByLabel("Message", { exact: true })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(nav).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(390);
  await nav.getByRole("button", { name: /^Inbox/ }).click();
  await expect(
    main.getByRole("heading", { name: "Inbox", exact: true }).first(),
  ).toBeVisible();
  await nav.getByRole("button", { name: "Threads", exact: true }).click();
  await expect(
    main.getByRole("button", { name: "New thread", exact: true }),
  ).toBeVisible();
});
test("new thread, explicit handoff and cancel preserve task boundaries", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const main = page.getByRole("main");
  await nav.getByRole("button", { name: "Threads", exact: true }).click();
  await main.getByRole("button", { name: "New thread", exact: true }).click();
  await page.getByLabel("Thread title").fill("Independent acceptance");
  await main
    .getByRole("button", { name: "Create thread", exact: true })
    .click();
  const messages = page.getByRole("region", { name: "Thread messages" });
  await expect(
    messages.getByRole("heading", { name: "Independent acceptance" }),
  ).toBeVisible();
  await page
    .getByLabel("Message", { exact: true })
    .fill("Private scope for first agent");
  await page.getByLabel("Send to").selectOption({ index: 1 });
  await main.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    messages.getByText("Private scope for first agent", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Message", { exact: true }).fill("Unsent thread draft");
  await messages.getByRole("button", { name: "Handoff", exact: true }).click();
  await expect(page.getByLabel("Message", { exact: true })).toBeEmpty();
  await expect(
    page.getByRole("button", { name: "Send handoff", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Message", { exact: true })
    .fill("Review only public summary");
  await page.getByLabel("Send to").selectOption({ index: 2 });
  await page.getByRole("button", { name: "Send handoff", exact: true }).click();
  await expect(
    messages.getByText("Review only public summary", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    "Unsent thread draft",
  );
  await nav.getByRole("button", { name: /^Tasks/ }).click();
  const row = main.locator("article").filter({
    has: page.getByRole("heading", {
      name: "Review only public summary",
      exact: true,
    }),
  });
  await expect(row.getByText("handoff", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Cancel task", exact: true }).click();
  await expect(row.getByText("Canceled", { exact: true })).toBeVisible();
});
test("uncertain non-idempotent reply requires reconciliation, never resends the old draft", async ({
  page,
}) => {
  const agentName = "M".repeat(300);
  const at = "2026-01-01T10:00:00Z";
  const snapshot = {
    mode: "live",
    generatedAt: at,
    ownerIdentity: { id: "owner", name: "Test owner" },
    agents: [
      {
        id: "agent-a",
        name: agentName,
        kind: "custom",
        description: "Fixture only",
        availability: "verified",
        capabilities: [],
        lastSeenAt: at,
      },
    ],
    threads: [
      {
        id: "thread-a",
        title: "Test thread",
        createdAt: at,
        updatedAt: at,
        participants: ["agent-a"],
        messages: [],
      },
    ],
    tasks: [
      {
        id: "task-a",
        threadId: "thread-a",
        agentId: "owner",
        fromAgentId: "agent-a",
        createdAt: at,
        updatedAt: at,
        status: "input_required",
        request: "Need clarification",
        source: "proactive",
      },
    ],
    connections: [],
  };
  let replyCount = 0;
  let refreshAllowed = true;
  await page.route("**/api/workspace", (route) =>
    route.fulfill({
      status: refreshAllowed ? 200 : 503,
      contentType: "application/json",
      body: JSON.stringify(
        refreshAllowed ? snapshot : { error: "Test mailbox unavailable" },
      ),
    }),
  );
  await page.route("**/api/reply", (route) => {
    expect(route.request().postDataJSON().taskId).toBe("task-a");
    replyCount++;
    refreshAllowed = false;
    return route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error:
          "The bridge operation is unconfirmed. Refresh the mailbox before retrying.",
        mutationOutcome: "unconfirmed",
      }),
    });
  });
  await page.goto("/");
  await page
    .getByRole("complementary", { name: "Workspace navigation" })
    .getByRole("button", { name: "Connect live bridge", exact: true })
    .click();
  await page.getByLabel("Workspace owner token").fill("test-fixture-only");
  await page
    .getByRole("dialog", { name: "Connect to your handoff bridge" })
    .getByRole("button", { name: "Connect", exact: true })
    .click();
  await expect(page.getByText("Live mode", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: /^Tasks/ })
    .click();
  const row = page.locator("main article").filter({
    has: page.getByRole("heading", {
      name: "Need clarification",
      exact: true,
    }),
  });
  await row.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByLabel(`Reply to ${agentName}`).fill("My original reply");
  await row.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("unconfirmed");
  await expect(
    row.getByRole("button", { name: "Reply", exact: true }),
  ).toBeDisabled();
  await expect(
    row.getByRole("button", { name: "Cancel task", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel(`Reply to ${agentName}`)).toHaveCount(0);
  expect(replyCount).toBe(1);
  refreshAllowed = true;
  await page
    .getByRole("button", { name: "Refresh workspace", exact: true })
    .click();
  await expect(
    row.getByRole("button", { name: "Reply", exact: true }),
  ).toBeEnabled();
  await row.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel(`Reply to ${agentName}`)).toBeEmpty();
  await expect(
    row.getByRole("button", { name: "Send reply", exact: true }),
  ).toBeDisabled();
  expect(replyCount).toBe(1);
  await expect(row.getByText(agentName, { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Handoff", exact: true }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Conversation context" })
      .locator(".context-card")
      .getByText(agentName, { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText(`Handoff · ${agentName}`)).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText(`Handoff · ${agentName}`)).toHaveCount(0);
});
test("live creation opens the returned ID and accepted dispatch retires its key", async ({
  page,
}) => {
  const at = "2026-01-01T10:00:00Z";
  const created = {
    id: "created",
    title: "Created thread",
    createdAt: at,
    updatedAt: at,
    participants: [],
    messages: [],
  };
  const snapshot = {
    mode: "live",
    generatedAt: at,
    ownerIdentity: { id: "owner", name: "Test owner" },
    agents: [
      {
        id: "agent-a",
        name: "Test agent",
        kind: "custom",
        description: "Fixture only",
        availability: "verified",
        capabilities: [],
        lastSeenAt: at,
      },
    ],
    threads: [
      { ...created, id: "newer", title: "Unrelated newer thread" },
      created,
    ],
    tasks: [],
    connections: [],
  };
  let createdThread = false;
  const keys: string[] = [];
  await page.route("**/api/workspace", (route) =>
    route.fulfill({
      json: { ...snapshot, threads: createdThread ? snapshot.threads : [] },
    }),
  );
  await page.route("**/api/threads", (route) => {
    createdThread = true;
    return route.fulfill({
      json: { ...snapshot, createdThreadId: created.id },
    });
  });
  await page.route("**/api/dispatch", (route) => {
    keys.push(route.request().postDataJSON().idempotencyKey);
    if (keys.length === 3) return route.fulfill({ json: snapshot });
    return route.fulfill({
      status: 503,
      json: {
        error: "Refresh the workspace",
        mutationOutcome: keys.length === 1 ? "confirmed" : "unconfirmed",
      },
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
  await dialog.getByLabel("Workspace owner token").fill("test-fixture-only");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Live mode", { exact: true })).toBeVisible();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "New thread", exact: true }).click();
  await main.getByLabel("Thread title").fill(created.title);
  await main
    .getByRole("button", { name: "Create thread", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Thread messages" })
      .getByRole("heading", { name: created.title }),
  ).toBeVisible();
  const draft = main.getByLabel("Message", { exact: true });
  const send = main.getByRole("button", { name: "Send", exact: true });
  const refresh = page.getByRole("button", {
    name: "Refresh workspace",
    exact: true,
  });
  await main.getByLabel("Send to").selectOption("agent-a");
  await draft.fill("Repeat this request");
  await send.click();
  await expect(main.getByRole("alert")).toContainText("Refresh the workspace");
  await expect(draft).toBeEmpty();
  await refresh.click();
  await draft.fill("Repeat this request");
  await send.click();
  await expect(main.getByRole("alert")).toContainText("Refresh the workspace");
  await expect(draft).toHaveValue("Repeat this request");
  await refresh.click();
  await send.click();
  await expect(draft).toBeEmpty();
  expect(keys).toHaveLength(3);
  expect(keys[0]).not.toBe(keys[1]);
  expect(keys[1]).toBe(keys[2]);
});
