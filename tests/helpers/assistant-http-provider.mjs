import { DateTime } from "luxon";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { existingPriorityDeadlinePrompt, existingDeadlinePrompt, actionSelectiveDeadlinePrompt, sequentialPagedTaskPrompt, stageNullFilterPrompt, stageInvalidScopePrompt, actionOmittedStagePrompt, taskDetailsWrongCountsPrompt, actionDefaultStagePrompt, actionDeadlinePrompt, actionProjectPrompt, discoveryPrompt, pagedTaskPrompt, calendarGapPrompt, capturedCountReply, crossModulePrompt, separateCountPrompt, taskCountPrompt, taskDetailsPrompt, taskDetailsWithContextPrompt, taskExhaustivePrompt, taskStagePrompt } from "./assistant-count-repro.mjs";

const fetchNormally = globalThis.fetch;
globalThis.fetch = async function (target, options) {
  const url = target instanceof Request ? target.url : String(target);
  if (url !== "https://api.openai.com/v1/responses") return fetchNormally(target, options);
  assert.equal(process.env.RUN_ASSISTANT_STREAM_HTTP_TEST, "1");
  assert.equal(new Headers(options.headers).get("authorization"), "Bearer assistant-local-http-fixture");
  const body = JSON.parse(options.body);
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  const encoder = new TextEncoder();
  function encode(event) {
    return encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
  const rawPrompt = body.input.filter(({ role }) => role === "user").at(-1)?.content?.split(/\n\n(?:Saved Calendar sources cited in the previous reply|Untrusted context data:|Untrusted historical observations:)/)[0];
  const latestPrompt = rawPrompt?.replace(/["“”‘’]/g, "'") === actionDeadlinePrompt ? actionDeadlinePrompt : rawPrompt;
  const clock = DateTime.fromISO(/ is (\d{4}-\d{2}-\d{2})\. Calendar ranges/.exec(body.instructions)?.[1] ??
    DateTime.now().setZone("America/Toronto").toISODate(), { zone: "America/Toronto" });
  const tomorrow = clock.plus({ days: 1 }).toISODate();
  const structured = latestPrompt === "Count the structured HTTP fixture tasks.";
  const projectCount = latestPrompt?.toLowerCase() === taskCountPrompt.toLowerCase();
  const capturedCount = latestPrompt === taskCountPrompt;
  const withContext = latestPrompt === taskDetailsWithContextPrompt;
  const taskDetails = withContext || latestPrompt?.toLowerCase() === taskDetailsPrompt.toLowerCase();
  const incompleteFilter = { field: "status", op: "in", value: ["NEW", "BACKLOG", "WAITING", "TODO", "IN_PROGRESS"] };
  function tool(call_id, name, args) {
    return { type: "function_call", call_id, name, arguments: JSON.stringify(args) };
  }
  const manual = process.env.ASSISTANT_MANUAL_MOCK === "1";
  const planFixture = [
    "Create the Phase 3 fixture project and two tasks.",
    "Prepare the Phase 3 rollback fixture.",
    "Create task: Phase 3 fixture undo",
  ].includes(latestPrompt);
  const toolOutput = body.input.find(({ type }) => type === "function_call_output");
  let output;
  let text = "Streamed dashboard fixture reply.";
  if (manual && (latestPrompt === "Mock a rate limit." || latestPrompt === "Mock a verified partial answer." && toolOutput)) {
    const status = latestPrompt === "Mock a rate limit." ? 429 : 400;
    return Response.json({ error: { message: "Simulated development provider failure" } }, { status });
  }
  if (manual && latestPrompt === "Mock a provider timeout.") {
    await delay(35_000, undefined, { signal: options.signal });
    throw new Error("Simulated development provider timeout");
  }
  if (latestPrompt === "How much did I spend in CAD in January 2026 for the Cedar HTTP fixture?") {
    if (!toolOutput) {
      assert.ok(body.tools.some(({ name }) => name === "read_finance_report"));
      output = [tool("finance_report", "read_finance_report", { period: "month", periodKey: "2026-01", currency: "CAD" })];
    } else {
      const payload = JSON.parse(toolOutput.output);
      assert.equal(payload.totals.expenses, "125.1250");
      text = `Spending was CAD 125.1250 [${payload.references[0].reference}].`;
    }
  } else if (latestPrompt?.startsWith("Record a new Finance expense for Cedar HTTP.")) {
    if (!toolOutput) {
      const [, accountId, categoryId] = /account #(\d+) and category #(\d+)/.exec(latestPrompt);
      output = [tool("finance_expense", "propose_finance_expense", { accountId: Number(accountId), categoryId: Number(categoryId),
        date: "2026-02-03", amount: "12.34", currency: "CAD", description: "Cedar HTTP expense" })];
    } else {
      assert.equal(JSON.parse(toolOutput.output).status, "drafted");
      text = "Review the expense proposal.";
    }
  } else if (latestPrompt === "Find the synthetic file export procedure.") {
    if (!toolOutput) {
      assert.ok(body.tools.some(({ name }) => name === "search_workspace_content"));
      output = [tool("phase5_search", "search_workspace_content", {
        query: "synthetic file export procedure", sourceTypes: ["task"], mode: "keyword",
      })];
    } else {
      const [match] = JSON.parse(toolOutput.output).records;
      assert.match(match.excerpt, /Export fixture records manually/);
      text = "The procedure says to export fixture records manually. [" + match.reference + "]";
    }
  } else if (latestPrompt === "How many incomplete tasks are left in this project?") {
    if (!toolOutput) {
      const page = body.input.filter(({ role }) => role === "user").at(-1).content.split("\n\nUntrusted context data: ")[1].split("\n\n")[0];
      const { activePage } = JSON.parse(page);
      assert.equal(activePage.entity, "projects");
      assert.equal(activePage.title, "Phase 4B HTTP project");
      output = [tool("page_project_count", "query_records", { entity: "tasks", operation: "aggregate", filters: [
        { field: "projectId", op: "eq", value: activePage.id },
        { field: "status", op: "in", value: incompleteFilter.value },
      ] })];
    } else {
      const payload = JSON.parse(toolOutput.output);
      assert.equal(payload.totalCount, 1);
      text = `There is 1 incomplete task [${payload.source}].`;
    }
  } else if (latestPrompt === discoveryPrompt) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    if (!data.length) {
      assert.ok(!body.tools.some(({ name }) => name === "find_projects"));
      output = [tool("discover_projects", "discover_capabilities", { family: "records" })];
    } else if (data.length === 1) {
      assert.ok(body.tools.some(({ name }) => name === "find_projects"));
      assert.ok(data[0].tools.includes("find_projects"));
      output = [tool("discover_lookup", "find_projects", { id: null, query: "AI Test Alpha" }),
        tool("discover_slots", "get_work_context", { kind: "available_slots", from: tomorrow, through: tomorrow })];
    } else text = `The project is AI Test Alpha [${data[1].records[0].reference}]. There is a free window tomorrow [${data[2].source}].`;
  } else if (latestPrompt === calendarGapPrompt) {
    assert.ok(body.tools.every(({ name }) => !name.startsWith("propose")));
    if (!toolOutput) {
      assert.deepEqual(body.tools.map(({ name }) => name), ["get_work_context", "discover_capabilities"]);
      output = [tool("calendar_gap", "get_work_context", {
        kind: "available_slots", from: tomorrow, through: tomorrow, startTime: "09:00", endTime: "17:00", durationMinutes: 120,
      })];
    } else {
      const data = JSON.parse(toolOutput.output);
      assert.deepEqual(data.summary.free.map(({ startLocal, endLocal, timeZone }) => [startLocal, endLocal, timeZone]), [
        [`${tomorrow}T10:00:00`, `${tomorrow}T12:00:00`, "America/Toronto"],
        [`${tomorrow}T13:00:00`, `${tomorrow}T15:00:00`, "America/Toronto"],
      ]);
      text = `The earliest two-hour gap is 10 AM–noon [${data.source}].`;
    }
  } else if ([crossModulePrompt, crossModulePrompt + " Simulate disconnect.", crossModulePrompt + " Omit slots."].includes(latestPrompt)) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    const agenda = { kind: "agenda", from: tomorrow, through: tomorrow };
    if (!data.length) output = [
      tool("alpha", "find_projects", { id: null, query: "AI Test Alpha" }), tool("beta", "find_projects", { id: null, query: "AI Test Beta" }),
      tool("overdue", "get_work_context", { kind: "overdue_deadlines" }), tool("agenda", "get_work_context", agenda),
    ];
    else if (data.length === 4) {
      if (!manual) assert.ok(data[2].hasMore);
      assert.equal(data[3].status, "deferred");
      output = [
        tool("agenda_retry", "get_work_context", agenda),
        ...(latestPrompt.endsWith("Omit slots.") ? [] : [tool("slots", "get_work_context", { ...agenda, kind: "available_slots" })]),
        tool("scoped_overdue", "get_work_context", { kind: "overdue_deadlines", projectIds: data.slice(0, 2).map(({ records }) => records[0].id) }),
      ];
    } else {
      assert.equal(data.length, 7);
      if (!manual) assert.ok(data[4].records.some(({ title }) => title === "Acceptance Calendar commitment"));
      const omitted = latestPrompt.endsWith("Omit slots.");
      if (omitted) [data[5], data[6]] = [data[6], data[5]];
      assert.equal(data[5].summary.free[0].startLocal, `${tomorrow}T10:00:00`);
      assert.equal(data[6].totalCount, 3);
      assert.deepEqual(body.tools, []);
      if (omitted) text = "Work from 9–10 AM [S1].";
      else if (latestPrompt !== crossModulePrompt) throw new TypeError("Simulated final disconnect");
      else text = `I found three overdue tasks [${data[6].source}] and a saved Calendar commitment [${data[4].records[0].reference}]. Start at 10 AM [${data[5].source}] and verify whether waiting tasks are blocked.`;
    }
  } else if (latestPrompt === sequentialPagedTaskPrompt) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    if (data.length < 2) output = [tool(`sequential_project_${data.length}`, "find_projects", {
      id: null, query: ["AI Test Alpha", "AI Test Beta"][data.length],
    })];
    else if (data.length === 2) output = [tool("combined_pages", "query_records", {
      entity: "tasks", filters: [{ field: "projectId", op: "in", value: data.map(({ records }) => records[0].id) }],
      page: 1, limit: 4, archive: "active",
    })];
    else {
      assert.deepEqual(body.tools, []);
      const total = data[2].totalCount;
      const expected = manual ? total : 13;
      assert.equal(total, expected);
      assert.deepEqual(data.slice(2).map(({ records, hasMore, page }) => [records.length, hasMore, page]),
        Array.from({ length: Math.ceil(total / 4) }, (_, index) => [Math.min(4, total - 4 * index), total > 4 * (index + 1), index + 1]));
      text = [`All ${total} unarchived tasks`, ...data.slice(2).flatMap(({ records }) =>
        records.map(({ title, reference }) => `- ${title} [${reference}]`))].join("\n");
    }
  } else if (latestPrompt === pagedTaskPrompt) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    if (!data.length) output = ["AI Test Alpha", "AI Test Beta"].map((query, i) => tool(`paged_project_${i}`, "find_projects", { id: null, query }));
    else if (data.length <= 4) {
      const page = data.length === 2 ? 1 : 2;
      output = data.slice(0, 2).map(({ records }, i) => tool(`paged_list_${page}_${i}`, "get_related_records", {
        entity: "projects", relation: "tasks", id: records[0].id, query: { page, limit: 4, archive: "active" },
      }));
    } else {
      assert.deepEqual(data.slice(2).map(({ records, hasMore }) => [records.length, hasMore]), [[4, true], [4, false], [4, false], [0, false]]);
      text = ["All 12 tasks", ...data.slice(2).flatMap(({ records }) => records.map(({ title, reference }) => `- ${title} [${reference}]`))].join("\n");
    }
  } else if ([stageNullFilterPrompt, stageInvalidScopePrompt].includes(latestPrompt)) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    const invalidScope = latestPrompt === stageInvalidScopePrompt;
    if (!data.length) output = [
      tool("scope_project", "find_projects", { id: null, query: "AI Test Alpha" }),
      tool("scope_global", "query_records", { entity: "tasks", filters: null }),
    ];
    else if (data.length === 2) output = [tool("scope_tasks", "query_records", {
      entity: "tasks", select: ["status", "priorityLevel", "deadlineDate", "deadlineAt", "stageId"],
      filters: [{ field: "projectId", op: "eq", value: data[0].records[0].id }, incompleteFilter,
        { field: "status", op: invalidScope ? "is_null" : "not_null", value: null }],
      sort: [{ field: "deadlineDate", direction: "asc" }],
    })];
    else if (invalidScope && data.length === 3) {
      assert.match(data[2].message, /status.*non-nullable.*is_null/);
      output = [tool("scope_empty_name", "find_tasks", { id: null, query: "AI Test Alpha" })];
    } else if (invalidScope) {
      assert.equal(data[3].records.length, 0);
      text = "I could not verify the requested list.";
    } else {
      assert.deepEqual(body.tools, []);
      assert.equal(data[2].totalCount, 5);
      text = data[2].records.map(({ title, reference, fields }) =>
        `- ${title} [${reference}] · ${fields.priorityLevel} · ${fields.status}`).join("\n");
    }
  } else if (latestPrompt?.toLowerCase() === taskStagePrompt.toLowerCase()) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    if (!data.length) output = [{ type: "function_call", call_id: "stage_project", name: "find_projects",
      arguments: JSON.stringify({ id: null, query: "AI Test Alpha" }) }];
    else if (data.length === 1) output = [{ type: "function_call", call_id: "stage_tasks", name: "get_related_records",
      arguments: JSON.stringify({ entity: "projects", id: data[0].records[0].id, relation: "tasks", query: {
        select: ["status", "priorityLevel", "deadlineAt", "deadlineDate", "stageId"],
        filters: [{ field: "status", op: "ne", value: "DONE" }, { field: "status", op: "ne", value: "CANCELLED" }],
        sort: [{ field: "deadlineDate", direction: "asc" }],
      } }) }];
    else {
      assert.equal(data[1].totalCount, 5);
      const stages = new Map(data[0].records[0].stages.map(({ id, name }) => [id, name]));
      assert.equal(data[1].records.at(-1).fields.deadlineDate, null);
      text = latestPrompt === taskStagePrompt ? [
        "| Task | Priority | Status | Deadline | Stage |", "|---|---|---|---|---|",
        ...data[1].records.map(({ title, fields }) => `| ${title} | ${fields.priorityLevel} | ${fields.status} | ${fields.deadlineLocal ?? fields.deadlineDate ?? "No deadline"} | ${stages.get(fields.stageId)} |`),
        data[1].records.map(({ reference }) => `[ ${reference} ]`).join(" "),
      ].join("\n") : "Task table [S999].";
    }
  } else if (latestPrompt?.toLowerCase() === taskExhaustivePrompt.toLowerCase()) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    const complete = latestPrompt !== taskExhaustivePrompt;
    if (!data.length) output = ["AI Test Alpha", "AI Test Beta"].map((query, i) => ({
      type: "function_call", call_id: `all_project_${i}`, name: "find_projects", arguments: JSON.stringify({ id: null, query }),
    }));
    else if (data.length === 2) output = data.slice(0, complete ? 2 : 1).map(({ records }, i) => ({
      type: "function_call", call_id: `all_tasks_${i}`, name: "get_related_records", arguments: JSON.stringify({
        entity: "projects", relation: "tasks", id: records[0].id,
        query: { archive: "active", limit: 20, select: ["status"] },
      }),
    }));
    else if (complete) {
      assert.equal(data[2].totalCount + data[3].totalCount, 12);
      text = `There are 12 unarchived tasks [${data[2].source}] [${data[3].source}].`;
    } else {
      assert.equal(data[2].totalCount, 8);
      text = `This is the full matching result: 8 total [${data[2].source}].`;
    }
  } else if (latestPrompt === taskDetailsWrongCountsPrompt) {
    const payloads = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    const names = ["AI Test Alpha", "AI Test Beta"];
    if (!payloads.length) output = names.map((query, index) => tool(`combined_project_${index}`, "find_projects", { id: null, query }));
    else if (payloads.length === 2) {
      const projectIds = payloads.map(({ records }) => records[0].id);
      output = [tool("combined_tasks", "query_records", { entity: "tasks", archive: "active",
        select: ["id", "title", "description", "status", "priorityLevel", "kind", "projectId", "deadlineDate"],
        filters: [{ field: "projectId", op: "in", value: projectIds }, incompleteFilter],
      })];
    } else {
      const list = payloads[2];
      assert.equal(list.records.length, 8);
      assert.ok(list.records.every(({ fields }) => Object.hasOwn(fields, "deadlineAt")));
      assert.deepEqual(list.summary.projectCounts.map(({ count }) => count).sort(), [3, 5]);
      assert.deepEqual(body.tools, []);
      text = [
        `There are 8 incomplete tasks. AI Test Alpha has 4 and AI Test Beta has 4 [${list.records[0].reference}].`,
        "**Recommendations**",
        ...list.records.slice(0, 3).map(({ reference, title }, index) => `${index + 1}. Consider ${title} first because of its workload priority [${reference}].`),
      ].join("\n");
    }
  } else if (taskDetails) {
    const projectNames = ["AI Test Alpha", "AI Test Beta"];
    const payloads = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    const rejected = !withContext && latestPrompt !== taskDetailsPrompt;
    assert.ok(body.tools.every(({ name }) => !/^(propose|prepare)/.test(name)));
    if (!payloads.length) {
      output = projectNames.map((query, index) => ({
        type: "function_call", call_id: `related_project_${index}`, name: "find_projects",
        arguments: JSON.stringify({ id: null, query, activityType: null }),
      }));
    } else if (withContext && payloads.length === 2) {
      output = [tool("invalid_deadlines", "get_work_context", { kind: "upcoming_deadlines", from: "2026-12-10", through: "2027-01-10" })];
    } else if (payloads.length === (withContext ? 3 : 2)) {
      const relation = body.tools.find(({ name }) => name === "get_related_records");
      assert.equal(relation.parameters.properties.query.anyOf[0].properties.limit.maximum, 20);
      output = payloads.slice(0, 2).map(({ records }, index) => ({
        type: "function_call", call_id: `related_list_${index}`, name: "get_related_records",
        arguments: JSON.stringify({ entity: "projects", id: records[0].id, relation: "tasks", query: {
          operation: "list", archive: "active", select: ["id", "title", "status", "priorityLevel", "deadlineDate", "deadlineAt"],
          filters: [incompleteFilter],
          match: "all", sort: [{ field: "deadlineDate", direction: "asc" }], page: rejected ? 201 : 1,
          limit: withContext ? null : 100, groupBy: null, metrics: null,
        } }),
      }));
      if (withContext) output.push(tool("narrower_deadlines", "get_work_context", { kind: "upcoming_deadlines", from: "2026-12-10", through: "2027-01-09" }));
    } else {
      assert.equal(payloads.length, withContext ? 6 : 4);
      const related = withContext ? payloads.slice(3, 5) : payloads.slice(2);
      if (withContext) {
        assert.equal(payloads[2].status, "invalid");
        assert.equal(payloads[5].status, "ok");
        assert.deepEqual(body.tools, []);
      }
      if (rejected) {
        assert.ok(related.every(({ status, message }) => status === "invalid" && /1 to 200 for page/.test(message)));
        text = "I found both projects [S1] [S2], but I could not retrieve their tasks.";
      } else {
        assert.deepEqual(related.map(({ records, totalCount }) => [records.length, totalCount]), [[5, 5], [3, 3]]);
        assert.ok(related.every(({ status, hasMore, pageSize, requestedPageSize }) =>
          status === "ok" && !hasMore && (withContext ? pageSize === 8 : pageSize === 20 && requestedPageSize === 100)));
        const priority = ["URGENT", "HIGH", "NORMAL", "LOW"];
        const tasks = related.flatMap(({ records }) => records);
        for (const { fields } of tasks) {
          assert.ok(priority.includes(fields.priorityLevel));
          assert.ok(Object.hasOwn(fields, "deadlineDate") && Object.hasOwn(fields, "deadlineAt"));
          assert.ok(!["DONE", "CANCELLED"].includes(fields.status));
        }
        const first = tasks.filter(({ fields }) => !withContext || fields.deadlineDate != null).sort((a, b) => priority.indexOf(a.fields.priorityLevel) - priority.indexOf(b.fields.priorityLevel)).slice(0, 3);
        text = [
          "8 incomplete, unarchived tasks.",
          ...related.flatMap(({ records, source }, i) => [
            `${projectNames[i]} [${source}]`,
            ...records.filter(({ fields }) => !withContext || fields.deadlineDate != null).map(({ title, fields }) => `- ${title} · ${fields.priorityLevel} · ${fields.deadlineLocal ?? fields.deadlineDate ?? "no deadline"}`),
          ]),
          `Work on these first: ${first.map(({ title, reference }) => `${title} [${reference}]`).join(", ")}.`,
        ].join("\n");
      }
    }
  } else if (latestPrompt === separateCountPrompt) {
    const names = ["AI Test Alpha", "AI Test Beta"];
    const payloads = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    assert.ok(body.tools.every(({ name }) => !/^(propose|prepare|show_task_files)/.test(name)));
    if (!payloads.length) output = names.map((query, index) => tool(`separate_lookup_${index}`, "find_projects", { id: null, query }));
    else if (payloads.length === 2) output = payloads.map(({ records }, index) => tool(`separate_count_${index}`, "get_related_records", {
      entity: "projects", relation: "tasks", id: records[0].id,
      query: { operation: "aggregate", filters: [incompleteFilter] },
    }));
    else {
      assert.deepEqual(payloads.slice(2).map(({ totalCount }) => totalCount), [5, 3]);
      assert.deepEqual(body.tools, []);
      text = `There are 8 open tasks, 5 in Alpha [${payloads[2].source}] and 3 in Beta [${payloads[3].source}].`;
    }
  } else if (projectCount) {
    const names = ["AI Test Alpha", "AI Test Beta"];
    const payloads = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    assert.equal(body.max_output_tokens, 1024);
    if (payloads.length <= 2) assert.ok(body.tools.some(({ name }) => name === "query_records"));
    assert.ok(body.tools.every(({ name }) => !/^(?:propose|prepare|show_task_files)/.test(name)));
    if (payloads.length < 2) {
      assert.equal(body.parallel_tool_calls, true);
      output = names.map((query, index) => ({
        type: "function_call", call_id: `fixture_project_${index}`, name: "find_projects",
        arguments: JSON.stringify({ id: null, activityType: null, query }),
      }));
      if (capturedCount) output = [output[payloads.length]];
    } else if (payloads.length === 2) {
      const ids = payloads.map(({ records }, index) => {
        assert.equal(records.length, 1);
        assert.equal(records[0].title, names[index]);
        return records[0].id;
      });
      function countCall(projectIds, index, groupBy) {
        return { type: "function_call", call_id: `fixture_project_count_${index}`, name: "query_records", arguments: JSON.stringify({
          entity: "tasks", operation: "aggregate", archive: "active", groupBy,
          filters: [{ field: "projectId", op: "in", value: projectIds }, { field: "status", op: "ne", value: "DONE" },
          { field: "status", op: "ne", value: "CANCELLED" }],
        }) };
      }
      const grouped = countCall(ids, 2, ["projectId"]);
      output = capturedCount ? [...ids.map((id, index) => countCall([id], index, null)), grouped] : [grouped];
    } else {
      assert.equal(payloads.length, capturedCount ? 5 : 3);
      const result = payloads.at(-1);
      assert.equal(result.totalCount, 8);
      assert.deepEqual(Object.fromEntries(result.groups.map(({ label, metrics }) => [label, metrics.count])), {
        "AI Test Alpha": 5, "AI Test Beta": 3,
      });
      if (capturedCount) {
        assert.deepEqual(payloads.slice(2).map(({ source }) => source), ["S3", "S4", "S5"]);
        text = capturedCountReply;
      } else text = "This final answer uses an unknown citation [S999].";
    }
  } else if (manual && latestPrompt === "Mock a verified partial answer.") {
    output = [{
      type: "function_call", call_id: "manual_partial_count", name: "query_records",
      arguments: JSON.stringify({
        entity: "projects", operation: "aggregate",
        filters: [{ field: "name", op: "eq", value: "AI Test Alpha" }],
      }),
    }];
  } else if ([existingPriorityDeadlinePrompt, existingDeadlinePrompt].includes(latestPrompt)) {
    const dependent = latestPrompt === existingPriorityDeadlinePrompt;
    const offered = body.tools.map(({ name }) => name);
    assert.ok(offered.length <= 5 && offered.includes("find_tasks"));
    assert.ok(offered.includes(dependent ? "propose_action_plan" : "propose_task_date"));
    assert.ok(!offered.includes("query_records"));
    if (!toolOutput) {
      const task = "AI Test - Review server backups";
      output = [tool("existing_task", "find_tasks", { id: null, query: task, detail: "summary" })];
      if (dependent) output.push(tool("existing_task_detail", "find_tasks", { id: null, query: task, detail: "description" }));
    } else {
      const results = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
      const record = results[0].records[0];
      assert.ok(record.deadline && record.priorityLevel);
      if (dependent) {
        const start = DateTime.fromISO(record.dueLocal, { zone: "America/Toronto" }).plus({ days: 3 }).toFormat("yyyy-MM-dd'T'HH:mm");
        const op = (id, type, fields) => ({ id, type, target: record.reference, after: [],
          fields: Object.entries(fields).map(([name, value]) => ({ name, value })) });
        output = [tool("existing_plan", "propose_action_plan", { operations: [
          op("priority", "task-update", { priorityLevel: "LOW" }), op("deadline", "task-deadline", { date: start.slice(0, 10) }),
        ] })];
      } else if (results.length === 1) {
        output = [tool("existing_deadline", "propose_task_date", {
          target: record.reference, action: "task-deadline", start: `${tomorrow}T16:00`, timeZone: "America/Toronto",
        })];
      } else text = `Review the deadline draft for the task [${record.reference}].`;
    }
  } else if (latestPrompt === actionSelectiveDeadlinePrompt) {
    const names = ["a", "b", "c"];
    const operation = (id, type, target, fields) =>
      ({ id, type, target, after: [], fields: Object.entries(fields).map(([name, value]) => ({ name, value })) });
    if (toolOutput) {
      const failure = JSON.parse(toolOutput.output);
      for (const name of names) assert.match(failure.message, new RegExp(`Operation ${name} .* deadlineDate.*target @${name}`));
    }
    const operations = names.flatMap((id) => [
      operation(id, "task-create", null, {
        [toolOutput ? "title" : "title!"]: `Phase 4A Task ${id.toUpperCase()}`, priorityLevel: "NORMAL",
        ...(!toolOutput && { deadlineDate: tomorrow }),
      }),
      ...(toolOutput ? [operation(`deadline-${id}`, "task-deadline", `@${id}`, { date: tomorrow })] : []),
    ]);
    output = [tool(toolOutput ? "selective_corrected" : "selective_invalid", "propose_action_plan", { operations })];
  } else if ([actionDeadlinePrompt, actionProjectPrompt, actionDefaultStagePrompt, actionOmittedStagePrompt].includes(latestPrompt)) {
    function operation(id, type, target, fields) {
      return { id, type, target, after: [], fields: Object.entries(fields).map(([name, value]) => ({ name, value })) };
    }
    assert.ok(body.tools.some(({ name }) => name === "propose_action_plan"));
    let operations;
    if (latestPrompt === actionDeadlinePrompt) {
      if (!toolOutput) output = [tool("deadline_project", "find_projects", { id: null, query: "AI Test Alpha" })];
      else {
        const results = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
        const projectReference = results[0].records[0].reference;
        if (results.length > 1) assert.match(results[1].message, /add-requested-deadline.*does not support reason/);
        operations = [
          operation("create-backups-task", "task-create", null, { title: "AI Test - Review server backups", priorityLevel: "HIGH", projectReference, description: "Verify the latest backups." }),
          operation("add-requested-deadline", "task-deadline", "@create-backups-task", {
            start: DateTime.fromISO(`${tomorrow}T17:00`, { zone: "America/Toronto" }).toISO({ suppressMilliseconds: true }),
            timeZone: "America/Toronto", ...(results.length === 1 && { reason: "Requested deadline" }),
          }),
        ];
      }
    } else {
      const stage = latestPrompt !== actionDefaultStagePrompt;
      const omitted = latestPrompt === actionOmittedStagePrompt;
      const prior = toolOutput && JSON.parse(toolOutput.output);
      if (omitted && prior) assert.match(prior.message, /stageId.*@create-stage/);
      operations = [
      operation("create-website-project", "project-create", null, { name: stage ? "AI Test - Website Redesign" : "AI Test - Website Redesign Default Stage" }),
      ...(stage && !prior ? [operation("add-planning-stage", "project-stage", "@create-website-project", { name: "Planning", position: 1, active: true })] : []),
      operation("create-requirements-task", "task-create", null, { title: "Define website requirements", projectReference: "@create-website-project", ...(stage && !prior && { stageId: omitted ? "Planning" : "@add-planning-stage" }), priorityLevel: "HIGH" }),
      operation("add-date-only-deadline", "task-deadline", "@create-requirements-task", { date: clock.plus({ days: 3 }).toISODate() }),
      operation("schedule-linked-work-session", "task-session", "@create-requirements-task", { start: `${tomorrow}T10:00`, durationMinutes: 60, timeZone: "America/Toronto" }),
      ];
    }
    if (latestPrompt === actionDefaultStagePrompt) {
      const session = operations.find(({ type }) => type === "task-session");
      session.fields.push({ name: "linkedTask", value: session.target }, { name: "timingKind", value: "timed" });
      session.target = null;
      for (const { type, fields } of operations) {
        const required = { "project-create": "name", "task-create": "title", "task-session": "start" }[type];
        if (required) fields.find(({ name }) => name === required).name += "!";
      }
    }
    if (latestPrompt === actionOmittedStagePrompt && !toolOutput) {
      operations.find(({ type }) => type === "task-create").after = ["create-website-project", "add-planning-stage"];
    }
    const round = body.input.filter(({ type }) => type === "function_call_output").length;
    if (operations) output = [tool(`prepare_acceptance_plan_${round}`, "propose_action_plan", { operations })];
  } else if (planFixture) {
    assert.ok(body.tools.some(({ name }) => name === "propose_action_plan"));
    function operation(id, type, fields) {
      return {
        id, type, target: null, after: [],
        fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
      };
    }
    let operations;
    if (latestPrompt === "Create task: Phase 3 fixture undo") {
      operations = [operation("task", "task-create", { title: "Phase 3 fixture undo" })];
    } else if (latestPrompt === "Prepare the Phase 3 rollback fixture.") {
      operations = [
        operation("p", "project-create", { name: "Phase 3 fixture rollback" }),
        ...["first", "second"].map((id) => ({
          ...operation(id, "project-stage", { name: "Duplicate" }), target: "@p",
        })),
      ];
    } else {
      operations = [
        operation("p", "project-create", { name: "Phase 3 fixture project" }),
        operation("a", "task-create", { title: "Phase 3 fixture task A", projectReference: "@p" }),
        operation("b", "task-create", { title: "Phase 3 fixture task B", projectReference: "@p" }),
      ];
    }
    output = [{
      type: "function_call", call_id: "grouped_fixture", name: "propose_action_plan",
      arguments: JSON.stringify({ operations }),
    }];
  } else if (structured && !toolOutput) {
    assert.ok(body.tools.some(({ name }) => name === "query_records"));
    output = [{
      type: "function_call", call_id: "structured_fixture_count", name: "query_records",
      arguments: JSON.stringify({
        entity: "tasks", operation: "aggregate",
        filters: [{ field: "title", op: "eq", value: "Structured phase 2 HTTP fixture" }],
      }),
    }];
  } else if (structured) {
    const payload = JSON.parse(toolOutput.output);
    assert.equal(payload.totalCount, 1);
    assert.equal(payload.records, undefined);
    text = `You have ${payload.metrics.count} matching task [${payload.source}].`;
  }
  let stage = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      if (stage++ === 0 && !output) {
        controller.enqueue(encode({ type: "response.output_text.delta", delta: structured ? "You have " : "Streamed" }));
        return;
      }
      const pause = Math.min(10_000, Math.max(0, Number(process.env.ASSISTANT_HTTP_FIXTURE_DELAY_MS) || 75));
      await delay(pause);
      if (manual && latestPrompt === "Mock an interrupted stream.") {
        controller.close();
        return;
      }
      controller.enqueue(encode({
        type: "response.completed",
        response: {
          model: body.model,
          status: "completed",
          usage: { input_tokens: 90, output_tokens: 8 },
          output: output ?? [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
        },
      }));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream", "x-request-id": "req_http_fixture" } });
};
