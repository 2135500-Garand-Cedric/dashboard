"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import type { JapaneseStatisticsView, StatisticsPeriod } from "@/lib/japanese/statistics";

const colors = { perfect: "#10b981", good: "#f59e0b", weak: "#f43f5e" };
const categoryColors = [
  "#3b82f6",
  "#8b5cf6",
  "#14b8a6",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#84cc16",
];
const tooltipStyle = {
  background: "var(--card-bg)",
  border: "1px solid var(--card-border)",
  borderRadius: "0.75rem",
  color: "var(--foreground)",
};
const shortDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-CA", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });

const monthLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-CA", {
    timeZone: "UTC",
    month: "short",
    year: "2-digit",
  });

function PeriodBars({
  data,
  title,
  period,
  practiceKind,
}: {
  period: StatisticsPeriod;
  data: { date: string; perfect: number; good: number; weak: number }[];
  title: string;
  practiceKind?: "vocab" | "kanji";
}) {
  const router = useRouter();
  const formatDate = period === "year" ? monthLabel : shortDate;
  const historyLink = (date: string) =>
    `/japanese/practice/history?${new URLSearchParams({ date, kind: practiceKind ?? "vocab", range: period === "year" ? "month" : "day" })}`;
  const selectBar = (entry: { payload?: { date?: string } }) => {
    if (practiceKind && entry.payload?.date) router.push(historyLink(entry.payload.date));
  };
  return (
    <section className="card min-w-0">
      <h2 className="text-lg font-semibold mb-6">{title}</h2>
      <div
        className="h-72 2xl:h-80"
        role="img"
        aria-label={`${title}, ${period === "year" ? "monthly totals for the last 12 months" : "daily totals for the last 30 days"}`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 5, right: 8, left: -20, bottom: 0 }}
            accessibilityLayer
          >
            <CartesianGrid stroke="var(--card-border)" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={formatDate}
              minTickGap={28}
              tick={{ fill: "var(--foreground)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fill: "var(--foreground)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(label) => formatDate(String(label))}
              cursor={{ fill: "var(--card-border)", opacity: 0.4 }}
            />
            <Legend
              iconType="circle"
              iconSize={8}
              wrapperStyle={{ fontSize: 12, paddingTop: 12 }}
            />
            <Bar
              dataKey="perfect"
              name="Perfect"
              stackId="day"
              fill={colors.perfect}
              maxBarSize={22}
              onClick={selectBar}
              cursor={practiceKind ? "pointer" : undefined}
            />
            <Bar
              dataKey="good"
              name="Good"
              stackId="day"
              fill={colors.good}
              maxBarSize={22}
              onClick={selectBar}
              cursor={practiceKind ? "pointer" : undefined}
            />
            <Bar
              dataKey="weak"
              name="Weak"
              stackId="day"
              fill={colors.weak}
              maxBarSize={22}
              radius={[3, 3, 0, 0]}
              onClick={selectBar}
              cursor={practiceKind ? "pointer" : undefined}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {practiceKind && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-blue-500">
            Browse practice sessions by {period === "year" ? "month" : "day"}
          </summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {data
              .filter((day) => day.perfect + day.good + day.weak > 0)
              .map((day) => (
                <Link
                  key={day.date}
                  href={historyLink(day.date)}
                  className="rounded-md border border-card-border px-3 py-2 hover:border-blue-500"
                >
                  {formatDate(day.date)}
                </Link>
              ))}
          </div>
        </details>
      )}
    </section>
  );
}

function LastPracticedChart({
  period,
  data,
  activityFilter,
  onActivityChange,
}: {
  period: StatisticsPeriod;
  data: JapaneseStatisticsView["lastPracticed"];
  activityFilter: string;
  onActivityChange: (activity: string) => void;
}) {
  const activity = data.activities.find(({ id }) => String(id) === activityFilter);
  const series = activity ?? data.all;
  const formatDate = period === "year" ? monthLabel : shortDate;
  const periodLabel = period === "year" ? "Last 12 months" : "Last 30 days";

  return (
    <section className="card min-w-0 xl:col-span-2" aria-labelledby="last-practiced-heading">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 id="last-practiced-heading" className="text-lg font-semibold">Vocabulary last practiced</h2>
        <label className="flex items-center gap-2 text-sm font-medium">
          Activity
          <select
            value={activity ? activityFilter : "all"}
            onChange={(event) => onActivityChange(event.target.value)}
            className="min-w-0 rounded-lg border border-card-border bg-card-bg px-3 py-2"
          >
            <option value="all">All activities</option>
            {data.activities.map(({ id, activity }) => (
              <option key={id} value={id}>{activity}</option>
            ))}
          </select>
        </label>
      </div>
      <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-3 border-b border-card-border pb-4">
        {[
          { label: periodLabel, value: series.withinPeriod },
          { label: "Outside this period", value: series.outsidePeriod },
          { label: "No recorded date", value: series.undated },
        ].map(({ label, value }) => (
          <div key={label}>
            <dt className="text-sm text-foreground/75">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
      {series.withinPeriod ? (
        <div
          className="mt-4 h-64 2xl:h-72"
          role="img"
          aria-label={`Latest practice dates for ${activity?.activity ?? "all activities"}, ${periodLabel.toLowerCase()}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series.days} margin={{ top: 5, right: 8, left: -12 }} accessibilityLayer>
              <CartesianGrid stroke="var(--card-border)" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={formatDate}
                minTickGap={28}
                tick={{ fill: "var(--foreground)", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis allowDecimals={false} tick={{ fill: "var(--foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(label) => formatDate(String(label))}
                cursor={{ fill: "var(--card-border)", opacity: 0.4 }}
              />
              <Bar dataKey="count" name="Activity entries" fill="#3b82f6" radius={[3, 3, 0, 0]} maxBarSize={32} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-foreground/75">No latest practice dates in this period.</p>
      )}
    </section>
  );
}

export default function JapaneseStatisticsPage() {
  const [period, setPeriod] = useState<StatisticsPeriod>("month");
  const [storedData, setData] = useState<Record<StatisticsPeriod, JapaneseStatisticsView> | null>(null);
  const [activityFilter, setActivityFilter] = useState("all");
  const data = storedData?.[period] ?? null;
  const formatDate = period === "year" ? monthLabel : shortDate;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/japanese-practice/statistics?period=both", {
          cache: "no-store",
          signal,
        });
        if (!response.ok) throw new Error("Unable to load Japanese statistics. Please try again.");
        setData(await response.json());
      } catch (error) {
        if (signal?.aborted) return;
        setError(error instanceof Error ? error.message : "Unable to load Japanese statistics.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <div className="p-2 md:p-6 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Japanese Statistics</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex rounded-lg border border-card-border p-1"
            role="group"
            aria-label="Statistics period"
          >
            {(["month", "year"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
                className={`rounded-md px-4 py-2 font-medium cursor-pointer transition-colors ${period === option ? "bg-blue-600 text-white" : "hover:bg-accent/10"}`}
              >
                {option === "month" ? "Month" : "Year"}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="border border-card-border rounded-lg px-4 py-2 hover:bg-accent/10 disabled:opacity-50 cursor-pointer"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </header>
      {error && (
        <div role="alert" className="card text-red-500">
          {error}
        </div>
      )}
      {loading && !data && (
        <div className="card animate-pulse text-gray-500">Loading your practice statistics…</div>
      )}
      {data && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
            {[
              {
                label: "Vocabulary practiced",
                value: data.summary.practiced.toLocaleString(),
                color: "text-blue-500",
              },
              {
                label: "Kanji words practiced",
                value: data.summary.kanji.toLocaleString(),
                color: "text-violet-500",
              },
              {
                label: "Words added",
                value: data.summary.added.toLocaleString(),
                color: "text-emerald-500",
              },
              {
                label: "Current list average",
                value: `${data.summary.average.toFixed(2)}%`,
                color: "text-amber-500",
              },
            ].map((item) => (
              <div key={item.label} className="card">
                <p className="text-sm text-gray-500">{item.label}</p>
                <p className={`text-3xl font-bold mt-3 ${item.color}`}>{item.value}</p>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <PeriodBars
              period={period}
              title="Vocabulary practice"
              practiceKind="vocab"
              data={data.days.map((day) => ({ date: day.date, ...day.vocab }))}
            />
            <PeriodBars
              period={period}
              title="Kanji writing practice"
              practiceKind="kanji"
              data={data.days.map((day) => ({ date: day.date, ...day.kanji }))}
            />
            <PeriodBars
              period={period}
              title="Words added"
              data={data.days.map((day) => ({ date: day.date, ...day.added }))}
            />
            <section className="card min-w-0">
              <h2 className="text-lg font-semibold mb-6">Vocabulary average over time</h2>
              <div
                className="h-72 2xl:h-80"
                role="img"
                aria-label={
                  period === "year"
                    ? "Vocabulary average at the end of each month; current month uses latest available value"
                    : "Vocabulary list average percentage over the last 30 days"
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={data.days}
                    margin={{ top: 5, right: 15, left: -10, bottom: 0 }}
                    accessibilityLayer
                  >
                    <CartesianGrid stroke="var(--card-border)" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatDate}
                      minTickGap={28}
                      tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      unit="%"
                      tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(label) => formatDate(String(label))}
                      formatter={(value: number) => [`${value.toFixed(2)}%`, "List average"]}
                    />
                    <Line
                      type="stepAfter"
                      dataKey="average"
                      name="List average"
                      stroke="#3b82f6"
                      strokeWidth={3}
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
            <LastPracticedChart
              period={period}
              data={data.lastPracticed}
              activityFilter={activityFilter}
              onActivityChange={setActivityFilter}
            />
            <section className="card xl:col-span-2 min-w-0">
              <h2 className="text-lg font-semibold">Current vocabulary average by activity</h2>
              <div className="mt-5 space-y-4">
                {data.lastPracticed.activities.map(({ id, activity, total, average }, index) => (
                  <div key={id}>
                    <div className="mb-1 flex justify-between gap-3 text-sm">
                      <span>{activity} · {total.toLocaleString()} items</span>
                      <strong className="tabular-nums">{average === null ? "—" : average.toFixed(2) + "%"}</strong>
                    </div>
                    <div className="h-3 overflow-hidden rounded-full bg-foreground/10">
                      <div className="h-full rounded-full" style={{
                        width: `${average ?? 0}%`, background: categoryColors[index % categoryColors.length],
                      }} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <section className="card xl:col-span-2 min-w-0">
              <h2 className="text-lg font-semibold mb-6">Vocabulary by category</h2>
              {data.categories.length ? (
                <div className="grid md:grid-cols-2 gap-6 items-center">
                  <div
                    className="h-80"
                    role="img"
                    aria-label="Proportion of vocabulary in each category"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={data.categories}
                          dataKey="count"
                          nameKey="name"
                          innerRadius="55%"
                          outerRadius="80%"
                          paddingAngle={3}
                          stroke="var(--card-bg)"
                        >
                          {data.categories.map((category, index) => (
                            <Cell
                              key={category.name}
                              fill={categoryColors[index % categoryColors.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            ...tooltipStyle,
                            background: "#1e293b",
                            color: "#ffffff",
                          }}
                          itemStyle={{ color: "#ffffff" }}
                          labelStyle={{ color: "#ffffff" }}
                          formatter={(value: number) => [
                            `${value} words (${((value / data.summary.vocabularyCount) * 100).toFixed(1)}%)`,
                            "Vocabulary",
                          ]}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="space-y-3">
                    {data.categories.map((category, index) => (
                      <li
                        key={category.name}
                        className="flex items-center gap-3 border-b border-card-border pb-3"
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ background: categoryColors[index % categoryColors.length] }}
                        />
                        <span className="flex-1">{category.name}</span>
                        <span className="font-semibold">{category.count}</span>
                        <span className="text-sm text-gray-500 w-16 text-right">
                          {((category.count / data.summary.vocabularyCount) * 100).toFixed(1)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-gray-500 py-12 text-center">
                  Add vocabulary to see your category breakdown.
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
