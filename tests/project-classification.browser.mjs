import { chooseSnackbar } from "./snackbar.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { encode } from "next-auth/jwt";

test(
  "project tabs, read-only staged tasks, activity and inline classification at phone and desktop widths",
  {
    skip: process.env.RUN_PROJECT_CLASSIFICATION_BROWSER_TEST !== "1",
    timeout: 240000,
  },
  async () => {
    const { chromium } = createRequire(import.meta.url)("playwright");
    const browser = await chromium.launch({ headless: true });
    const base = process.env.WORK_BROWSER_BASE_URL ?? "http://localhost:3002";
    const context = await browser.newContext({
      colorScheme: "dark",
      timezoneId: "Pacific/Honolulu",
    });
    const token = process.env.WORK_BROWSER_SESSION_TOKEN ?? await encode({
      secret: "disposable-work-browser-test-secret-not-for-production",
      maxAge: 3600,
      token: { githubId: "89470930", provider: "github", ownerAuthVersion: 1 },
    });
    await context.addCookies([{ name: "next-auth.session-token", value: token, url: base }]);
    const read = async (path) => {
      const r = await context.request.get(base + path);
      assert.ok(r.ok(), `${path}: ${r.status()}`);
      return r.json();
    };
    const write = async (path, data, revision, method = "post") => {
      const r = await context.request[method](base + path, {
        data,
        headers: {
          "Idempotency-Key": randomUUID(),
          ...(revision ? { "If-Match": `"${revision}"` } : {}),
        },
      });
      assert.ok(r.ok(), `${path}: ${r.status()} ${await r.text()}`);
      return r.json();
    };
    const tasks = [],
      projects = [],
      types = [],
      errors = [];
    let page;
    try {
      const prefix = `Project classification ${randomUUID().slice(0, 8)}`;
      const a = await write("/api/activity-types", { name: `${prefix} Green`, color: "#15803d" });
      const b = await write("/api/activity-types", { name: `${prefix} Purple`, color: "#7c3aed" });
      types.push(a.id, b.id);
      page = await context.newPage();
      page.setDefaultTimeout(20000);
      page.on("pageerror", (error) => errors.push(error.message));
      for (const viewport of [
        { width: 1440, height: 1000 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport);
        const name = `${prefix} ${viewport.width}`;
        await page.goto(base + "/projects/new");
        const form = page.getByRole("form", { name: "Project editor", exact: true });
        await form.getByLabel("Project name", { exact: true }).fill(name);
        const back = page.getByRole("link", { name: "← Back", exact: true });
        await back.click();
        await chooseSnackbar(page, "Cancel");
        assert.equal(await form.getByLabel("Project name", { exact: true }).inputValue(), name);
        await back.click();
        await chooseSnackbar(page, "Discard");
        await form.waitFor({ state: "hidden" });
        await page.goto(base + "/projects/new");
        await form.getByLabel("Project name", { exact: true }).fill(name);
        assert.equal(await form.getByLabel("Project context", { exact: true }).count(), 0);
        await form.getByLabel("Project activity type", { exact: true }).selectOption(String(a.id));
        await form.getByLabel("Project start date", { exact: true }).fill("2026-11-16");
        await form.getByLabel("Project target date", { exact: true }).fill("2026-12-04");
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith("/api/projects") && r.request().method() === "POST",
          ),
          form.getByRole("button", { name: "Save project", exact: true }).click(),
        ]);
        assert.equal(response.status(), 201);
        const project = await response.json();
        projects.push(project.id);
        assert.equal(project.activityTypeId, a.id);
        await page.waitForURL(`${base}/projects/${project.id}`);
        const header = page.locator("header").filter({ has: page.getByRole("heading", { name, exact: true }) });
        await header.getByText(/Nov 16, 2026.*Dec 4, 2026/).waitFor();
        assert.ok(await page.getByRole("button", { name: "Tasks", exact: true }).isVisible());
        assert.deepEqual(project.stages, []);
        const staged = await write(`/api/projects/${project.id}/stages`, { name: "Implementation", position: 0 }, project.revision);
        const stage = staged.stages[0];
        await page.reload();
        const work = page.getByRole("region", { name: "Work list", exact: true });
        await work.locator("summary").filter({ hasText: "Implementation" }).click();
        await work.getByRole("link", { name: "Add task to Implementation", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/todos/new");
        const taskForm = page.getByRole("form", { name: "New task", exact: true });
        const taskType = taskForm.getByLabel("Task activity type", { exact: true });
        await taskType.locator(`option[value="${a.id}"]`).waitFor({ state: "attached" });
        assert.equal(await taskType.inputValue(), String(a.id));
        assert.equal(await taskForm.getByLabel("Task stage", { exact: true }).inputValue(), String(stage.id));
        assert.equal(
          await taskForm.getByRole("textbox", { name: "Company", exact: true }).count(),
          0,
        );
        assert.equal(
          await taskForm.getByRole("textbox", { name: "Course", exact: true }).count(),
          0,
        );
        await taskForm.getByLabel("Title", { exact: true }).fill(`${name} task`);
        await taskForm.getByRole("button", { name: /Same as project deadline/ }).click();
        const deadline = taskForm.getByLabel("Task deadline", { exact: true });
        const sameDeadline = taskForm.getByRole("button", { name: /Same as project deadline/ });
        assert.equal(await deadline.inputValue(), "2026-12-04");
        await sameDeadline.waitFor({ state: "hidden" });
        await deadline.fill("2027-01-08");
        await sameDeadline.waitFor({ state: "visible" });
        if (viewport.width === 390) await taskType.selectOption(String(b.id));
        const [saved] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith("/api/todos") && r.request().method() === "POST",
          ),
          taskForm.getByRole("button", { name: "Create task", exact: true }).click(),
        ]);
        assert.equal(saved.status(), 201);
        const task = await saved.json();
        tasks.push(task.id);
        assert.equal(task.activityTypeId, viewport.width === 390 ? b.id : a.id);
        assert.equal(task.stageId, stage.id);
        assert.equal(Object.hasOwn(task, "company"), false);
        assert.equal(Object.hasOwn(task, "course"), false);
        await page.waitForURL((url) => url.pathname === `/todos/${task.id}`);
        const details = page.locator(".task-details");
        await details.locator('summary[aria-label="Task actions"]').click();
        await details.getByRole("button", { name: "Edit task details", exact: true }).click();
        assert.equal(await details.getByLabel("Company", { exact: true }).count(), 0);
        assert.equal(await details.getByLabel("Course", { exact: true }).count(), 0);
        await details.getByRole("button", { name: "Discard edits", exact: true }).click();
        await details.getByRole("button", { name: "Back", exact: true }).click();
        await page.waitForURL(`${base}/projects/${project.id}`);
        const currentTask = await read(`/api/todos/${task.id}`);
        await write(
          `/api/todos/${task.id}`,
          { status: "WAITING", priorityLevel: "URGENT" },
          currentTask.revision,
          "patch",
        );
        await page.goto(`${base}/projects/${project.id}?mode=board&status=DONE&view=archived`);
        const projectTasks = page.getByRole("region", { name: "Project tasks", exact: true });
        const taskRow = work.locator(`[data-open-task="${task.id}"]`);
        await taskRow.getByText("Waiting", { exact: true }).waitFor();
        await taskRow.getByRole("img", { name: "Urgent priority" }).waitFor();
        assert.match(await taskRow.locator('time[datetime="2027-01-08"]').innerText(), /Jan 8/);
        assert.equal(await projectTasks.getByRole("combobox").count(), 2);
        assert.equal(await page.getByRole("region", { name: "Work board", exact: true }).count(), 0);
        assert.equal(await projectTasks.getByRole("button", { name: "Advanced filters" }).count(), 0);
        assert.equal(await projectTasks.getByRole("checkbox").count(), 0);
        await projectTasks.getByLabel("Group tasks").selectOption("status");
        await work.locator("summary").filter({ hasText: "Waiting" }).waitFor();
        await projectTasks.getByLabel("Project task sort").selectOption("deadline");
        await taskRow.waitFor();
        await page.getByRole("button", { name: "Overview", exact: true }).click();
        const overview = page.getByRole("region", { name: "Project overview", exact: true });
        assert.equal(await overview.getByText(/Completion calculation/).count(), 0);
        assert.equal(
          await overview.getByRole("region", { name: "Project properties" }).getByText("Status", { exact: true }).count(),
          0,
        );
        await overview.getByRole("button", { name: "Edit activity type", exact: true }).click();
        await overview.getByLabel("Activity type", { exact: true }).selectOption(String(b.id));
        await overview.getByRole("button", { name: "Save", exact: true }).click();
        await header.getByText(b.name, { exact: true }).waitFor();
        await overview.getByRole("button", { name: "Edit objective", exact: true }).click();
        await overview.getByLabel("Objective", { exact: true }).fill("Validate the project workspace.");
        await overview.getByRole("button", { name: "Save", exact: true }).click();
        await overview.getByText("Validate the project workspace.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Activity", exact: true }).click();
        const activity = page.getByRole("region", { name: "Project activity", exact: true });
        assert.equal(await activity.getByRole("button", { name: "Project notes" }).getAttribute("aria-pressed"), "true");
        await activity.getByLabel("Note text", { exact: true }).fill("Project workspace update.");
        await activity.getByRole("button", { name: "Add note", exact: true }).click();
        await activity.getByText("Project workspace update.", { exact: true }).waitFor();
        await write(`/api/todos/${task.id}/notes`, { body: "Inherited task update." });
        await activity.getByRole("button", { name: "Task notes", exact: true }).click();
        await activity.getByText("Inherited task update.", { exact: true }).waitFor();
        assert.equal(await activity.getByText("Project workspace update.", { exact: true }).count(), 0);
        await activity.getByRole("button", { name: "All activity", exact: true }).click();
        await activity.getByRole("link", { name: new RegExp(`${name} task`) }).first().waitFor();
        await page.getByRole("button", { name: "Resources", exact: true }).click();
        const resources = page.getByRole("region", { name: "Project resources", exact: true });
        await resources.getByRole("link", { name: "Create article", exact: true }).waitFor();
        await page.getByRole("button", { name: "Tasks", exact: true }).click();
        assert.equal(
          (await read(`/api/todos/${task.id}`)).activityTypeId,
          viewport.width === 390 ? b.id : a.id,
        );
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        );
        await page.screenshot({
          path: `/tmp/project-classification-${viewport.width}.png`,
          fullPage: true,
        });
        await page.getByRole("link", { name: "+ New task", exact: true }).click();
        await page
          .getByLabel("Task activity type", { exact: true })
          .locator(`option[value="${b.id}"]`)
          .waitFor({ state: "attached" });
        assert.equal(
          await page.getByLabel("Task activity type", { exact: true }).inputValue(),
          String(b.id),
        );
        await page.getByRole("button", { name: "← Back", exact: true }).click();
        if (viewport.width === 1440) {
          await taskRow.waitFor();
          await Promise.all([
            assert.rejects(
              page.waitForRequest((request) => new URL(request.url()).pathname === "/api/work-items", { timeout: 1000 }),
              { name: "TimeoutError" },
            ),
            page.evaluate(() => {
              window.dispatchEvent(new Event("focus"));
              window.dispatchEvent(new Event("pageshow"));
              document.dispatchEvent(new Event("visibilitychange"));
            }),
          ]);
        }
        await page.goto(`${base}/todos?company=old&course=old`);
        await page.waitForURL(
          (url) => !url.searchParams.has("company") && !url.searchParams.has("course"),
        );
        assert.equal(await page.getByRole("button", { name: "Advanced filters", exact: true }).count(), 0);
        assert.equal(await page.getByRole("textbox", { name: "Company", exact: true }).count(), 0);
        assert.equal(await page.getByRole("textbox", { name: "Course", exact: true }).count(), 0);
        await page.goto(`${base}/my-work?company=old&course=old`);
        await page.waitForURL(
          (url) => !url.searchParams.has("company") && !url.searchParams.has("course"),
        );
        assert.equal(await page.getByLabel("My Work company", { exact: true }).count(), 0);
        assert.equal(await page.getByLabel("My Work course", { exact: true }).count(), 0);
        console.log(
          `Verified project activity selection, header dates and workspace tabs, task type defaults/overrides, type changes and retired fields at ${viewport.width}px.`,
        );
      }
      // A full load isolates the timer from navigation and restored query state.
      await page.clock.install();
      const isMyWorkRequest = (request) => new URL(request.url()).pathname === "/api/my-work";
      await page.goto(`${base}/my-work`);
      await page.getByRole("region", { name: "Needs attention" }).waitFor();
      await Promise.all([
        assert.rejects(page.waitForRequest(isMyWorkRequest, { timeout: 1000 }), { name: "TimeoutError" }),
        page.evaluate(() => {
          window.dispatchEvent(new Event("focus"));
          window.dispatchEvent(new Event("pageshow"));
          document.dispatchEvent(new Event("visibilitychange"));
        }),
        page.clock.fastForward(60_000),
      ]);
      await Promise.all([
        page.waitForResponse((response) => isMyWorkRequest(response.request()) && response.ok()),
        page.clock.fastForward(14 * 60_000),
      ]);
      assert.deepEqual(errors, []);
    } catch (error) {
      if (page)
        await page
          .screenshot({
            path: "/tmp/project-classification-failure.png",
            fullPage: true,
            timeout: 5000,
          })
          .catch(() => {});
      throw error;
    } finally {
      try {
        if (page) await page.close();
        for (const id of tasks) {
          const task = await read(`/api/todos/${id}`);
          await write(`/api/todos/${id}`, { archived: true }, task.revision, "patch");
        }
        for (const id of projects) {
          const review = await read(`/api/projects/${id}/transition`);
          await write(
            `/api/projects/${id}/transition`,
            {
              action: "archive",
              token: review.token,
              allowUnfinished: true,
              summary: "Isolated browser fixture",
            },
            review.project.revision,
          );
        }
        for (const id of types)
          await write(`/api/activity-types/${id}`, undefined, undefined, "delete");
      } finally {
        await browser.close();
      }
    }
  },
);
