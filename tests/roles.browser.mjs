import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

test(
  "owner role editor, role-based invitations, read-only member UI, direct endpoint denial, and live role changes",
  {
    skip: process.env.RUN_ROLES_BROWSER_TEST !== "1",
    timeout: 240000,
  },
  async () => {
    const fixture = JSON.parse(
      readFileSync("/tmp/roles-browser-fixture.json", "utf8"),
    );
    const { chromium } = createRequire(import.meta.url)(
      process.env.PLAYWRIGHT_MODULE || "playwright",
    );
    const browser = await chromium.launch({ headless: true });
    const base = process.env.AUTH_TEST_URL || "http://localhost:3005";
    const contexts = [];
    async function context(token) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        colorScheme: "dark",
      });
      if (token)
        await context.addCookies([
          { name: "next-auth.session-token", value: token, url: base },
        ]);
      await context.route("https://www.youtube.com/**", (route) =>
        route.abort(),
      );
      await context.route("https://www.googleapis.com/**", (route) =>
        route.abort(),
      );
      contexts.push(context);
      return context;
    }
    const owner = await context(fixture.ownerToken),
      member = await context(fixture.memberToken),
      reader = await context(fixture.readerToken);
    const anonymous = await context(),
      noAccess = await context(fixture.noAccessToken),
      expired = await context(fixture.expiredToken);
    const prefix = "UI role " + randomUUID().slice(0, 8);
    try {
      for (const [path, method] of [
        ["/api/notepad", "GET"],
        ["/api/notepad", "POST"],
        ["/api/notepad/1", "PATCH"],
        ["/api/notepad/1", "DELETE"],
        ["/api/admin/users", "GET"],
        ["/api/admin/users", "POST"],
      ]) {
        assert.equal(
          (await anonymous.request.fetch(base + path, { method })).status(),
          401,
        );
        assert.equal(
          (await expired.request.fetch(base + path, { method })).status(),
          401,
        );
        assert.equal(
          (await noAccess.request.fetch(base + path, { method })).status(),
          403,
        );
      }
      assert.equal(
        (
          await member.request.get(
            `${base}/api/notepad/${fixture.readerNoteId}`,
          )
        ).status(),
        404,
      );
      assert.equal(
        (
          await reader.request.post(base + "/api/notepad", {
            data: { body: "Denied", creationKey: randomUUID() },
          })
        ).status(),
        403,
      );
      for (const path of [
        "/api/finance/accounts",
        "/api/todos",
        "/api/projects",
        "/api/knowledge",
        "/api/admin/users",
      ])
        assert.equal(
          (await member.request.get(base + path)).status(),
          403,
          path,
        );
      assert.equal(
        (await member.request.post(base + "/api/logs", { data: {} })).status(),
        403,
      );
      for (const body of [
        { action: "profile", name: "spoof", timeZone: "UTC", role: "OWNER" },
        { action: "profile", name: "spoof", timeZone: "UTC", accessRoleId: 1 },
      ])
        assert.equal(
          (
            await member.request.post(base + "/api/account", {
              headers: { Origin: base },
              data: body,
            })
          ).status(),
          400,
        );
      assert.equal(
        (
          await member.request.post(base + "/api/admin/users", {
            data: {
              action: "update",
              userId: fixture.memberId,
              accessRoleId: 1,
              active: true,
            },
          })
        ).status(),
        403,
      );

      const mp = await member.newPage();
      mp.setDefaultTimeout(45000);
      const errors = [];
      mp.on("pageerror", (error) => errors.push(error.message));
      await mp.goto(base + "/");
      await mp.getByRole("heading", { name: "Notepad", exact: true }).waitFor();
      assert.equal(
        await mp.getByRole("link", { name: "Finance", exact: true }).count(),
        0,
      );
      await mp
        .getByLabel("Something to remember…", { exact: true })
        .fill(prefix + " private note");
      await mp.getByRole("button", { name: "Save note", exact: true }).click();
      await mp
        .getByRole("button", { name: "Edit", exact: true })
        .first()
        .waitFor();

      const rp = await reader.newPage();
      rp.setDefaultTimeout(45000);
      await rp.goto(base + "/notepad");
      await rp
        .getByText("A read-only member's private note", { exact: true })
        .waitFor();
      assert.equal(
        await rp
          .getByRole("button", { name: "Save note", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await rp.getByRole("button", { name: "Edit", exact: true }).count(),
        0,
      );
      assert.equal(
        await rp.getByRole("button", { name: "Delete", exact: true }).count(),
        0,
      );

      const op = await owner.newPage();
      op.setDefaultTimeout(45000);
      op.on("pageerror", (error) => errors.push(error.message));
      await op.goto(base + "/admin/users");
      await op.getByRole("button", { name: "Roles", exact: true }).click();
      await op
        .getByRole("button", { name: "Create role", exact: true })
        .click();
      const roleDialog = op.getByRole("dialog", {
        name: "Create role",
        exact: true,
      });
      await roleDialog.getByLabel("Role name", { exact: true }).fill(prefix);
      await roleDialog.getByLabel("Create notes", { exact: true }).check();
      assert.equal(
        await roleDialog
          .getByLabel("View and search notes", { exact: true })
          .isChecked(),
        true,
      );
      await roleDialog.getByLabel("Create notes", { exact: true }).uncheck();
      await roleDialog
        .getByRole("button", { name: "Review role", exact: true })
        .click();
      await op
        .getByRole("dialog", { name: "Confirm access change", exact: true })
        .getByRole("button", { name: "Confirm", exact: true })
        .click();
      await roleDialog.waitFor({ state: "hidden" });
      const roleCard = op.getByRole("article").filter({
        has: op.getByRole("heading", { name: prefix, exact: true }),
      });
      await roleCard
        .getByRole("button", { name: "Access preview", exact: true })
        .click();
      const preview = op.getByRole("dialog", {
        name: `Access preview · ${prefix}`,
        exact: true,
      });
      await preview.getByText("Notepad", { exact: true }).waitFor();
      await preview
        .getByRole("button", {
          name: `Close Access preview · ${prefix}`,
          exact: true,
        })
        .click();
      let administration = await (
        await owner.request.get(base + "/api/admin/users")
      ).json();
      const newRole = administration.roles.find((role) => role.name === prefix);
      assert.deepEqual(
        newRole.capabilities.map((row) => row.capability),
        ["notepad.read"],
      );

      await op
        .getByRole("button", { name: "Invite someone", exact: true })
        .click();
      const invitation = op.getByRole("dialog", {
        name: "Invite someone",
        exact: true,
      });
      await invitation
        .getByLabel("Invitation label", { exact: true })
        .fill(prefix);
      await invitation
        .getByLabel("Invitation role", { exact: true })
        .selectOption(String(newRole.id));
      await invitation
        .getByRole("button", { name: "Create invitation link", exact: true })
        .click();
      await invitation.getByLabel("Invitation link", { exact: true }).waitFor();
      administration = await (
        await owner.request.get(base + "/api/admin/users")
      ).json();
      assert.equal(
        administration.invitations.find((invite) => invite.label === prefix)
          .accessRoleId,
        newRole.id,
      );
      await invitation
        .getByRole("button", { name: "Close Invite someone", exact: true })
        .click();

      await op.getByRole("button", { name: "Users", exact: true }).click();
      const memberCard = op.getByRole("article").filter({
        has: op.getByRole("heading", {
          name: fixture.tag + " member",
          exact: true,
        }),
      });
      await memberCard
        .getByRole("button", { name: "Edit access", exact: true })
        .click();
      const access = op.getByRole("dialog", {
        name: `Access for ${fixture.tag} member`,
        exact: true,
      });
      await access
        .getByLabel("Access role", { exact: true })
        .selectOption(String(newRole.id));
      await access
        .getByRole("button", { name: "Review access change", exact: true })
        .click();
      await op
        .getByRole("dialog", { name: "Confirm access change", exact: true })
        .getByRole("button", { name: "Confirm", exact: true })
        .click();
      await access.waitFor({ state: "hidden" });
      assert.equal(
        (
          await member.request.post(base + "/api/notepad", {
            data: { body: "old session", creationKey: randomUUID() },
          })
        ).status(),
        403,
      );
      await mp.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await mp.getByRole("heading", { name: "Notepad", exact: true }).waitFor();
      await mp.waitForFunction(() => !document.querySelector("#new-note"));
      assert.equal(
        await mp.getByRole("button", { name: "Edit", exact: true }).count(),
        0,
      );
      assert.equal(
        await mp
          .getByText("A read-only member's private note", { exact: true })
          .count(),
        0,
      );
      await rp.setViewportSize({ width: 390, height: 844 });
      assert.ok(
        await rp.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await rp.screenshot({
        path: "/tmp/roles-member-phone.png",
        fullPage: true,
        animations: "disabled",
      });
      await op.getByRole("button", { name: "Roles", exact: true }).click();
      await op.screenshot({
        path: "/tmp/roles-admin.png",
        fullPage: true,
        animations: "disabled",
      });
      assert.deepEqual(errors, []);
      console.log(
        "Role editor, dependency selection, access preview, invitation role binding, immediate demotion, read-only UI, member isolation, and phone layout passed.",
      );
    } finally {
      await browser.close();
    }
  },
);
