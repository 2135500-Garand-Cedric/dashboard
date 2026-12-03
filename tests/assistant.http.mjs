import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Assistant pages and API enforce the pilot, origin, session and owner boundaries",
  {
    skip: process.env.RUN_ASSISTANT_HTTP_TEST !== "1",
    timeout: 180_000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    try {
      const owner = await fixture.createActor({ owner: true });
      const alice = await fixture.createActor();
      const bob = await fixture.createActor();
      const denied = await fixture.createActor({ granted: false });
      const suspended = await fixture.createActor({ active: false });
      const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
      async function request(
        actor,
        path,
        {
          method = "GET",
          body,
          expected = 200,
          origin = process.env.NEXTAUTH_URL || base,
        } = {},
      ) {
        const response = await fetch(base + path, {
          method,
          redirect: "manual",
          headers: {
            origin,
            ...(actor
              ? { Cookie: `next-auth.session-token=${actor.token}` }
              : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
        const text = await response.text();
        assert.equal(
          response.status,
          expected,
          `${method} ${path}: ${text.slice(0, 200)}`,
        );
        return {
          headers: response.headers,
          body: response.headers
            .get("content-type")
            ?.includes("application/json")
            ? JSON.parse(text)
            : text,
        };
      }
      const settings = {
        pilotEnabled: true,
        paused: false,
        monthlyGlobalUsd: "5",
        monthlyUserUsd: "1",
        maxRequestUsd: "0.10",
      };
      const input = {
        key: randomUUID(),
        message: "Offline private HTTP fixture",
      };
      const requests = "/api/assistant/requests";

      await request(null, requests, {
        method: "POST",
        body: input,
        expected: 401,
      });
      await request(suspended, requests, {
        method: "POST",
        body: input,
        expected: 401,
      });
      await request(denied, requests, {
        method: "POST",
        body: input,
        expected: 403,
      });
      await request(alice, "/api/assistant/settings", { expected: 403 });
      await request(alice, "/api/assistant/reconcile", {
        method: "POST",
        expected: 403,
      });
      assert.match(
        (await request(owner, "/assistant", { expected: 307 })).headers.get(
          "location",
        ),
        /denied=1/,
      );
      await request(owner, "/api/assistant/settings", {
        method: "PUT",
        body: settings,
      });
      await request(alice, requests, {
        method: "POST",
        body: input,
        expected: 403,
        origin: "https://example.invalid",
      });

      const page = await request(owner, "/settings/assistant");
      assert.match(page.body, /Assistant pilot settings/);
      const chat = await request(alice, "/assistant");
      assert.match(chat.body, /Offline pilot/);
      assert.match(chat.body, /href="\/assistant"/);
      assert.doesNotMatch(chat.body, />Read preview</);
      const ownerChat = await request(owner, "/assistant");
      assert.match(ownerChat.body, />Read preview</);
      const previewPath = "/api/assistant/read-preview";
      const previewBody = {
        tool: "find_tasks",
        arguments: { id: null, query: randomUUID() },
      };
      await request(alice, previewPath, {
        method: "POST",
        body: previewBody,
        expected: 403,
      });
      const preview = await request(owner, previewPath, {
        method: "POST",
        body: previewBody,
      });
      assert.deepEqual(preview.body.records, []);
      await request(owner, previewPath, {
        method: "POST",
        body: { ...previewBody, tool: "delete_task" },
        expected: 400,
      });
      assert.match(
        (await request(denied, "/assistant", { expected: 307 })).headers.get(
          "location",
        ),
        /denied=1/,
      );
      const counts = (await request(alice, "/api/assistant/usage")).body;
      assert.equal(counts.attempts, 0);
      assert.deepEqual(
        (await request(owner, "/api/assistant/live")).body.turns,
        [],
      );
      await request(alice, "/api/assistant/live", { expected: 403 });
      await request(owner, "/api/assistant/live", {
        method: "POST",
        body: input,
        expected: 503,
      });
      await request(alice, "/api/assistant/usage?basis=live", {
        expected: 403,
      });
      assert.equal(
        (await request(owner, "/api/assistant/usage?basis=live")).body.basis,
        "live",
      );

      const forged = await request(alice, requests, {
        method: "POST",
        body: { ...input, tool: "write" },
        expected: 400,
      });
      assert.match(forged.body.error, /unsupported fields/);
      const response = await request(alice, requests, {
        method: "POST",
        body: input,
      });
      assert.equal(response.body.status, "SUCCEEDED");
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.equal(
        (await request(alice, `${requests}/${input.key}`)).body.status,
        "SUCCEEDED",
      );
      await request(bob, `${requests}/${input.key}`, { expected: 404 });
      await request(bob, `${requests}/${input.key}`, {
        method: "DELETE",
        expected: 404,
      });
      assert.equal(
        (await request(bob, "/api/assistant/usage")).body.attempts,
        0,
      );
      assert.equal(
        (await request(alice, "/api/assistant/usage")).body.attempts,
        1,
      );
    } finally {
      await fixture.cleanup();
    }
  },
);
