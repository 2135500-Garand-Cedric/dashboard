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

test(
  "authorized chat emits streamed text and commits one result that can be checked by request key",
  { skip: process.env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "1", timeout: 180_000 },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient();
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    const key = randomUUID();
    const structuredKey = randomUUID();
    const fixtureTitle = "Structured phase 2 HTTP fixture";
    let memberId;
    const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
    try {
      const owner = await fixture.createActor({ owner: true });
      const member = await fixture.createActor();
      memberId = member.id;
      await db.assistantPolicy.update({
        where: { id: 1 },
        data: { pilotEnabled: true, paused: false, monthlyGlobalUsd: 5, monthlyUserUsd: 1, maxRequestUsd: "0.10" },
      });
      function post(actor, body = { key, message: "Please stream this test reply." }) {
        return fetch(`${base}/api/assistant/live`, {
          method: "POST",
          headers: {
            origin: base,
            accept: "application/x-ndjson",
            "content-type": "application/json",
            cookie: `next-auth.session-token=${actor.token}`,
          },
          body: JSON.stringify(body),
        });
      }
      assert.equal((await post(member)).status, 403);
      const response = await post(owner);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /application\/x-ndjson/);
      assert.match(response.headers.get("cache-control"), /no-store/);
      const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(events, [
        { type: "progress", stage: "generating" },
        { type: "delta", text: "Streamed" },
        { type: "result", result: { status: "SUCCEEDED", message: "Streamed dashboard fixture reply.", retryable: false } },
      ]);
      const status = await fetch(`${base}/api/assistant/live/${key}`, {
        headers: { cookie: `next-auth.session-token=${owner.token}` },
      });
      assert.equal(status.status, 200);
      assert.deepEqual(await status.json(), events.at(-1).result);
      const replay = (await (await post(owner)).text()).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(replay, [events.at(-1)]);
      const request = await db.assistantRequest.findUniqueOrThrow({
        where: { userId_requestKey: { userId: owner.id, requestKey: key } },
        include: { attempts: true },
      });
      assert.equal(request.attempts.length, 1);
      assert.equal(request.attempts[0].providerRequestId, "req_http_fixture");

      await db.todo.create({ data: { userId: owner.id, title: fixtureTitle } });
      await db.todo.create({ data: { userId: member.id, title: fixtureTitle } });
      const aggregate = await post(owner, {
        key: structuredKey, message: "Count the structured HTTP fixture tasks.",
      });
      assert.equal(aggregate.status, 200);
      const aggregateEvents = (await aggregate.text()).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(aggregateEvents.filter(({ type }) => type === "progress").map(({ stage }) => stage),
        ["generating", "tools", "generating"]);
      const verified = aggregateEvents.at(-1).result;
      assert.equal(verified.status, "SUCCEEDED");
      assert.equal(verified.message, "You have 1 matching task [S1].");
      assert.deepEqual(verified.sources, [{ reference: "S1", title: "tasks · 1 matching record", href: "/todos", readOnly: true }]);
    } finally {
      await db.assistantRequest.deleteMany({ where: { userId: 1, requestKey: { in: [key, structuredKey] } } });
      await db.todo.deleteMany({ where: { title: fixtureTitle, userId: { in: memberId === undefined ? [1] : [1, memberId] } } });
      await fixture.cleanup();
    }
  },
);
