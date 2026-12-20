import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

test(
  "notepad desktop/phone workflow, retained drafts, failed saves, conflicts, and live authorization",
  {
    skip: process.env.RUN_NOTEPAD_BROWSER_TEST !== "1",
    timeout: 240000,
  },
  async () => {
    const fixture = JSON.parse(
      readFileSync("/tmp/notepad-browser-fixture.json", "utf8"),
    );
    const { chromium } = createRequire(import.meta.url)(
      process.env.PLAYWRIGHT_MODULE || "playwright",
    );
    const base = "http://localhost:3003";
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      colorScheme: "dark",
    });
    await context.addCookies([
      { name: "next-auth.session-token", value: fixture.ownerToken, url: base },
    ]);
    await context.route("https://www.youtube.com/**", (route) => route.abort());
    await context.route("https://www.googleapis.com/**", (route) =>
      route.abort(),
    );
    const errors = [];
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    page.on("pageerror", (error) => errors.push(error.message));
    const prefix = `Browser ${randomUUID()}`;
    const api = async (path, method = "GET", data) => {
      const response = await context.request.fetch(base + path, {
        method,
        headers: { Origin: base },
        ...(data ? { data } : {}),
      });
      assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
      return response.json();
    };
    try {
      const anonymous = await browser.newContext();
      const member = await browser.newContext();
      await member.addCookies([
        {
          name: "next-auth.session-token",
          value: fixture.memberToken,
          url: base,
        },
      ]);
      for (const [path, method] of [
        ["/api/notepad", "GET"],
        ["/api/notepad", "POST"],
        ["/api/notepad/1", "GET"],
        ["/api/notepad/1", "PATCH"],
        ["/api/notepad/1", "DELETE"],
      ]) {
        assert.equal(
          (await anonymous.request.fetch(base + path, { method })).status(),
          401,
        );
        assert.equal(
          (await member.request.fetch(base + path, { method })).status(),
          403,
        );
      }
      assert.equal(
        (
          await context.request.get(`${base}/api/notepad/${fixture.foreignId}`)
        ).status(),
        404,
      );
      assert.equal(
        (
          await context.request.post(base + "/api/notepad", {
            headers: { Origin: "https://other.example" },
            data: { body: "blocked", creationKey: randomUUID() },
          })
        ).status(),
        403,
      );
      await anonymous.close();
      await member.close();

      await page.goto(base + "/notepad");
      await page
        .getByRole("heading", { name: "Notepad", exact: true })
        .waitFor();
      const textarea = page.getByLabel("Something to remember…", {
        exact: true,
      });
      await textarea.fill(prefix + " unsaved");
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await page.getByRole("link", { name: "Notepad", exact: true }).click();
      assert.equal(await textarea.inputValue(), prefix + " unsaved");

      // Server commits, but the client loses its response. Retry must reuse the creation key.
      let intercepted = false;
      await page.route("**/api/notepad", async (route) => {
        if (route.request().method() !== "POST" || intercepted)
          return route.continue();
        intercepted = true;
        await route.fetch();
        await route.abort("failed");
      });
      await page
        .getByRole("button", { name: "Save note", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Save note", exact: true })
        .waitFor();
      assert.equal(await textarea.inputValue(), prefix + " unsaved");
      await page.unroute("**/api/notepad");
      await page
        .getByRole("button", { name: "Save note", exact: true })
        .click();
      await page.waitForFunction(
        () => document.querySelector("#new-note")?.value === "",
      );
      let result = await api(`/api/notepad?q=${encodeURIComponent(prefix)}`);
      assert.equal(result.total, 1);
      const first = result.items[0];
      const firstCard = page.getByRole("article", {
        name: `Note ${first.id}`,
        exact: true,
      });
      await firstCard
        .getByRole("button", { name: "Edit", exact: true })
        .click();
      await page.waitForFunction(() => {
        const field = document.activeElement;
        return field?.tagName === "TEXTAREA" && field.id.startsWith("note-") &&
          field.selectionStart === field.value.length && field.selectionEnd === field.value.length;
      });
      await firstCard
        .getByLabel("Edit note", { exact: true })
        .fill(prefix + " local edit");
      await api(`/api/notepad/${first.id}`, "PATCH", {
        body: prefix + " other tab",
        version: first.version,
      });
      await firstCard
        .getByRole("button", { name: "Save changes", exact: true })
        .click();
      await firstCard
        .getByRole("button", { name: "Reload saved version", exact: true })
        .waitFor();
      assert.equal(
        await firstCard.getByLabel("Edit note", { exact: true }).inputValue(),
        prefix + " local edit",
      );
      await firstCard
        .getByRole("button", { name: "Reload saved version", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Confirm", exact: true })
        .click();
      await page.waitForFunction(
        (text) =>
          document.querySelector('[aria-label="Edit note"]')?.value === text ||
          [...document.querySelectorAll("textarea")].some(
            (node) => node.value === text,
          ),
        prefix + " other tab",
      );
      await firstCard
        .getByLabel("Edit note", { exact: true })
        .fill(prefix + " final");
      await firstCard
        .getByRole("button", { name: "Save changes", exact: true })
        .click();
      await firstCard
        .getByRole("button", { name: "Edit", exact: true })
        .waitFor();

      const long = await api("/api/notepad", "POST", {
        body: prefix + "\n" + "A long note. ".repeat(100) + " needle-at-end",
        creationKey: randomUUID(),
      });
      const plain = await api("/api/notepad", "POST", {
        body: prefix + " <script>window.badNote=true</script>",
        creationKey: randomUUID(),
      });
      await page.reload();
      assert.equal(
        await page.getByLabel("Search notes", { exact: true }).count(),
        0,
      );
      const longCard = page.getByRole("article", {
        name: `Note ${long.id}`,
        exact: true,
      });
      await longCard
        .getByRole("button", { name: "Expand", exact: true })
        .click();
      assert.ok((await longCard.innerText()).includes("needle-at-end"));
      await page
        .getByRole("article", { name: `Note ${plain.id}`, exact: true })
        .waitFor();
      assert.equal(await page.evaluate(() => window.badNote), undefined);
      const grid = page.locator("article").first().locator("..");
      assert.equal(
        (
          await grid.evaluate(
            (node) => getComputedStyle(node).gridTemplateColumns,
          )
        ).split(" ").length,
        3,
      );
      await page.screenshot({
        path: "/tmp/notepad-desktop.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.emulateMedia({ colorScheme: "light" });
      await page.screenshot({
        path: "/tmp/notepad-light.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.emulateMedia({ colorScheme: "dark" });

      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      assert.equal(
        (
          await grid.evaluate(
            (node) => getComputedStyle(node).gridTemplateColumns,
          )
        ).split(" ").length,
        1,
      );
      await page.screenshot({
        path: "/tmp/notepad-phone.png",
        fullPage: true,
        animations: "disabled",
      });
      const plainCard = page.getByRole("article", {
        name: `Note ${plain.id}`,
        exact: true,
      });
      await plainCard
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "Delete note?",
        exact: true,
      });
      await dialog.waitFor();
      await page.mouse.click(5, 5);
      await dialog.waitFor({ state: "hidden" });
      await plainCard
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await dialog
        .getByRole("button", { name: "Confirm", exact: true })
        .click();
      await plainCard.waitFor({ state: "hidden" });

      await textarea.fill(prefix + " refresh draft");
      let warned = false;
      page.once("dialog", async (dialog) => {
        warned = dialog.type() === "beforeunload";
        await dialog.dismiss();
      });
      await page.reload({ timeout: 5000 }).catch(() => {});
      assert.equal(warned, true);
      assert.equal(await textarea.inputValue(), prefix + " refresh draft");
      await textarea.fill("");
      assert.deepEqual(errors, []);
      console.log(
        "Desktop/phone layouts, actual API guards, retained drafts, lost-response retry, conflict recovery, text rendering, search, modal dismissal, and unload warning verified.",
      );
    } finally {
      const notes = await api(`/api/notepad?q=${encodeURIComponent(prefix)}`);
      for (const note of notes.items)
        await api(`/api/notepad/${note.id}`, "DELETE", {
          version: note.version,
        });
      await browser.close();
    }
  },
);
