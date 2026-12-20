import type { Prisma } from "@/generated/prisma";
import { AccessError } from "@/lib/accounts/policy";
import { shiftDateKey, torontoDateKey, torontoMidnight } from "@/lib/japanese/dates";
import { vocabularyReadings } from "@/lib/japanese/readings";
import { buildJapaneseStatistics, statisticsStartDate } from "@/lib/japanese/statistics";
import { readStatisticsVocabulary, vocabularyProgress } from "@/lib/japanese/vocabulary-progress";
import {
  choice, choiceField, contains, dateField, dateRange, idField, integer, moduleFields, moduleTool,
  pageField, pagination, paging, term, textField, type ModuleDB, type ModuleResult,
} from "./module-query";

export const japaneseVocabularyTool = moduleTool(
  "find_japanese_vocabulary",
  "Look up saved Japanese vocabulary by exact ID or spelling/reading (kanji, hiragana or katakana), or search saved English meaning. Filter by category, activity, starred, or the dashboard’s weakest applicable form status. Null sort uses newest. Set unused fields to null.",
  {
    id: idField, japanese: textField, meaning: textField, categoryId: idField, activityId: idField,
    starred: { type: ["boolean", "null"] }, reviewStatus: choiceField("WEAK", "GOOD", "PERFECT"), page: pageField,
  },
);

export const japaneseStatsTool = moduleTool(
  "read_japanese_practice",
  "Exact practice attempts, grade counts, recorded duration, unique saved word IDs where available, or dashboard learning progress. Choose practice with inclusive dates (default last 30 days), or progress with month (30 days) or year (12 calendar months). No due-date or correctness inference. Set unused fields to null.",
  { view: choiceField("practice", "progress"), from: dateField, to: dateField, period: choiceField("month", "year") },
);

export const japaneseLabelsTool = moduleTool(
  "find_japanese_labels",
  "List Japanese vocabulary categories or supported practice activities with their IDs. Choose kind and optional name filter.",
  { kind: choiceField("categories", "activities"), query: textField, page: pageField },
);

function kanaForms(value: string) {
  return [...new Set([
    value,
    value.replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60)),
    value.replace(/[ぁ-ゖ]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0x60)),
  ])];
}

export async function readJapaneseWords(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(japaneseVocabularyTool, input);
  const id = integer(f.id, "vocabulary ID");
  const categoryId = integer(f.categoryId, "category ID");
  const activityId = integer(f.activityId, "activity ID");
  const japanese = term(f.japanese, "Japanese spelling or reading")?.normalize("NFC");
  const meaning = term(f.meaning, "saved meaning");
  const status = choice(f.reviewStatus, "review status", ["WEAK", "GOOD", "PERFECT"]);
  const { page, skip, take } = paging(f.page);
  if (f.starred != null && typeof f.starred !== "boolean") throw new AccessError("Choose true or false for starred.", 400);
  if (id && (japanese || meaning || categoryId || activityId || f.starred != null || status || page !== 1))
    throw new AccessError("Use the vocabulary ID alone for an exact record.", 400);
  if (categoryId && !await db.category.findFirst({ where: { id: categoryId, userId }, select: { id: true } }))
    throw new AccessError("Vocabulary category not found.", 404);
  if (activityId && !await db.activity.findUnique({ where: { id: activityId }, select: { id: true } }))
    throw new AccessError("Practice activity not found.", 404);
  const exact = japanese ? kanaForms(japanese) : null;
  const where: Prisma.VocabularyWhereInput = {
    id, userId, categoryId, starred: f.starred as boolean | undefined ?? undefined,
    ...(exact ? { OR: [{ japanese: { in: exact } }, { hiragana: { in: exact } }, { readings: { hasSome: exact } },
      { verbForms: { some: { userId, OR: [{ form: { in: exact } }, { reading: { in: exact } }] } } }] } : {}),
    ...(meaning ? { english: contains(meaning) } : {}),
    ...(activityId ? { activityVocab: { some: { activityId, userId } } } : {}),
  };
  const select = {
    id: true, english: true, japanese: true, hiragana: true, readings: true,
    category: { select: { id: true, name: true } }, addedDate: true, starred: true, lastPracticed: true,
    verbForms: { where: { userId }, take: 12, orderBy: { id: "asc" as const }, select: { form: true, reading: true, formType: { select: { name: true } } } },
    activityVocab: { where: { userId }, take: 12, orderBy: { activityId: "asc" as const },
      select: { activityId: true, status: true, lastPracticed: true } },
  } as const;
  const orderBy = [{ addedDate: "desc" as const }, { id: "desc" as const }];
  const matched = new Map<number, string>();
  let filter = where;
  if (status) {
    const [all, activities] = await Promise.all([readStatisticsVocabulary(db, userId), db.activity.findMany({ select: { id: true } })]);
    const progress = vocabularyProgress(all, activities.map(({ id }) => id));
    all.forEach((word, index) => {
      if (progress[index].worstStatus === status) matched.set(word.id, status);
    });
    filter = { ...where, id: { in: [...matched.keys()] } };
  }
  const [rows, total] = await Promise.all([
    db.vocabulary.findMany({ where: filter, orderBy, select, skip, take }), db.vocabulary.count({ where: filter }),
  ]);
  return {
    sources: [{ href: "/japanese/vocabulary", title: "Japanese vocabulary" }, ...rows.map((row) => ({
      href: `/japanese/vocabulary/${row.id}`, title: (row.japanese || row.hiragana).slice(0, 120),
      ...(id ? { target: String(id) } : {}),
    }))],
    data: {
      ...pagination(page, total),
      filters: { id: id ?? null, japanese: japanese ?? null, meaning: meaning ?? null, categoryId: categoryId ?? null, activityId: activityId ?? null, reviewStatus: status ?? null },
      records: rows.map((row) => ({
        id: row.id, japanese: row.japanese?.slice(0, 120) ?? null, savedMeaning: row.english.slice(0, 180),
        readings: vocabularyReadings(row).slice(0, 10).map((reading) => reading.slice(0, 120)),
        category: row.category, added: torontoDateKey(row.addedDate), starred: row.starred,
        lastPracticed: row.lastPracticed?.toISOString() ?? null, reviewStatus: matched.get(row.id) ?? null,
        forms: row.verbForms.map(({ form, reading, formType }) => ({ form: form.slice(0, 100), reading: reading?.slice(0, 100) ?? null, type: formType.name })),
        activities: row.activityVocab.map(({ lastPracticed, ...link }) => ({ ...link, lastPracticed: lastPracticed?.toISOString() ?? null })),
      })),
    },
  };
}

export async function readJapanesePractice(db: ModuleDB, userId: number, input: unknown, now: Date): Promise<ModuleResult> {
  const f = moduleFields(japaneseStatsTool, input);
  const view = choice(f.view, "Japanese statistics view", ["practice", "progress"]) ?? "practice";
  const period = choice(f.period, "statistics period", ["month", "year"]) ?? "month";
  if ((f.from != null || f.to != null) && (view === "progress" || f.period != null))
    throw new AccessError("Choose custom practice dates or a dashboard period.", 400);
  const today = torontoDateKey(now);
  const range = f.from != null || f.to != null ? dateRange(f.from, f.to) : { from: statisticsStartDate(now, period), to: today };
  const gte = torontoMidnight(range.from);
  const lt = torontoMidnight(shiftDateKey(range.to, 1));
  const where = { userId, date: { gte, lt } };
  const sources = [{ href: "/japanese/statistics", title: `Japanese statistics · ${range.from} to ${range.to}` }];
  if (view === "progress") {
    const [practices, vocabulary, activities, snapshots] = await Promise.all([
      db.practice.findMany({ where, select: { date: true, activityId: true, wordCount: true, perfectCount: true, goodCount: true, weakCount: true } }),
      readStatisticsVocabulary(db, userId),
      db.activity.findMany({ select: { id: true, activity: true } }),
      db.japaneseProgressSnapshot.findMany({ where: { userId, day: { lte: today } }, select: { day: true, average: true } }),
    ]);
    const progress = vocabularyProgress(vocabulary, activities.map(({ id }) => id));
    const stats = buildJapaneseStatistics(now, practices, vocabulary, progress, snapshots, period);
    const review = { WEAK: 0, GOOD: 0, PERFECT: 0 };
    for (const { worstStatus } of progress) {
      if (worstStatus === "WEAK" || worstStatus === "GOOD" || worstStatus === "PERFECT") review[worstStatus]++;
    }
    const byActivity = activities.map(({ id, activity }) => ({ id, activity, attempts: 0, sessions: 0 }));
    const activityCounts = new Map(byActivity.map((row) => [row.id, row]));
    for (const practice of practices) {
      const row = activityCounts.get(practice.activityId);
      if (row) {
        row.attempts += practice.wordCount;
        row.sessions++;
      }
    }
    return {
      sources, facts: `${range.from} to ${range.to}: ${stats.summary.practiced} vocabulary attempts and ${stats.summary.kanji} kanji attempts. Current vocabulary: ${stats.summary.vocabularyCount}; ${review.WEAK} have a weakest applicable status of WEAK.`,
      data: { view, range, period, summary: { ...stats.summary, average: progress.length ? stats.summary.average : null },
        review, activity: byActivity, categories: stats.categories.slice(0, 12), historyStarted: stats.historyStarted,
        observations: stats.days.filter(({ average }) => average !== null).map(({ date, average }) => ({ date, average })),
        reviewMeaning: "WEAK is a saved or default grade for applicable activities, not a scheduled due date." },
    };
  }
  const [totals, activities, covered, unique] = await Promise.all([
    db.practice.aggregate({ where, _count: { _all: true, durationSeconds: true },
      _sum: { wordCount: true, perfectCount: true, goodCount: true, weakCount: true, durationSeconds: true } }),
    db.practice.groupBy({ where, by: ["activityId"], _sum: { wordCount: true }, _count: { _all: true } }),
    db.activity.findMany({ select: { id: true, activity: true } }),
    db.$queryRaw<{ unique: number; sessions: number }[]>`
      WITH sessions AS (
        SELECT id, words, "wordCount" FROM "Practice" WHERE "userId" = ${userId} AND date >= ${gte.toISOString()}::timestamp AND date < ${lt.toISOString()}::timestamp
      ), reviewed AS (
        SELECT s.id, w->>'vocabId' AS vocab_id FROM sessions s
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.words) = 'array' THEN s.words ELSE '[]'::jsonb END) w
        WHERE jsonb_typeof(w->'vocabId') = 'number' AND w->>'vocabId' ~ '^[1-9][0-9]{0,9}$'
      )
      SELECT (SELECT count(DISTINCT vocab_id)::int FROM reviewed) AS "unique",
        (SELECT count(*)::int FROM sessions s WHERE jsonb_typeof(s.words) = 'array'
          AND s."wordCount" = (SELECT count(*) FROM reviewed r WHERE r.id = s.id)) AS sessions`,
  ]);
  const sessions = totals._count._all;
  const attempts = totals._sum.wordCount ?? 0;
  const counted = unique[0];
  return {
    sources, facts: `${range.from} to ${range.to}: ${sessions} practice sessions and ${attempts} recorded attempts.`,
    data: { view, range, sessions, attempts, grades: { perfect: totals._sum.perfectCount ?? 0, good: totals._sum.goodCount ?? 0, weak: totals._sum.weakCount ?? 0 },
      durationSeconds: totals._sum.durationSeconds, sessionsWithDuration: totals._count.durationSeconds,
      uniqueVocabularyReviewed: counted.sessions === sessions ? counted.unique : null,
      uniqueVocabularyInRecordedResults: counted.unique, sessionsWithWordResults: counted.sessions,
      activities: covered.map(({ id, activity }) => {
        const row = activities.find(({ activityId }) => activityId === id);
        return { id, activity, attempts: row?._sum.wordCount ?? 0, sessions: row?._count._all ?? 0 };
      }),
    },
  };
}

export async function readJapaneseLabels(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(japaneseLabelsTool, input);
  const kind = choice(f.kind, "label kind", ["categories", "activities"]) ?? "categories";
  const query = term(f.query, "name");
  const { page, skip, take } = paging(f.page);
  const categories = { userId, name: query ? contains(query) : undefined };
  const activities = { activity: query ? contains(query) : undefined };
  const [records, total] = kind === "categories" ? await Promise.all([
    db.category.findMany({ where: categories, select: { id: true, name: true, kind: true }, orderBy: { id: "asc" }, skip, take }),
    db.category.count({ where: categories }),
  ]) : await Promise.all([
    db.activity.findMany({ where: activities, select: { id: true, activity: true }, orderBy: { id: "asc" }, skip, take }),
    db.activity.count({ where: activities }),
  ]);
  const href = kind === "categories" ? "/japanese/categories" : "/japanese/practice";
  return { sources: [{ href, title: `Japanese ${kind}` }], data: { kind, records, ...pagination(page, total) } };
}
