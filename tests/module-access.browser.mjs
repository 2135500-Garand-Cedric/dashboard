import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

test(
  "module navigation, independent onboarding, read-only tasks and mobile shell respect grants",
  {
    skip: process.env.RUN_MODULE_ACCESS_BROWSER_TEST !== "1",
    timeout: 180000,
  },
  async () => {
    const fixture = JSON.parse(
      readFileSync("/tmp/module-access-fixture.json", "utf8"),
    );
    const { chromium } = createRequire(import.meta.url)(
      process.env.PLAYWRIGHT_MODULE || "playwright",
    );
    const browser = await chromium.launch();
    const base = process.env.AUTH_TEST_URL || "http://localhost:3005";
    async function pageFor(actor) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      });
      await context.addCookies([
        { name: "next-auth.session-token", value: actor.token, url: base },
      ]);
      await context.route("https://www.youtube.com/**", (route) =>
        route.abort(),
      );
      await context.route("https://www.googleapis.com/**", (route) =>
        route.abort(),
      );
      return context.newPage();
    }
    try {
      const finance = await pageFor(fixture.narrow.finance);
      await finance.goto(base + "/finance");
      await finance
        .getByRole("heading", { name: /financial overview/i })
        .waitFor();
      assert.ok(!finance.url().includes("onboarding"));
      assert.equal(
        await finance
          .getByRole("link", { name: "All Work", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await finance
          .getByRole("link", { name: "Japanese Practice", exact: true })
          .count(),
        0,
      );
      const calendar = await pageFor(fixture.narrow.calendar);
      const deniedRequests = [];
      calendar.on("response", (response) => {
        if (response.status() === 403) deniedRequests.push(response.url());
      });
      await calendar.goto(base + "/events");
      await calendar
        .getByRole("button", { name: "New event", exact: true })
        .click();
      await calendar.getByRole("dialog").waitFor();
      assert.equal(
        await calendar
          .getByText("Choose a task to link", { exact: true })
          .count(),
        0,
      );
      assert.deepEqual(deniedRequests, []);
      const reader = await pageFor(fixture.actors[2]);
      await reader.goto(`${base}/todos/${fixture.readerTaskId}`);
      await reader
        .getByRole("heading", { name: "Read only task fixture", exact: true })
        .waitFor();
      assert.equal(
        await reader
          .getByRole("button", { name: "Save changes", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await reader
          .getByRole("button", { name: "Archive task", exact: true })
          .count(),
        0,
      );
      await reader.goto(base + "/events");
      await reader
        .getByRole("heading", { name: "Calendar", exact: true, level: 1 })
        .waitFor();
      assert.equal(
        await reader
          .getByRole("button", { name: "New event", exact: true })
          .count(),
        0,
      );
      await finance.setViewportSize({ width: 390, height: 844 });
      await finance.goto(base + "/finance/expenses");
      await finance
        .getByRole("heading", { name: "Expenses", exact: true })
        .waitFor();
      assert.equal(
        await finance.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 2,
        ),
        false,
      );
      await finance.getByRole("button", { name: "Open navigation" }).click();
      await finance
        .getByRole("link", { name: "Finance", exact: true })
        .waitFor({ state: "visible" });
    } finally {
      await browser.close();
    }
  },
);
