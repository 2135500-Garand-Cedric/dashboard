import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { calendarGapPrompt, capturedCountReply, crossModulePrompt, separateCountPrompt, taskCountPrompt, taskDetailsPrompt, taskDetailsWithContextPrompt, taskExhaustivePrompt, taskStagePrompt } from "./assistant-count-repro.mjs";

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
  const latestPrompt = body.input.filter(({ role }) => role === "user").at(-1)?.content?.split("\n\nSaved Calendar sources cited in the previous reply")[0];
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
  if (latestPrompt === calendarGapPrompt) {
    assert.ok(body.tools.every(({ name }) => !name.startsWith("propose")));
    if (!toolOutput) output = [{ type: "function_call", call_id: "calendar_gap", name: "get_work_context", arguments: JSON.stringify({
      kind: "available_slots", from: "2026-12-11", through: "2026-12-11", startTime: "09:00", endTime: "17:00", durationMinutes: 120,
    }) }];
    else {
      const data = JSON.parse(toolOutput.output);
      assert.deepEqual(data.summary.free.map(({ start, end }) => [start, end]), [
        ["2026-12-11T15:00:00.000Z", "2026-12-11T17:00:00.000Z"],
        ["2026-12-11T18:00:00.000Z", "2026-12-11T20:00:00.000Z"],
      ]);
      text = `The earliest two-hour gap is 10 AM–noon [${data.source}].`;
    }
  } else if (latestPrompt === crossModulePrompt) {
    const data = body.input.filter(({ type }) => type === "function_call_output").map(({ output }) => JSON.parse(output));
    const agenda = { kind: "agenda", from: "2026-12-11", through: "2026-12-11" };
    if (!data.length) output = [
      tool("alpha", "find_projects", { id: null, query: "AI Test Alpha" }), tool("beta", "find_projects", { id: null, query: "AI Test Beta" }),
      tool("overdue", "get_work_context", { kind: "overdue_deadlines" }), tool("agenda", "get_work_context", agenda),
    ];
    else if (data.length === 4) {
      assert.equal(data[2].totalCount, 3);
      assert.equal(data[3].status, "deferred");
      output = [tool("agenda_retry", "get_work_context", agenda)];
    } else {
      assert.equal(data.length, 5);
      assert.ok(data[4].records.some(({ title }) => title === "Acceptance Calendar commitment"));
      text = `I found three overdue tasks [${data[2].source}] and a saved Calendar commitment [${data[4].records[0].reference}]. Work around the commitment and verify whether waiting tasks are blocked.`;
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
        ...data[1].records.map(({ title, fields }) => `| ${title} | ${fields.priorityLevel} | ${fields.status} | ${fields.deadlineDate ?? "No deadline"} | ${stages.get(fields.stageId)} |`),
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
        const first = tasks.slice().sort((a, b) => priority.indexOf(a.fields.priorityLevel) - priority.indexOf(b.fields.priorityLevel)).slice(0, 3);
        text = [
          "8 incomplete, unarchived tasks.",
          ...related.flatMap(({ records, source }, i) => [
            `${projectNames[i]} [${source}]`,
            ...records.map(({ title, fields }) => `- ${title} · ${fields.priorityLevel} · ${fields.deadlineDate ?? fields.deadlineAt ?? "no deadline"}`),
          ]),
          `Work on these first: ${first.map(({ title, reference }) => `${title} [${reference}]`).join(", ")}.`,
        ].join("\n");
      }
    }
  } else if (latestPrompt === separateCountPrompt) {
    const names = ["Alpha", "Beta"];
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
