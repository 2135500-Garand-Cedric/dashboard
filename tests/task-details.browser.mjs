import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { encode } from "next-auth/jwt";

test(
  "task details prioritize daily content, show every typed relationship and save compact project selection",
  {
    skip: process.env.RUN_TASK_DETAILS_BROWSER_TEST !== "1",
  },
  async () => {
    const { chromium } = createRequire(import.meta.url)("playwright");
    const browser = await chromium.launch({ headless: true });
    const base = process.env.WORK_BROWSER_BASE_URL ?? "http://localhost:3002";
    const context = await browser.newContext({ colorScheme: "dark" });
    const token = process.env.WORK_BROWSER_SESSION_TOKEN ?? await encode({
      secret: "disposable-work-browser-test-secret-not-for-production",
      maxAge: 3600,
      token: { githubId: "89470930", provider: "github", ownerAuthVersion: 1 },
    });
    await context.addCookies([{ name: "next-auth.session-token", value: token, url: base }]);
    const read = async (path) => {
      const result = await context.request.get(base + path);
      assert.ok(result.ok(), `${path}: ${result.status()}`);
      return result.json();
    };
    const write = async (path, body, revision, method = "post") => {
      const result = await context.request[method](base + path, {
        headers: {
          "Idempotency-Key": randomUUID(),
          ...(revision ? { "If-Match": `"${revision}"` } : {}),
        },
        data: body,
      });
      assert.ok(result.ok(), `${path}: ${result.status()} ${await result.text()}`);
      return result.json();
    };
    const ids = [],
      errors = [];
    let page;
    try {
      const prefix = `Task usability ${randomUUID().slice(0, 8)}`;
      let task = await write("/api/todos", {
        title: prefix,
        description: "The daily information should be easy to find.",
        priorityLevel: "HIGH",
      });
      ids.push(task.id);
      for (let index = 0; index < 24; index++) {
        const other = await write("/api/todos", { title: `${prefix} linked ${index}` });
        ids.push(other.id);
        const kind =
          index === 0 ? "child" : index === 1 ? "blocked-by" : index === 2 ? "blocks" : "related";
        task = await write(
          `/api/todos/${task.id}/relationships`,
          { kind, targetId: other.id },
          task.revision,
        );
      }
      const project = await write("/api/projects", { name: `${prefix} project` });
      const staged = await write(
        `/api/projects/${project.id}/stages`,
        { name: `${prefix} stage` },
        project.revision,
      );
      const requester = await write("/api/work-contacts", { name: `${prefix} requester` });
      const affected = await write("/api/work-contacts", { name: `${prefix} affected` });
      task = await write(
        `/api/todos/${task.id}`,
        { affectedContactIds: [requester.id, affected.id] },
        task.revision,
        "patch",
      );
      page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(`${base}/todos/${task.id}`);
        await page.getByRole("heading", { name: prefix, exact: true }).waitFor();
        const article = page.locator(".task-details");
        assert.ok(!(await article.innerText()).includes("Personal rewards"));
        assert.equal(
          await article.getByRole("textbox", { name: "Project search", exact: true }).count(),
          0,
        );
        assert.equal(
          await article.getByRole("heading", { name: "Project membership", exact: true }).count(),
          0,
        );
        const resources = article.getByRole("region", { name: "Resources" });
        await resources.locator("summary").filter({ hasText: "Attachments" }).click();
        const links = page.getByRole("list", { name: "Linked tasks", exact: true });
        await links.locator("li").nth(23).waitFor({ state: "attached" });
        assert.equal(
          await links.locator("li").count(),
          24,
          "All pages and relationship types are loaded.",
        );
        assert.equal(
          await page.getByRole("button", { name: "Next links", exact: true }).count(),
          0,
        );
        assert.equal(await page.getByLabel("Relationship views", { exact: true }).count(), 0);
        const scrolling = await links.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
          return { scroll: node.scrollTop, height: node.clientHeight, total: node.scrollHeight };
        });
        assert.ok(scrolling.scroll > 0 && scrolling.total > scrolling.height);
        const order = await article.evaluate((node) => {
          const position = (selector) => node.querySelector(selector).getBoundingClientRect().top;
          return {
            description: position("#task-description"),
            files: position("#task-files"),
            notes: position("#task-notes"),
            relationships: position("[aria-label='Task relationships']"),
          };
        });
        assert.ok(
          order.description < Math.min(order.files, order.notes) &&
            (viewport.width === 390
              ? order.notes < order.files && order.files < order.relationships
              : order.files < order.relationships && order.relationships < order.notes),
        );
        const secondary = article.locator(".task-extra-properties");
        assert.equal(await secondary.evaluate((node) => node.open), viewport.width >= 1024);
        if (viewport.width === 390)
          await secondary.locator("summary").filter({ hasText: "More properties" }).click();
        assert.ok(await article.getByRole("button", { name: "High", exact: true }).isVisible());
        assert.ok(await article.getByRole("region", { name: "Task people" }).isVisible());
        const people = article.getByRole("region", { name: "Task people" });
        assert.equal(await people.getByRole("list", { name: "Affected people" }).getByRole("listitem").count(), 2);
        const statusColors = await article.getByRole("combobox", { name: "Task status" }).evaluate((select) => {
          const option = getComputedStyle(select.options[0]);
          return [option.color, option.backgroundColor];
        });
        assert.notEqual(statusColors[0], statusColors[1]);

        if (viewport.width === 390) {
          await people.getByRole("button", { name: "Edit requester" }).click();
          const requesterSelect = people.getByRole("combobox", { name: "Requester", exact: true });
          await requesterSelect.selectOption(String(requester.id));
          assert.equal(await people.getByRole("textbox", { name: "Search requester" }).count(), 0);
          await people.getByRole("button", { name: "Save", exact: true }).click();
          await people.getByRole("button", { name: "Edit requester" }).waitFor();
          assert.equal((await read(`/api/todos/${task.id}`)).requesterId, requester.id);

          await article.getByRole("button", { name: prefix, exact: true }).click();
          await article.getByRole("textbox", { name: "Task title", exact: true }).fill(`${prefix} updated`);
          await article.getByRole("button", { name: "Save", exact: true }).click();
          await article.getByRole("heading", { name: `${prefix} updated`, exact: true }).waitFor();
          await page.getByRole("status").filter({ hasText: "Task saved." }).waitFor();
          assert.equal(await article.getByText("Task saved.", { exact: true }).count(), 0);
          const renamed = await read(`/api/todos/${task.id}`);
          await write(`/api/todos/${task.id}`, { title: prefix }, renamed.revision, "patch");
          await Promise.all([
            assert.rejects(
              page.waitForRequest((request) => new URL(request.url()).pathname === `/api/todos/${task.id}`, { timeout: 750 }),
              { name: "TimeoutError" },
            ),
            page.evaluate(() => window.dispatchEvent(new Event("focus"))),
          ]);
          await article.getByRole("heading", { name: `${prefix} updated`, exact: true }).waitFor();
          await page.reload();
          await article.getByRole("heading", { name: prefix, exact: true }).waitFor();

          const checklist = article.getByRole("region", { name: "Checklist" });
          await checklist.getByRole("button", { name: "Add a checklist item" }).click();
          await checklist.getByRole("textbox", { name: "New checklist item" }).fill("Confirm the update");
          await checklist.getByRole("button", { name: "Add step" }).click();
          const check = checklist.getByRole("checkbox", { name: "Complete checklist: Confirm the update" });
          await check.click();
          await check.and(checklist.locator(":checked")).waitFor();
          await checklist.getByRole("button", { name: "Edit checklist item: Confirm the update" }).click();
          await checklist.getByRole("textbox", { name: "Checklist item title: Confirm the update" }).fill("Confirm the revised update");
          await checklist.getByRole("button", { name: "Save item" }).click();
          await checklist.getByRole("checkbox", { name: "Complete checklist: Confirm the revised update" }).and(checklist.locator(":checked")).waitFor();

          const notes = page.getByRole("region", { name: "Notes and activity", exact: true });
          await notes
            .getByRole("textbox", { name: "Note text", exact: true })
            .fill("Daily note saved from the redesigned task page.");
          await notes.getByRole("button", { name: "Add note", exact: true }).click();
          await notes
            .getByText("Daily note saved from the redesigned task page.", { exact: true })
            .waitFor();
          await page.getByRole("status").filter({ hasText: "Note saved." }).waitFor();
          assert.equal(await article.getByText("Note saved.", { exact: true }).count(), 0);
          await notes.locator("summary").filter({ hasText: /checklist/i }).first().locator("svg").waitFor();
          await secondary.locator("summary").filter({ hasText: "More properties" }).click();
          await article.locator("summary").filter({ hasText: "No project" }).click();
          await article
            .getByRole("combobox", { name: "Project", exact: true })
            .selectOption(String(project.id));
          const stage = article.getByRole("combobox", { name: "Project stage", exact: true });
          await stage
            .locator(
              `option[value="${staged.stages.find((row) => row.name === `${prefix} stage`).id}"]`,
            )
            .waitFor({ state: "attached" });
          await stage.selectOption(
            String(staged.stages.find((row) => row.name === `${prefix} stage`).id),
          );
          await Promise.all([
            page.waitForResponse(
              (response) =>
                response.url().endsWith(`/api/todos/${task.id}/project`) &&
                response.request().method() === "PATCH" &&
                response.status() === 200,
            ),
            article.getByRole("button", { name: "Save project", exact: true }).click(),
          ]);
          const saved = await read(`/api/todos/${task.id}`);
          assert.equal(saved.projectId, project.id);
          assert.equal(
            saved.stageId,
            staged.stages.find((row) => row.name === `${prefix} stage`).id,
          );
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        );
        await page.screenshot({ path: `/tmp/task-details-${viewport.width}.png`, fullPage: true });
        console.log(
          `Verified task hierarchy, scrollable typed links, notes and compact project selection at ${viewport.width}px.`,
        );
      }
      assert.deepEqual(errors, []);
    } catch (error) {
      if (page) await page.screenshot({ path: "/tmp/task-details-failure.png", fullPage: true });
      throw error;
    } finally {
      try {
        if (page) await page.close();
        for (const id of ids) {
          const row = await read(`/api/todos/${id}`);
          if (!row.archivedAt)
            await write(`/api/todos/${id}`, { archived: true }, row.revision, "patch");
        }
      } finally {
        await browser.close();
      }
    }
  },
);
