import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Assistant shows the missing-key state, exposes real-only Usage and protects owner routes",
  {
    skip: process.env.RUN_ASSISTANT_HTTP_TEST !== "1",
    timeout: 180_000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient();
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    try {
      const owner = await fixture.createActor({ owner: true });
      const member = await fixture.createActor();
      const denied = await fixture.createActor({ granted: false });
      const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
      async function request(
        actor,
        path,
        expected,
        method = "GET",
        body,
        origin = process.env.NEXTAUTH_URL || base,
      ) {
        const response = await fetch(base + path, {
          method,
          redirect: "manual",
          signal: AbortSignal.timeout(60_000),
          headers: {
            origin,
            ...(actor
              ? { Cookie: `next-auth.session-token=${actor.token}` }
              : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await response.text();
        assert.equal(
          response.status,
          expected,
          `${method} ${path}: ${text.slice(0, 180)}`,
        );
        return response.headers
          .get("content-type")
          ?.includes("application/json")
          ? JSON.parse(text)
          : text;
      }
      const input = { key: randomUUID(), message: "Private HTTP fixture" };
      await request(null, "/api/assistant/live", 401, "POST", input);
      await request(member, "/api/assistant/live", 403, "POST", input);
      await request(
        owner,
        "/api/assistant/live",
        403,
        "POST",
        input,
        "https://example.invalid",
      );
      const unavailable = await request(
        owner,
        "/api/assistant/live",
        503,
        "POST",
        input,
      );
      assert.match(unavailable.error, /API key is missing/);
      assert.match(
        await request(owner, "/assistant", 200),
        /OpenAI API key is missing/,
      );
      assert.match(
        await request(owner, "/settings/assistant", 200),
        /OpenAI API key is missing/,
      );
      await request(denied, "/assistant", 307);
      assert.equal(
        (await request(member, "/api/assistant/usage", 200)).attempts,
        0,
      );
      await request(denied, "/api/assistant/usage", 403);
      await request(member, "/api/assistant/proposals", 403);
      assert.deepEqual(
        (await request(owner, "/api/assistant/proposals", 200)).proposals,
        [],
      );
      await request(owner, "/api/assistant/requests", 404, "POST", input);
      await request(owner, "/api/assistant/read-preview", 404, "POST", input);
    } finally {
      await fixture.cleanup();
    }
  },
);
