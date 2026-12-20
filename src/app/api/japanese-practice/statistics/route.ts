import { withUserTimeZone } from "@/lib/user-settings";
import { requirePermission } from "@/lib/accounts/access";
import { currentUserId } from "@/lib/accounts/context.mjs";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  torontoDateKey,
  shiftDateKey,
  torontoMidnight,
} from "@/lib/japanese/dates";
import { japaneseRequestError } from "@/lib/japanese/request-error";
import {
  vocabularyProgress,
  readStatisticsVocabulary,
} from "@/lib/japanese/vocabulary-progress";
import { recordJapaneseProgress } from "@/lib/japanese/progress-history";
import {
  buildJapaneseStatistics,
  buildLastPracticedStatistics,
  statisticsStartDate,
} from "@/lib/japanese/statistics";

export async function GET(request: Request) {
  const accessError = await requirePermission(
    "japanese.statistics.read",
    request,
  );
  if (accessError) return accessError;
  return withUserTimeZone(async () => {
    const period = new URL(request.url).searchParams.get("period") || "month";
    if (period !== "month" && period !== "year" && period !== "both") {
      return NextResponse.json(
        { error: "Choose month, year or both." },
        { status: 400 },
      );
    }
    const startedAt = Date.now();
    const initialRss = process.memoryUsage.rss();
    try {
      const userId = currentUserId();
      const now = new Date();
      const today = torontoDateKey(now);
      const data = await prisma.$transaction(
        async (tx) => {
          const [practices, vocabulary, activities, snapshots] =
            await Promise.all([
              tx.practice.findMany({
                select: {
                  date: true,
                  activityId: true,
                  perfectCount: true,
                  goodCount: true,
                  weakCount: true,
                  wordCount: true,
                },
                where: {
                  userId,
                  date: {
                    gte: torontoMidnight(statisticsStartDate(now, period === "both" ? "year" : period)),
                    lt: torontoMidnight(shiftDateKey(today, 1)),
                  },
                },
              }),
              readStatisticsVocabulary(tx, userId),
              tx.activity.findMany({ select: { id: true, activity: true }, orderBy: { id: "asc" } }),
              tx.japaneseProgressSnapshot.findMany({
                where: { userId, day: { lte: today } },
                select: { day: true, average: true, vocabularyCount: true },
                orderBy: { day: "asc" },
              }),
            ]);
          const progress = vocabularyProgress(
            vocabulary,
            activities.map((activity) => activity.id),
          );
          const totals = {
            average: progress.length
              ? progress.reduce((sum, word) => sum + word.percentage, 0) / progress.length
              : 0,
            vocabularyCount: vocabulary.length,
          };
          const latest = snapshots.at(-1);
          if (latest?.day !== today || latest.average !== totals.average ||
              latest.vocabularyCount !== totals.vocabularyCount) {
            const snapshot = await recordJapaneseProgress(tx, userId, now, totals);
            if (latest?.day === today) snapshots.pop();
            snapshots.push(snapshot);
          }

          function view(range: "month" | "year") {
            const stats = buildJapaneseStatistics(now, practices, vocabulary, progress, snapshots, range);
            return {
              ...stats,
              lastPracticed: buildLastPracticedStatistics(range, stats.days, activities, vocabulary),
            };
          }
          return period === "both" ? { month: view("month"), year: view("year") } : view(period);
        },
        { isolationLevel: "RepeatableRead", timeout: 20000, maxWait: 10000 },
      );
      const elapsedMs = Date.now() - startedAt;
      const rss = process.memoryUsage.rss();
      const mib = 1024 * 1024;
      if (elapsedMs >= 1000 || rss - initialRss >= 64 * mib) {
        console.warn("Japanese statistics resource usage", {
          period, elapsedMs,
          processRssBeforeMiB: Math.round(initialRss / mib),
          processRssAfterMiB: Math.round(rss / mib),
        });
      }
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      const failure = japaneseRequestError(error, "statistics", startedAt);
      return NextResponse.json(
        { error: failure.error, code: failure.code },
        { status: failure.status, headers: { "Cache-Control": "no-store" } },
      );
    }
  });
}
