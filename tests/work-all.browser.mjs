import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { encode } from "next-auth/jwt";

test(
  "Tasks uses a single list with direct filters and unfiltered Today on phone and desktop",
  {
    skip: process.env.RUN_WORK_ALL_BROWSER_TEST !== "1",
    timeout: 180000,
  },
  async () => {
    const { chromium } = createRequire(import.meta.url)("playwright");
    const browser = await chromium.launch({ headless: true });
    const base = process.env.WORK_BROWSER_BASE_URL ?? "http://localhost:3002";
    const context = await browser.newContext({ colorScheme: "dark" });
    const token =
      process.env.WORK_BROWSER_SESSION_TOKEN ??
      (await encode({
        secret: "disposable-work-browser-test-secret-not-for-production",
        maxAge: 600,
        token: {
          githubId: "89470930",
          provider: "github",
          ownerAuthVersion: 1,
        },
      }));
    await context.addCookies([
      { name: "next-auth.session-token", value: token, url: base },
    ]);
    await context.route(`${base}/api/youtube**`, (route) =>
      route.fulfill({ json: { items: [] } }),
    );
    await context.route("https://www.youtube.com/**", (route) => route.abort());
    const tasks = [];
    let type;
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      const prefix = `Clean work ${randomUUID().slice(0, 8)}`;
      const createdType = await context.request.post(
        `${base}/api/activity-types`,
        {
          data: { name: prefix, color: "#3b82f6" },
        },
      );
      assert.ok(createdType.ok());
      type = await createdType.json();
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(
          `${base}/todos?q=${encodeURIComponent(prefix)}&activityType=${type.id}`,
        );
        await page
          .getByRole("heading", { name: "Tasks", exact: true })
          .waitFor();
        await page.getByRole("link", { name: "New task", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/todos/new");
        const form = page.getByRole("form", { name: "New task", exact: true });
        await form
          .getByRole("combobox", { name: "Task activity type", exact: true })
          .locator(`option[value="${type.id}"]`)
          .waitFor({ state: "attached" });
        assert.equal(
          await form
            .getByRole("combobox", { name: "Task activity type", exact: true })
            .inputValue(),
          String(type.id),
        );
        const title = `${prefix} ${viewport.width}`;
        await form
          .getByRole("textbox", { name: "Title", exact: true })
          .fill(title);
        await form
          .getByLabel("Task deadline", { exact: true })
          .fill("2000-01-01");
        const [saved] = await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === "/api/todos" &&
              response.request().method() === "POST",
          ),
          form
            .getByRole("button", { name: "Create task", exact: true })
            .click(),
        ]);
        assert.equal(saved.status(), 201);
        const task = await saved.json();
        tasks.push(task.id);
        for (const field of [
          "contextId",
          "tags",
          "company",
          "course",
          "rewardXp",
          "rewardCoins",
          "waitingOnContactId",
        ])
          assert.equal(Object.hasOwn(task, field), false);
        await page.waitForURL((url) => url.pathname === "/todos");
        await page.locator(`[data-open-task="${task.id}"]`).first().click();
        await page.waitForURL((url) => url.pathname === `/todos/${task.id}`);
        const details = page.locator(".task-details");
        await details
          .getByRole("heading", { name: title, exact: true })
          .waitFor();
        await details.getByRole("button", { name: /Back/ }).click();
        await page.waitForURL((url) => url.pathname === "/todos");
        const item = page.locator(`[data-open-task="${task.id}"]`);
        await item.waitFor();
        const views = page.getByRole("navigation", { name: "Tasks views" });
        await views.getByRole("link", { name: "Today", exact: true }).click();
        await page.waitForURL(
          (url) =>
            url.pathname === "/my-work" &&
            !url.searchParams.has("activityType"),
        );
        assert.equal(
          await page.getByText("Planning filters", { exact: true }).count(),
          0,
        );
        const attention = page.getByRole("region", { name: "Needs attention" });
        const focus = page.getByRole("region", { name: "Today's focus" });
        await attention.locator(`[data-open-task="${task.id}"]`).waitFor();
        assert.equal(
          await attention.getByRole("link", { name: "View all" }).count(),
          0,
        );
        await focus
          .getByRole("button", { name: "Add task to today's focus" })
          .click();
        const picker = page.getByRole("dialog", {
          name: "Add to today's focus",
        });
        await picker
          .getByRole("textbox", { name: "Find a task to focus on" })
          .fill(title);
        await picker.getByRole("button", { name: new RegExp(title) }).click();
        await focus.locator(`[data-open-task="${task.id}"]`).waitFor();
        await attention
          .locator(`[data-open-task="${task.id}"]`)
          .waitFor({ state: "detached" });
        await views
          .getByRole("link", { name: "All tasks", exact: true })
          .click();
        await item.waitFor();
        await page.goto(`${base}/todos?mode=board&activityType=${type.id}`);
        await page.waitForURL((url) => !url.searchParams.has("mode"));
        await item.waitFor();
        assert.equal(
          await page.getByRole("region", { name: "Work board" }).count(),
          0,
        );
        assert.equal(
          await page.getByRole("button", { name: /Switch to .* view/ }).count(),
          0,
        );
        assert.equal(
          await page.getByRole("combobox", { name: "More task views" }).count(),
          0,
        );
        assert.equal(
          await page.getByRole("searchbox", { name: "Search work" }).count(),
          0,
        );
        assert.equal(
          await page.getByRole("button", { name: "Advanced filters" }).count(),
          0,
        );
        const fetchedTasks = [];
        const recordTasks = (request) => {
          if (new URL(request.url()).pathname === "/api/work-items")
            fetchedTasks.push(request.url());
        };
        page.on("request", recordTasks);
        const areas = page.getByLabel("Task areas", { exact: true });
        await areas
          .getByRole("button", { name: "Unclassified", exact: true })
          .click();
        await item.waitFor({ state: "detached" });
        await areas.getByRole("button", { name: prefix, exact: true }).click();
        await item.waitFor();
        const filters = page.getByLabel("Work views", { exact: true });
        assert.deepEqual(
          (await filters.getByRole("button").allTextContents()).map((label) =>
            label.replace(/[0-9]+$/, "").trim(),
          ),
          ["Active", "Overdue", "Waiting", "Completed"],
        );
        await filters.getByRole("button", { name: /^Completed/ }).click();
        await page.waitForURL(
          (url) => url.searchParams.get("status") === "DONE",
        );
        await filters.getByRole("button", { name: /^Waiting/ }).click();
        await page.waitForURL(
          (url) =>
            url.searchParams.get("planning") === "waiting" &&
            !url.searchParams.has("status"),
        );
        await filters.getByRole("button", { name: /^Overdue/ }).click();
        await page.waitForURL(
          (url) => url.searchParams.get("planning") === "overdue",
        );
        await item.waitFor();
        await page
          .getByRole("combobox", { name: "Group tasks" })
          .selectOption("activity");
        await page
          .getByRole("combobox", { name: "Sort work" })
          .selectOption("title");
        await page.waitForURL(
          (url) =>
            url.searchParams.get("group") === "activity" &&
            url.searchParams.get("sort") === "title",
        );
        await item.waitFor();
        // Give any delayed list fetch time to fire after the final view change.
        await assert.rejects(
          page.waitForRequest(
            (request) => new URL(request.url()).pathname === "/api/work-items",
            { timeout: 750 },
          ),
          { name: "TimeoutError" },
        );
        page.off("request", recordTasks);
        assert.deepEqual(fetchedTasks, []);
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
          ),
          false,
        );
      }
      // A larger snapshot exercises the rendered list independently of test database size.
      await page.route("**/api/work-items?**", async (route) => {
        const response = await route.fetch();
        const snapshot = await response.json();
        const fixture = snapshot.items.find((task) => task.id === tasks.at(-1));
        const items = Array.from({ length: 35 }, (_, index) => ({
          ...fixture,
          id: 2_000_000 + index,
          title: `Unpaginated task ${index + 1}`,
        }));
        await route.fulfill({
          response,
          json: { ...snapshot, items, total: items.length },
        });
      });
      await page.goto(`${base}/todos?activityType=${type.id}&page=2`);
      await page.waitForURL((url) => !url.searchParams.has("page"));
      const list = page.getByRole("region", { name: "Work list" });
      await list.getByText("Unpaginated task 35", { exact: true }).waitFor();
      assert.equal(await list.locator("[data-open-task]").count(), 35);
      assert.equal(
        await page.getByRole("navigation", { name: "Work pages" }).count(),
        0,
      );
      assert.deepEqual(errors, []);
    } finally {
      for (const id of tasks) {
        const response = await context.request.get(`${base}/api/todos/${id}`);
        if (!response.ok()) continue;
        const task = await response.json();
        const removed = await context.request.patch(`${base}/api/todos/${id}`, {
          data: { archived: true },
          headers: {
            "Idempotency-Key": randomUUID(),
            "If-Match": `"${task.revision}"`,
          },
        });
        assert.ok(removed.ok());
      }
      if (type)
        await context.request.delete(`${base}/api/activity-types/${type.id}`);
      await browser.close();
    }
  },
);
