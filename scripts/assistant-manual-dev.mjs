import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import nextEnv from "@next/env";
import { DateTime } from "luxon";
import { PrismaClient } from "../src/generated/prisma/index.js";
import { assistantEvaluationFingerprint } from "../src/lib/assistant/evaluation-fingerprint.mjs";

const action = process.argv[2];
assert.ok(["seed", "status", "clean", "session", "mock", "real"].includes(action), "Choose seed, status, clean, session, mock or real.");
assert.equal(execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(), "feature/assistant-v2");
const launching = action === "mock" || action === "real";
if (launching) execFileSync("docker", ["compose", "-f", "docker-compose.dev.yml", "up", "-d", "--wait", "dashboard-db"], { stdio: "inherit" });
const [container] = JSON.parse(execFileSync("docker", ["inspect", "dashboard-db-dev"], { encoding: "utf8" }));
const labels = container.Config.Labels;
assert.equal(labels["com.docker.compose.project.config_files"], resolve("docker-compose.dev.yml"));
assert.equal(labels["com.docker.compose.service"], "dashboard-db");
assert.ok(container.State.Running && container.NetworkSettings.Ports["5432/tcp"]?.some(
  ({ HostIp, HostPort }) => ["127.0.0.1", "0.0.0.0"].includes(HostIp) && HostPort === "5432",
), "Start the development database from this checkout first.");
nextEnv.loadEnvConfig(process.cwd(), true);
const address = new URL(process.env.DATABASE_URL);
assert.ok(address.protocol === "postgresql:" && ["dashboard-db", "127.0.0.1"].includes(address.hostname)
  && address.port === "5432" && address.pathname === "/dashboard_db" && !address.search && !address.hash,
"Expected the development Compose database on port 5432.");
address.hostname = "127.0.0.1";
process.env.DATABASE_URL = address.href;
const db = new PrismaClient();

const marker = "[assistant-manual-phases-1-3]";
const projectNames = ["AI Test Alpha", "AI Test Beta"];
const stages = ["Intake", "Delivery", "Review"];
const owner = 1;
const zone = "America/Toronto";
const today = DateTime.now().setZone(zone).startOf("day");
const tomorrow = today.plus({ days: 1 });
const period = DateTime.utc().startOf("month").toISODate();
const calendar = [["Morning review", 9, 10], ["Lunch meeting", 12, 13], ["Afternoon workshop", 15, 17]];
const tasks = [
  [
    ["Draft an agenda", "TODO", "URGENT", 0, -2, "Prepare a scoped agenda for the kickoff meeting."],
    ["Confirm expenses", "WAITING", "HIGH", 1, -1, "Review the synthetic cost worksheet and confirm totals."],
    ["Build a checklist", "IN_PROGRESS", "NORMAL", 1, 2, "Break delivery into small reviewable steps."],
    ["Send draft for review", "TODO", "LOW", 2, 4, "Prepare a review draft. No real messages are needed."],
    ["Plan the retrospective", "BACKLOG", "NORMAL", 0, null, "List discussion topics for the retrospective."],
    ["Finish kickoff notes", "DONE", "HIGH", 2, null, "Record the outcome of the kickoff exercise."],
    ["Finish scope outline", "DONE", "NORMAL", 1, null, "Capture scope decisions in the synthetic outline."],
    ["Finish project brief", "DONE", "LOW", 2, null, "Prepare a dashboard-ready project brief."],
    ["Archived Alpha checklist", "DONE", "HIGH", 2, null, "Verify archived records are excluded by default.", true],
  ],
  [
    ["Review accessibility", "TODO", "HIGH", 0, -3, "Check keyboard navigation and focus order."],
    ["Draft acceptance criteria", "IN_PROGRESS", "NORMAL", 1, 3, "Define a short checklist for acceptance."],
    ["Collect example links", "WAITING", "LOW", 1, null, "Collect synthetic references for the demo."],
    ["Finish Beta outline", "DONE", "HIGH", 2, null, "Summarize the test project for handover."],
  ],
];

async function fixtureProjects(tx) {
  return tx.workProject.findMany({ where: { userId: owner, name: { in: projectNames } }, include: { tasks: true } });
}

async function calendarConflicts(tx) {
  const day = tomorrow.toISODate();
  const start = tomorrow.set({ hour: 9 }).toJSDate();
  const end = tomorrow.set({ hour: 17 }).toJSDate();
  return tx.event.count({ where: {
    userId: owner, kind: { in: ["ORDINARY", "WORK_SESSION"] },
    AND: [{ OR: [{ description: null }, { description: { not: marker } }] }, { OR: [
      { date: { lt: end }, OR: [{ endDate: { gt: start } }, { endDate: null, date: { gte: start } }] },
      { allDayStart: { lte: day }, allDayEnd: { gt: day } },
    ] }],
  } });
}

async function setupBudget(tx) {
  await tx.$executeRaw`SELECT "id" FROM "AssistantPolicy" WHERE "id" = 1 FOR UPDATE`;
  const previous = await tx.assistantPolicy.findUniqueOrThrow({ where: { id: 1 } });
  await tx.assistantPolicy.update({ where: { id: 1 }, data: {
    monthlyGlobalUsd: 1, monthlyUserUsd: 1, maxRequestUsd: "0.10", approvalMode: "STRICT",
    pilotEnabled: true, paused: false,
    ...(previous.paused || !previous.pilotEnabled ? { gateVersion: { increment: 1 } } : {}),
  } });
  const controls = await budgetControls(tx);
  if (!controls.some(({ conname }) => conname === "assistant_manual_dev_usd_cap")) {
    await tx.$executeRaw`ALTER TABLE "AssistantPolicy" ADD CONSTRAINT assistant_manual_dev_usd_cap CHECK ("monthlyGlobalUsd" <= 1 AND "monthlyUserUsd" <= 1 AND "maxRequestUsd" <= 1)`;
  }
  if (!controls.some(({ conname }) => conname === "assistant_manual_dev_budget_period")) {
    await tx.$executeRawUnsafe(`ALTER TABLE "AssistantAttempt" ADD CONSTRAINT assistant_manual_dev_budget_period CHECK ("provider" <> 'openai' OR "period" <= DATE '${period}') NOT VALID`);
  }
}

function budgetControls(tx) {
  return tx.$queryRaw`SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE (conname = 'assistant_manual_dev_usd_cap' AND conrelid = '"AssistantPolicy"'::regclass)
      OR (conname = 'assistant_manual_dev_budget_period' AND conrelid = '"AssistantAttempt"'::regclass)`;
}

async function seed(tx) {
  const account = await tx.user.findUniqueOrThrow({ where: { id: owner } });
  assert.ok(account.active && account.role === "OWNER" && (!account.timeZone || account.timeZone === zone),
    "The active development owner must use Toronto time.");
  const projects = await fixtureProjects(tx);
  assert.ok(projects.every(({ objective }) => objective === marker), "A project name is in use by an unrelated record.");
  assert.equal(await calendarConflicts(tx), 0, "The owner has existing Calendar commitments in tomorrow's test window.");
  const recurrenceGap = await tx.recurrenceSeries.count({ where: {
    userId: owner, kind: "EVENT", active: true, anchor: { lt: tomorrow.plus({ days: 1 }).toISODate() },
    generatedThrough: { lt: tomorrow.plus({ days: 1 }).toISODate() },
    OR: [{ until: null }, { until: { gt: tx.recurrenceSeries.fields.generatedThrough } }],
  } });
  assert.equal(recurrenceGap, 0, "Open Calendar through tomorrow so existing recurrences are materialized, then retry.");
  await setupBudget(tx);
  for (const [index, name] of projectNames.entries()) {
    const project = projects.find((row) => row.name === name) ?? await tx.workProject.create({
      data: { userId: owner, name, objective: marker, summary: "Synthetic records for Assistant manual testing." },
      include: { tasks: true },
    });
    const stageIds = [];
    for (const [position, stage] of stages.entries()) {
      const record = await tx.workProjectStage.upsert({
        where: { projectId_name: { projectId: project.id, name: stage } },
        create: { projectId: project.id, name: stage, position }, update: {},
      });
      stageIds.push(record.id);
    }
    for (const [title, status, priorityLevel, stage, due, description, archived] of tasks[index]) {
      const data = {
        userId: owner, projectId: project.id, stageId: stageIds[stage], title,
        description: `${marker} ${description}`, status, priorityLevel,
        deadlineDate: due === null ? null : today.plus({ days: due }).toISODate(),
        completedAt: status === "DONE" ? today.minus({ days: 4 }).toJSDate() : null,
        archivedAt: archived ? today.minus({ days: 1 }).toJSDate() : null,
      };
      const existing = project.tasks.find((row) => row.title === title);
      assert.ok(!existing || existing.description?.startsWith(marker), "A task name is in use by an unrelated record.");
      if (!existing) await tx.todo.create({ data });
      else if (existing.deadlineDate !== data.deadlineDate && due !== null)
        await tx.todo.update({ where: { id: existing.id }, data: { deadlineDate: data.deadlineDate, revision: { increment: 1 } } });
    }
  }
  for (const [name, start, end] of calendar) {
    const title = `AI Test · ${name}`;
    const data = { date: tomorrow.set({ hour: start }).toJSDate(), endDate: tomorrow.set({ hour: end }).toJSDate(), timeZone: zone };
    const existing = await tx.event.findFirst({ where: { userId: owner, title, description: marker } });
    if (!existing) await tx.event.create({ data: { ...data, userId: owner, title, description: marker } });
    else if (existing.date?.getTime() !== data.date.getTime() || existing.endDate?.getTime() !== data.endDate.getTime())
      await tx.event.update({ where: { id: existing.id }, data: { ...data, revision: { increment: 1 } } });
  }
}

async function clean(tx) {
  const projects = await tx.workProject.findMany({ where: { userId: owner, objective: marker }, include: { tasks: true } });
  const projectIds = projects.map(({ id }) => id);
  const ids = projects.flatMap((project) => {
    assert.ok(project.tasks.every(({ description }) => description?.startsWith(marker)),
      "Move any extra tasks out of fixture projects before cleanup.");
    return project.tasks.map(({ id }) => id);
  });
  const tasksWithLinks = await tx.todo.count({ where: { id: { in: ids }, OR: [
    { parentId: { not: null } }, { dependsOnId: { not: null } }, { blockedBy: { some: {} } }, { children: { some: {} } },
    { prerequisites: { some: {} } }, { blocking: { some: {} } }, { relationsAsFirst: { some: {} } },
    { relationsAsSecond: { some: {} } }, { knowledgeLinks: { some: {} } }, { occasionLinks: { some: {} } },
    { calendarLinks: { some: {} } }, { events: { some: {} } }, { recurrenceId: { not: null } },
  ] } });
  const eventWhere = { userId: owner, title: { in: calendar.map(([name]) => `AI Test · ${name}`) }, description: marker };
  const eventsWithLinks = await tx.event.count({ where: { ...eventWhere, OR: [
    { recurrenceId: { not: null } }, { linkedTodoId: { not: null } }, { taskLinks: { some: {} } }, { conversions: { some: {} } },
  ] } });
  const projectsWithLinks = await tx.workProject.count({ where: { id: { in: projectIds }, knowledgeLinks: { some: {} } } });
  assert.equal(tasksWithLinks + eventsWithLinks + projectsWithLinks, 0, "Unlink fixtures from tasks, Calendar and Knowledge before cleanup.");
  await tx.event.deleteMany({ where: eventWhere });
  await tx.todo.deleteMany({ where: { userId: owner, id: { in: ids } } });
  await tx.workProjectStage.deleteMany({ where: { projectId: { in: projectIds } } });
  await tx.workProject.deleteMany({ where: { userId: owner, id: { in: projectIds } } });
}

async function report() {
  const projects = (await fixtureProjects(db)).filter(({ objective }) => objective === marker);
  const { approvalMode, monthlyGlobalUsd, monthlyUserUsd, maxRequestUsd } = await db.assistantPolicy.findUniqueOrThrow({ where: { id: 1 } });
  const [usage] = await db.$queryRaw`SELECT COALESCE(SUM("costUsd"), 0)::text AS settled,
    COALESCE(SUM("reservedUsd") FILTER (WHERE status IN ('PENDING', 'UNKNOWN')
    AND NOT ("outcomeCode" IS NOT DISTINCT FROM 'held' AND "leaseUntil" <= NOW())), 0)::text AS reserved
    FROM "AssistantAttempt" WHERE provider = 'openai' AND period = ${period}::date`;
  const events = await db.event.findMany({ where: { userId: owner, description: marker }, orderBy: { date: "asc" } });
  console.log(JSON.stringify({
    approvalMode, monthlyGlobalUsd, monthlyUserUsd, maxRequestUsd, usage, controls: await budgetControls(db),
    projects: projects.map(({ name, tasks }) => {
      const open = tasks.filter(({ archivedAt, status }) => !archivedAt && !["DONE", "CANCELLED"].includes(status));
      return { name, unarchived: tasks.filter(({ archivedAt }) => !archivedAt).length, incomplete: open.length,
        overdueIncomplete: open.filter(({ deadlineDate }) => deadlineDate && deadlineDate < today.toISODate()).length,
        archived: tasks.filter(({ archivedAt }) => archivedAt).length };
    }),
    commitments: events.map(({ date, endDate }) => [date, endDate].map((value) => DateTime.fromJSDate(value).setZone(zone).toISO())),
    otherCommitmentsTomorrow: await calendarConflicts(db),
  }, null, 2));
}

function developmentKey() {
  if (process.env.ASSISTANT_MANUAL_OPENAI_API_KEY?.trim()) return process.env.ASSISTANT_MANUAL_OPENAI_API_KEY.trim();
  assert.ok(process.stdin.isTTY, "Run this in a terminal to enter your development OpenAI key.");
  const result = spawnSync("bash", ["-c", `read -r -s -p 'Paste your development OpenAI key, then press Enter: ' key && printf '\\n' >&2 && printf '%s' "$key"`], {
    encoding: "utf8", stdio: ["inherit", "pipe", "inherit"],
  });
  return result.stdout?.trim();
}

async function oneTimeLogin(origin) {
  const path = `/sign-in/${randomBytes(32).toString("base64url")}`;
  let used = false;
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    if (used || request.method !== "GET" || request.url !== path) {
      response.writeHead(404).end();
      return;
    }
    used = true;
    try {
      const token = await localSession();
      response.writeHead(303, {
        "Set-Cookie": `next-auth.session-token=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=7200`,
        Location: `${origin}/assistant`,
      }).end();
    } catch {
      response.writeHead(500).end("Local sign-in failed. Restart the development launcher and try again.");
    } finally {
      server.close();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const expiry = setTimeout(() => server.close(), 5 * 60_000);
  server.on("close", () => clearTimeout(expiry));
  return { server, url: `http://localhost:${server.address().port}${path}` };
}

async function launch() {
  const controls = await budgetControls(db);
  assert.ok(controls.some(({ conname }) => conname === "assistant_manual_dev_usd_cap")
    && controls.some(({ conname, definition }) => conname === "assistant_manual_dev_budget_period" && definition.includes(period)),
  "The fixed development budget is missing or expired. Review Assistant usage before continuing.");
  const mock = action === "mock";
  const key = mock ? "assistant-local-http-fixture" : developmentKey();
  if (action === "real") assert.ok(key && key !== "assistant-local-http-fixture", "Set a development OpenAI API key first.");
  mkdirSync("dev", { recursive: true });
  writeFileSync("dev/assistant-tsconfig.json", '{ "extends": "../tsconfig.json", "compilerOptions": { "baseUrl": ".." } }\n');
  const port = "3000";
  const origin = `http://localhost:${port}`;
  const env = {
    ...process.env, NODE_ENV: "development", NEXTAUTH_URL: origin, EMAIL_ENABLED: "false", PUSH_ENABLED: "false",
    ASSISTANT_MANUAL_LOCAL: "1",
    ASSISTANT_LIVE_ENABLED: "true", ASSISTANT_LIVE_SOURCES: "tasks,projects,calendar,notepad,knowledge",
    ASSISTANT_EVALUATION_FINGERPRINT: assistantEvaluationFingerprint(),
    OPENAI_API_KEY: key,
    NODE_OPTIONS: mock ? "--import=./tests/helpers/offline-network.mjs --import=./tests/helpers/assistant-http-provider.mjs" : "",
    NEXT_FONT_GOOGLE_MOCKED_RESPONSES: resolve("tests/helpers/next-offline-fonts.cjs"),
    NEXT_TELEMETRY_DISABLED: "1",
    RUN_ASSISTANT_STREAM_HTTP_TEST: mock ? "1" : "0",
    ASSISTANT_MANUAL_MOCK: mock ? "1" : "0",
    ASSISTANT_HTTP_FIXTURE_DELAY_MS: "1800",
  };
  const login = await oneTimeLogin(origin);
  const cli = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", port],
    { env, stdio: "inherit" });
  function stop() {
    login.server.close();
    cli.kill("SIGTERM");
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    console.log(`\nDashboard: ${origin}/assistant\nOne-time local sign-in link (valid for 5 minutes): ${login.url}\n`);
    const [code] = await once(cli, "exit");
    process.exitCode = code ?? 0;
  } finally {
    login.server.close();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

async function localSession() {
  const account = await db.user.findUniqueOrThrow({ where: { id: owner } });
  assert.ok(account.active && account.role === "OWNER", "An active development owner is required.");
  const token = randomBytes(32).toString("base64url");
  await db.authSession.create({ data: {
    userId: owner, tokenHash: createHash("sha256").update(token).digest("hex"), expires: new Date(Date.now() + 2 * 60 * 60_000),
  } });
  return token;
}

try {
  const [identity] = await db.$queryRaw`SELECT current_database() AS name, inet_server_addr()::text AS server`;
  assert.equal(identity.name, "dashboard_db");
  assert.ok(identity.server, "Expected the verified development TCP connection.");
  if (action === "seed" || action === "clean")
    await db.$transaction(action === "seed" ? seed : clean, { isolationLevel: "Serializable", timeout: 15_000 });
  if (launching) await launch();
  else if (action === "session") console.log(await localSession());
  else await report();
} finally {
  await db.$disconnect();
}
