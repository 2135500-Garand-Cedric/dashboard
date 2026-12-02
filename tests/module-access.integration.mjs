import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

test(
  "all modules enforce capabilities and isolate two fully authorized members from each other and owner",
  { skip: process.env.RUN_MODULE_ACCESS_HTTP_TEST !== "1", timeout: 600000 },
  async (t) => {
    assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
    const fixture = JSON.parse(readFileSync("/tmp/module-access-fixture.json"));
    const [alice, bob, reader, denied] = fixture.actors;
    const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
    async function request(
      actor,
      url,
      method = "GET",
      body,
      expected = 200,
      revision,
    ) {
      const multipart = body instanceof FormData;
      const response = await fetch(base + url, {
        method,
        headers: {
          cookie: `next-auth.session-token=${actor.token}`,
          origin: process.env.NEXTAUTH_URL || base,
          "Idempotency-Key": randomUUID(),
          ...(revision ? { "If-Match": `"${revision}"` } : {}),
          ...(!multipart && body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        ...(body === undefined
          ? {}
          : { body: multipart ? body : JSON.stringify(body) }),
        signal: AbortSignal.timeout(60000),
      });
      const text = await response.text();
      assert.equal(
        response.status,
        expected,
        `${method} ${url}: ${text.slice(0, 450)}`,
      );
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
    await t.test(
      "narrow roles work without Japanese onboarding and reject unrelated sections",
      async () => {
        const finance = fixture.narrow.finance;
        const calendar = fixture.narrow.calendar;
        const account = await request(
          finance,
          "/api/finance/accounts",
          "POST",
          { name: "Independent finance", type: "CASH", currency: "CAD" },
          201,
        );
        assert.ok(account.account.id);
        await request(finance, "/api/todos", "GET", undefined, 403);
        await request(finance, "/api/work-calendar", "GET", undefined, 403);
        await request(
          finance,
          "/api/japanese-practice/statistics",
          "GET",
          undefined,
          403,
        );
        const results = await request(finance, "/api/search", "POST", {
          query: "Private",
        });
        assert.ok(!JSON.stringify(results).includes("Private task"));
        const report = await request(finance, "/api/weekly-report");
        assert.ok(!JSON.stringify(report).includes("Private task"));
        await request(calendar, "/api/todos", "GET", undefined, 403);
        await request(calendar, "/api/projects", "GET", undefined, 403);
        const event = await request(
          calendar,
          "/api/events",
          "POST",
          {
            title: "Calendar only event",
            date: "2026-12-03T12:00:00Z",
          },
          201,
        );
        assert.ok(event.id);
        assert.deepEqual(event.taskLinks, []);
      },
    );
    const a = {},
      b = {};
    await t.test(
      "members create private accounts, categories, income sources, people, activity types, tasks, projects and Knowledge",
      async () => {
        for (const [actor, records] of [
          [alice, a],
          [bob, b],
        ]) {
          records.account = (
            await request(
              actor,
              "/api/finance/accounts",
              "POST",
              { name: "Private chequing", type: "CHEQUING", currency: "CAD" },
              201,
            )
          ).account;
          records.cash = (
            await request(
              actor,
              "/api/finance/accounts",
              "POST",
              { name: "Private cash", type: "CASH", currency: "CAD" },
              201,
            )
          ).account;
          records.category = (
            await request(
              actor,
              "/api/finance/categories",
              "POST",
              { name: "Private spending", type: "EXPENSE" },
              201,
            )
          ).category;
          records.activity = await request(
            actor,
            "/api/activity-types",
            "POST",
            { name: "Private activity", color: "#112233" },
            201,
          );
          records.person = await request(
            actor,
            "/api/work-contacts",
            "POST",
            { name: `Private person ${actor.id}` },
            201,
          );
          records.project = await request(
            actor,
            "/api/projects",
            "POST",
            {
              name: `Private project ${actor.id}`,
              activityTypeId: records.activity.id,
            },
            201,
          );
          records.task = await request(
            actor,
            "/api/todos",
            "POST",
            {
              title: `Private task ${actor.id}`,
              description: "Private task description",
              projectId: records.project.id,
              activityTypeId: records.activity.id,
            },
            201,
          );
          records.event = await request(
            actor,
            "/api/events",
            "POST",
            {
              title: `Private event ${actor.id}`,
              date: "2026-12-10T12:00:00Z",
              endDate: "2026-12-10T13:00:00Z",
              type: "Private activity",
            },
            201,
          );
          records.article = await request(
            actor,
            "/api/knowledge",
            "POST",
            {
              title: `Private article ${actor.id}`,
              body: "Private Knowledge content",
              type: "REFERENCE",
              tags: [],
            },
            201,
          );
        }
        assert.notEqual(a.account.id, b.account.id);
        for (const [actor, records] of [
          [alice, a],
          [bob, b],
        ]) {
          const accounts = await request(actor, "/api/finance/accounts");
          assert.equal(accounts.accounts.length, 2);
          assert.deepEqual(
            new Set(accounts.accounts.map((record) => record.id)),
            new Set([records.account.id, records.cash.id]),
          );
          const types = await request(actor, "/api/activity-types");
          assert.deepEqual(
            types.map((record) => record.id),
            [records.activity.id],
          );
          const task = await request(
            actor,
            `/api/todos/${records.task.id}/details`,
          );
          assert.equal(task.task.id, records.task.id);
        }
      },
    );
    await t.test(
      "known foreign IDs cannot be read or linked across work, finance, people, Knowledge and calendar",
      async () => {
        for (const url of [
          `/api/finance/accounts/${a.account.id}`,
          `/api/finance/categories/${a.category.id}`,
          `/api/todos/${a.task.id}`,
          `/api/todos/${a.task.id}/details`,
          `/api/projects/${a.project.id}`,
          `/api/work-contacts/${a.person.id}`,
          `/api/knowledge/${a.article.id}`,
          `/api/events/${a.event.id}`,
        ])
          await request(bob, url, "GET", undefined, 404);
        await request(
          bob,
          "/api/todos",
          "POST",
          { title: "Foreign project", projectId: a.project.id },
          404,
        );
        await request(
          bob,
          "/api/finance/transactions",
          "POST",
          {
            type: "TRANSFER",
            accountId: b.account.id,
            destinationAccountId: a.account.id,
            date: "2026-11-27",
            description: "Foreign transfer",
            amount: "10",
            currency: "CAD",
            requestKey: randomUUID(),
          },
          400,
        );
      },
    );
    await t.test(
      "expenses, income and transfers belong only to their author; retries do not duplicate",
      async () => {
        for (const [actor, records] of [
          [alice, a],
          [bob, b],
        ]) {
          const expense = {
            type: "EXPENSE",
            accountId: records.account.id,
            categoryId: records.category.id,
            date: "2026-11-27",
            description: `Private expense ${actor.id}`,
            amount: "12.34",
            currency: "CAD",
            requestKey: randomUUID(),
          };
          records.expense = await request(
            actor,
            "/api/finance/transactions",
            "POST",
            expense,
            201,
          );
          const replay = await request(
            actor,
            "/api/finance/transactions",
            "POST",
            expense,
          );
          assert.equal(replay.transaction.id, records.expense.transaction.id);
          records.income = await request(
            actor,
            "/api/finance/transactions",
            "POST",
            {
              type: "INCOME",
              accountId: records.account.id,
              date: "2026-11-27",
              description: "Private income",
              amount: "100",
              currency: "CAD",
              requestKey: randomUUID(),
            },
            201,
          );
          records.transfer = await request(
            actor,
            "/api/finance/transactions",
            "POST",
            {
              type: "TRANSFER",
              accountId: records.account.id,
              destinationAccountId: records.cash.id,
              date: "2026-11-27",
              description: "Private transfer",
              amount: "10",
              currency: "CAD",
              requestKey: randomUUID(),
            },
            201,
          );
          const history = await request(actor, "/api/finance/transactions");
          assert.ok(
            JSON.stringify(history).includes(`Private expense ${actor.id}`),
          );
          assert.ok(
            !JSON.stringify(history).includes(
              `Private expense ${actor.id === alice.id ? bob.id : alice.id}`,
            ),
          );
        }
        await request(
          bob,
          `/api/finance/transactions/${a.expense.transaction.id}`,
          "GET",
          undefined,
          404,
        );
      },
    );
    await t.test(
      "read-only and ungranted roles cannot mutate or grant themselves authority",
      async () => {
        for (const [url, method] of [
          ["/api/finance/accounts", "POST"],
          ["/api/finance/transactions", "POST"],
          ["/api/todos", "POST"],
          ["/api/projects", "POST"],
          ["/api/events", "POST"],
          ["/api/knowledge", "POST"],
          ["/api/work-contacts", "POST"],
          ["/api/activity-types", "POST"],
        ]) {
          await request(reader, url, method, {}, 403);
          await request(denied, url, method, {}, 403);
        }
        await request(
          alice,
          "/api/admin/users",
          "POST",
          { action: "assign-role", userId: alice.id, role: "OWNER" },
          403,
        );
        await request(
          alice,
          "/api/account",
          "POST",
          { role: "OWNER", accessRoleId: fixture.fullRole },
          400,
        );
        await request(denied, "/api/finance/accounts", "GET", undefined, 403);
      },
    );
    await t.test(
      "global search and reports remain private and filter unavailable modules",
      async () => {
        const result = await request(alice, "/api/search", "POST", {
          query: "Private",
          kind: "all",
          view: "dialog",
          page: 1,
          includeArchived: false,
        });
        assert.ok(!JSON.stringify(result).includes(`Private task ${bob.id}`));
        assert.ok(JSON.stringify(result).includes(`Private task ${alice.id}`));
        const report = await request(alice, "/api/weekly-report");
        assert.ok(!JSON.stringify(report).includes(`Private task ${bob.id}`));
        await request(denied, "/api/search", "POST", { query: "Private" }, 403);
        await request(denied, "/api/weekly-report", "GET", undefined, 403);
      },
    );
    await t.test(
      "private receipt/pay stub files, exports and statement matches reject foreign IDs",
      async () => {
        const { PDFDocument } = await import("pdf-lib");
        const pdf = await PDFDocument.create();
        pdf.addPage().drawText("Private document fixture");
        const bytes = await pdf.save();
        const form = (
          details,
          contents = bytes,
          name = "private.pdf",
          type = "application/pdf",
        ) => {
          const body = new FormData();
          body.set("details", JSON.stringify(details));
          body.set("file", new Blob([contents], { type }), name);
          return body;
        };
        const expense = await request(
          alice,
          "/api/finance/expenses",
          "POST",
          form({
            merchant: "Private receipt",
            date: "2026-11-27",
            accountId: a.account.id,
            categoryId: a.category.id,
            currency: "CAD",
            subtotal: "9.99",
            tax: "0",
            tip: "0",
            total: "9.99",
            transactionAction: "CREATE",
            requestKey: randomUUID(),
          }),
          201,
        );
        assert.ok(expense.receipt.id);
        const ownerFile = `/api/finance/expenses/${expense.receipt.id}/document`;
        const original = await request(alice, ownerFile);
        assert.ok(original.startsWith("%PDF-"));
        await request(bob, ownerFile, "GET", undefined, 404);
        await request(reader, ownerFile, "GET", undefined, 403);
        const sourceType = await request(
          alice,
          "/api/finance/income-source-types",
          "POST",
          { name: "Private employment type" },
          201,
        );
        const source = await request(
          alice,
          "/api/finance/income-sources",
          "POST",
          { name: "Private employer", typeId: sourceType.type.id },
          201,
        );
        const payDocument = await PDFDocument.create();
        payDocument.addPage().drawText("Different pay stub fixture");
        const payBytes = await payDocument.save();
        assert.notDeepEqual(Buffer.from(bytes), Buffer.from(payBytes));
        const income = await request(
          alice,
          "/api/finance/income",
          "POST",
          form(
            {
              sourceId: source.source.id,
              description: "Private pay",
              date: "2026-11-27",
              accountId: a.account.id,
              currency: "CAD",
              grossAmount: "117.23",
              netAmount: "117.23",
              deductions: [],
              requestKey: randomUUID(),
            },
            payBytes,
          ),
          201,
        );
        assert.ok(income.record.id);
        await request(
          bob,
          `/api/finance/income/${income.record.id}/document`,
          "GET",
          undefined,
          404,
        );
        const statement = await request(
          alice,
          "/api/finance/imports",
          "POST",
          form(
            {
              accountId: a.account.id,
              periodStart: "2026-11-01",
              periodEnd: "2026-11-30",
            },
            "date,ref #,description,amount\n2026-11-27,private-ref,Private expense,-12.34\n",
            "statement.csv",
            "text/csv",
          ),
          201,
        );
        let batch = statement.batch;
        assert.ok(batch.id);
        await request(
          bob,
          `/api/finance/imports/${batch.id}`,
          "GET",
          undefined,
          404,
        );
        await request(
          bob,
          `/api/finance/imports/${batch.id}/document`,
          "GET",
          undefined,
          404,
        );
        await request(
          alice,
          `/api/finance/imports/${batch.id}`,
          "PATCH",
          {
            expectedRevision: batch.revision,
            rows: [
              {
                id: batch.rows[0].id,
                action: "MATCH",
                review: {
                  ...batch.rows[0].review,
                  matchId: b.expense.transaction.id,
                },
              },
            ],
          },
          409,
        );
        batch = (
          await request(alice, `/api/finance/imports/${batch.id}`, "PATCH", {
            expectedRevision: batch.revision,
            rows: [
              {
                id: batch.rows[0].id,
                action: "MATCH",
                review: {
                  ...batch.rows[0].review,
                  matchId: a.expense.transaction.id,
                },
              },
            ],
          })
        ).batch;
        assert.ok(batch.rows[0].transactionId);
        const csv = await request(alice, "/api/finance/exports/transactions");
        assert.ok(csv.includes(`Private expense ${alice.id}`));
        assert.ok(!csv.includes(`Private expense ${bob.id}`));
        await request(
          denied,
          "/api/finance/exports/transactions",
          "GET",
          undefined,
          403,
        );
      },
    );
    await t.test(
      "published Knowledge is an explicit snapshot and never opens owner drafts or originals",
      async () => {
        const ownerArticle = await request(
          fixture.owner,
          "/api/knowledge",
          "POST",
          {
            title: "Published guide",
            body: "Original public text\n\n[Private task](/todos/1)",
            type: "REFERENCE",
            tags: [],
          },
          201,
        );
        const published = await request(
          fixture.owner,
          `/api/knowledge/${ownerArticle.id}/publication`,
          "POST",
          { active: true },
          200,
          ownerArticle.revision,
        );
        let article = await request(
          alice,
          `/api/knowledge/publications/${published.id}`,
        );
        assert.ok(article.body.includes("Original public text"));
        assert.ok(!article.body.includes("/todos/1"));
        assert.ok(!article.body.includes("/api/knowledge/images/1/file"));
        await request(
          alice,
          `/api/knowledge/${ownerArticle.id}`,
          "GET",
          undefined,
          404,
        );
        await request(
          alice,
          `/api/knowledge/${a.article.id}/publication`,
          "POST",
          { active: true },
          403,
          a.article.revision,
        );
        const changed = await request(
          fixture.owner,
          `/api/knowledge/${ownerArticle.id}`,
          "PATCH",
          {
            title: "Published guide",
            body: "Private changed draft",
            type: "REFERENCE",
            tags: [],
          },
          200,
          ownerArticle.revision,
        );
        article = await request(
          alice,
          `/api/knowledge/publications/${published.id}`,
        );
        assert.ok(!article.body.includes("Private changed draft"));
        await request(
          fixture.owner,
          `/api/knowledge/${ownerArticle.id}/publication`,
          "POST",
          { active: false },
          200,
          changed.revision,
        );
        await request(
          alice,
          `/api/knowledge/publications/${published.id}`,
          "GET",
          undefined,
          404,
        );
      },
    );
  },
);
