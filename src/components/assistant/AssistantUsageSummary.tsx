"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { primaryButton, secondaryButton } from "@/components/finance/shared";
import type { AssistantUsage } from "@/lib/assistant/contracts";

const budgetColors = ["bg-blue-500", "bg-amber-500", "bg-foreground/10"];

export default function AssistantUsageSummary({
  usage,
}: {
  usage: AssistantUsage;
}) {
  const [metric, setMetric] = useState<"attempts" | "cost">("attempts");
  const showingCost = metric === "cost";
  const live = usage.basis === "live";
  const digits = live ? 9 : 8;
  const limit = Number(usage.limitUsd);
  const settled = Number(usage.settledUsd);
  const reserved = Number(usage.reservedUsd);
  const allocated = settled + reserved;
  const barTotal = Math.max(limit, allocated, Number.EPSILON);
  const percentAllocated = limit > 0 ? (allocated / limit) * 100 : 0;
  const allocatedLabel =
    percentAllocated > 0 && percentAllocated < 0.01
      ? "<0.01%"
      : `${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(percentAllocated)}%`;
  const budget = [
    { label: "Settled", dollars: usage.settledUsd, share: settled / barTotal },
    {
      label: "Reserved",
      dollars: usage.reservedUsd,
      share: reserved / barTotal,
    },
    {
      label: "Remaining",
      dollars: usage.remainingUsd,
      share: Number(usage.remainingUsd) / barTotal,
    },
  ];
  const plot = usage.daily.map((row) => ({
    ...row,
    cost: Number(row.settledUsd),
  }));
  const activeDays = usage.daily.filter((day) => day.attempts > 0);
  const tooltipDate = (day: number) =>
    `${usage.month}-${String(day).padStart(2, "0")}`;

  return (
    <div className="space-y-4">
      <section className="card min-w-0 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">
              {live
                ? "Estimated API cost and budget"
                : "Synthetic monthly budget"}
            </h2>
            <p className="text-sm text-foreground/65">
              {usage.month} UTC · USD
            </p>
          </div>
          <p className="text-sm text-foreground/75">
            <strong>{allocatedLabel}</strong> allocated · ${usage.limitUsd} cap
          </p>
        </div>
        <div
          aria-hidden="true"
          className="flex h-3 overflow-hidden rounded-full bg-foreground/10"
        >
          {budget.map(({ label, share }, index) => (
            <div
              key={label}
              className={budgetColors[index]}
              style={{ width: `${share * 100}%` }}
            />
          ))}
        </div>
        <dl className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-3">
          {budget.map(({ label, dollars }, index) => (
            <div key={label} className="min-w-0">
              <dt className="flex items-center gap-2 text-sm text-foreground/75">
                <span
                  aria-hidden="true"
                  className={`size-2.5 shrink-0 rounded-full ${budgetColors[index]}`}
                />
                {label}
              </dt>
              <dd className="break-all font-mono text-sm tabular-nums sm:text-base">
                ${dollars}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="card min-w-0 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Daily activity</h2>
            <p className="text-sm text-foreground/65">
              {usage.requests ?? usage.attempts} requests · {usage.attempts}{" "}
              attempts · {usage.failed} failed · {usage.unknown} unresolved
              {live && ` · ${usage.pending ?? 0} reserved slots`}
            </p>
          </div>
          {usage.attempts > 0 && (
            <div
              aria-label="Chart metric"
              role="group"
              className="flex flex-wrap gap-2"
            >
              <button
                type="button"
                aria-pressed={!showingCost}
                className={showingCost ? secondaryButton : primaryButton}
                onClick={() => setMetric("attempts")}
              >
                Attempts
              </button>
              <button
                type="button"
                aria-pressed={showingCost}
                className={showingCost ? primaryButton : secondaryButton}
                onClick={() => setMetric("cost")}
              >
                Settled cost
              </button>
            </div>
          )}
        </div>

        {usage.attempts === 0 ? (
          <p className="rounded-lg border border-dashed border-card-border p-4 text-sm text-foreground/65">
            No requests this month. Send a message in Chat to see activity here.
          </p>
        ) : showingCost && settled === 0 ? (
          <p className="rounded-lg border border-dashed border-card-border p-4 text-sm text-foreground/65">
            {live
              ? "No estimated API costs have settled this month."
              : "No synthetic costs have settled this month."}
          </p>
        ) : (
          <div className="h-52 min-w-0 sm:h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={plot}
                accessibilityLayer
                aria-label={
                  showingCost
                    ? live
                      ? "Daily estimated API cost in USD"
                      : "Daily synthetic settled cost in USD"
                    : "Daily request attempts"
                }
                margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              >
                <CartesianGrid
                  stroke="var(--card-border)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="day"
                  minTickGap={12}
                  tick={{ fill: "var(--foreground)", fontSize: 11 }}
                />
                <YAxis
                  width={showingCost ? 80 : 32}
                  allowDecimals={showingCost}
                  tickFormatter={(value: number) =>
                    showingCost
                      ? `$${value.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "")}`
                      : String(value)
                  }
                  tick={{ fill: "var(--foreground)", fontSize: 11 }}
                />
                <Tooltip
                  labelFormatter={(day) => tooltipDate(Number(day))}
                  formatter={(value) =>
                    showingCost ? `$${Number(value).toFixed(digits)}` : value
                  }
                  contentStyle={{
                    color: "var(--foreground)",
                    background: "var(--card-bg)",
                    borderColor: "var(--card-border)",
                    borderRadius: "0.5rem",
                  }}
                  itemStyle={{ color: "var(--foreground)" }}
                />
                <Bar
                  dataKey={metric}
                  name={
                    showingCost
                      ? live
                        ? "Estimated API cost (USD)"
                        : "Synthetic settled cost (USD)"
                      : "Attempts"
                  }
                  fill={showingCost ? "#0d9488" : "#3b82f6"}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={30}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {activeDays.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm text-foreground/75">
              View daily totals
            </summary>
            <table className="mt-2 w-full text-left text-sm tabular-nums">
              <thead className="border-b border-card-border">
                <tr>
                  <th scope="col" className="py-2">
                    Date (UTC)
                  </th>
                  <th scope="col">Attempts</th>
                  <th scope="col" className="text-right">
                    Settled (USD)
                  </th>
                </tr>
              </thead>
              <tbody>
                {activeDays.map(({ day, attempts, settledUsd }) => (
                  <tr key={day} className="border-b border-card-border">
                    <th scope="row" className="py-2 font-normal">
                      {tooltipDate(day)}
                    </th>
                    <td>{attempts}</td>
                    <td className="text-right font-mono">${settledUsd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>
      {!!usage.byModel?.length && (
        <section className="card min-w-0 space-y-3">
          <h2 className="text-lg font-semibold">
            {live
              ? "API usage by model and feature"
              : "Synthetic use by model and feature"}
          </h2>
          <ul className="divide-y divide-card-border">
            {usage.byModel.map((row) => (
              <li
                key={`${row.model}:${row.feature}`}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div>
                  <p className="font-medium">
                    {row.model} ·{" "}
                    <span className="capitalize">{row.feature}</span>
                  </p>
                  <p className="text-sm text-foreground/65">
                    {row.attempts.toLocaleString()}{" "}
                    {row.attempts === 1 ? "attempt" : "attempts"} ·{" "}
                    {row.inputTokens.toLocaleString()} input /{" "}
                    {row.outputTokens.toLocaleString()} output tokens
                    {live &&
                      ` · ${row.cachedInputTokens ?? 0} cached / ${row.cacheWriteInputTokens ?? 0} cache writes`}
                  </p>
                </div>
                <p className="font-mono text-sm tabular-nums">
                  ${row.settledUsd} USD
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
