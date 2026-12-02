import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
test(
  "split statement entry, exact totals, saved progress, period editing and phone controls",
  {
    skip: process.env.RUN_STATEMENT_ALLOCATIONS_BROWSER_TEST !== "1",
    timeout: 180000,
  },
  async () => {
    const fixture = JSON.parse(
      readFileSync("/tmp/statement-browser-fixture.json", "utf8"),
    );
    const { chromium } = createRequire(import.meta.url)(
      process.env.PLAYWRIGHT_MODULE || "playwright",
    );
    const browser = await chromium.launch();
    const base = process.env.AUTH_TEST_URL || "http://localhost:3002";
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      });
      await context.addCookies([
        { name: "next-auth.session-token", value: fixture.token, url: base },
      ]);
      await context.route("**/api/youtube**", (route) =>
        route.fulfill({ json: [] }),
      );
      await context.route("https://www.youtube.com/**", (route) =>
        route.abort(),
      );
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${base}/finance/imports/${fixture.batchId}`);
      const filter = page.getByLabel("Statement row filter");
      await filter.waitFor();
      assert.equal(await filter.inputValue(), "UNMATCHED");
      await page
        .getByLabel("Row 1 allocation 1 record")
        .selectOption(String(fixture.transferId));
      assert.equal(
        await page
          .getByRole("button", { name: "Save matches", exact: true })
          .isDisabled(),
        true,
      );
      await page
        .getByRole("button", { name: "Add another record", exact: true })
        .click();
      await page
        .getByLabel("Row 1 allocation 2 record")
        .selectOption(String(fixture.expenseId));
      const save = page.getByRole("button", {
        name: "Save matches",
        exact: true,
      });
      assert.equal(await save.isEnabled(), true);
      await page.getByLabel("Row 1 allocation 2 amount").fill("5.01");
      assert.equal(await save.isDisabled(), true);
      await page.getByLabel("Row 1 allocation 2 amount").fill("5.00");
      await save.click();
      await page.getByText("No rows in this view.", { exact: true }).waitFor();
      assert.equal(
        await page.getByRole("progressbar").getAttribute("aria-valuenow"),
        "1",
      );
      await filter.selectOption("ALL");
      await page.getByRole("link", { name: /Browser transfer fee/ }).waitFor();
      await page
        .getByRole("link", { name: /Browser savings transfer/ })
        .waitFor();
      await page
        .getByRole("button", { name: "Edit period", exact: true })
        .click();
      await page.getByLabel("Statement period start").fill("2026-10-01");
      await page.getByLabel("Statement period end").fill("2026-12-31");
      await page
        .getByRole("button", { name: "Save period", exact: true })
        .click();
      await page
        .getByText("Statement period: 2026-10-01 → 2026-12-31", { exact: true })
        .waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page
        .getByRole("button", { name: "Change allocations", exact: true })
        .click();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 2,
        ),
        false,
      );
      await page.goto(`${base}/finance/expenses?account=${fixture.bankId}`);
      await page
        .getByRole("button", { name: "Unmatched to statement", exact: true })
        .click();
      await page.waitForFunction(
        () =>
          new URLSearchParams(location.search).get("statement") === "unmatched",
      );
      await page
        .getByText("Browser transfer fee", { exact: true })
        .waitFor({ state: "hidden" });
      await page.goto(base + "/notepad");
      await page
        .getByRole("heading", { name: "Notepad", exact: true })
        .waitFor();
      assert.equal(
        await page.getByLabel("Search notes", { exact: true }).count(),
        0,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
