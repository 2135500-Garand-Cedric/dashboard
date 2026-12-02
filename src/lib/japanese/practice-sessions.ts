import {
  practiceCategorySelection,
  VERB_DICTIONARY_CATEGORY,
} from "./practice-categories";
import { categoryKind } from "./category-kind";
import { currentUserId } from "@/lib/accounts/context.mjs";
import { assertWriteAccess, AccessError } from "@/lib/accounts/policy";
import { auditRecordChange } from "@/lib/audit/server";
import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import {
  vocabularyProgress,
  readJapaneseVocabulary,
} from "./vocabulary-progress";
import { recordJapaneseProgress } from "./progress-history";
import type {
  PracticeSessionInput,
  PracticeSessionReview,
  PracticeWordResult,
  PracticeStatus,
} from "./practice-session-types";

export class PracticeSessionError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export function parsePracticeSession(value: unknown): PracticeSessionInput {
  if (!value || typeof value !== "object")
    throw new PracticeSessionError("Invalid practice session.");
  const data = value as PracticeSessionInput;
  if (
    typeof data.sessionKey !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      data.sessionKey,
    )
  )
    throw new PracticeSessionError(
      "Invalid session identifier. Please start a new practice.",
    );
  if (!Number.isInteger(data.activity) || data.activity < 1)
    throw new PracticeSessionError("Choose a valid activity.");
  if (
    !Array.isArray(data.categories) ||
    data.categories.some(
      (id) =>
        !Number.isInteger(id) || (id < 1 && id !== VERB_DICTIONARY_CATEGORY),
    )
  )
    throw new PracticeSessionError("Invalid selected categories.");
  if (typeof data.starredOnly !== "boolean")
    throw new PracticeSessionError("Invalid starred-word filter.");
  if (
    typeof data.startedAt !== "string" ||
    typeof data.completedAt !== "string"
  )
    throw new PracticeSessionError(
      "Practice start and finish times are required.",
    );
  const start = Date.parse(data.startedAt),
    finish = Date.parse(data.completedAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(finish) ||
    finish < start ||
    (finish - start) / 1000 > 2147483647
  )
    throw new PracticeSessionError("Invalid practice start or finish time.");
  if (
    !Array.isArray(data.updates) ||
    !data.updates.length ||
    data.updates.length > 1000
  )
    throw new PracticeSessionError("The practice must include rated words.");
  const ids = new Set<number>();
  for (const item of data.updates) {
    if (
      !item ||
      !Number.isInteger(item.activityVocabId) ||
      item.activityVocabId < 1 ||
      !["WEAK", "GOOD", "PERFECT"].includes(item.status) ||
      ids.has(item.activityVocabId)
    )
      throw new PracticeSessionError(
        "Practice ratings must contain unique words and valid statuses.",
      );
    ids.add(item.activityVocabId);
  }
  return { ...data, categories: [...new Set(data.categories)] };
}

export function practiceRewards(
  wordCount: number,
  goodCount: number,
  perfectCount: number,
) {
  return {
    xpEarned: goodCount + 2 * perfectCount,
    goldEarned: Math.floor(wordCount / 5),
  };
}

export async function buildPracticeReview(
  db: Prisma.TransactionClient,
  input: PracticeSessionInput,
  userId = currentUserId(),
): Promise<PracticeSessionReview> {
  const [vocabulary, activities, categories] = await Promise.all([
    readJapaneseVocabulary(db, userId),
    db.activity.findMany({ select: { id: true, activity: true } }),
    db.category.findMany({
      where: { userId, id: { in: input.categories.filter((id) => id > 0) } },
      select: { id: true, name: true },
    }),
  ]);
  const activity = activities.find((item) => item.id === input.activity);
  if (!activity)
    throw new PracticeSessionError("This activity no longer exists.");
  if (categories.length !== input.categories.filter((id) => id > 0).length)
    throw new PracticeSessionError(
      "A selected category no longer exists. Please refresh the page.",
    );
  const dictSelected = input.categories.includes(VERB_DICTIONARY_CATEGORY);
  const verb = dictSelected
    ? await db.category.findFirst({
        where: { userId, isDefault: true, kind: "VERB" },
        select: { id: true },
      })
    : null;
  if (dictSelected && !verb)
    throw new PracticeSessionError("The default Verb category is unavailable.");
  const selection = practiceCategorySelection(
    input.categories,
    verb?.id ?? null,
  );
  if (dictSelected)
    categories.push({ id: VERB_DICTIONARY_CATEGORY, name: "Verb (dict only)" });
  const available = new Map<number, Omit<PracticeWordResult, "status">>();
  for (const word of vocabulary) {
    const categoryId = word.categoryId ?? word.category?.id ?? null;
    const allowedBase =
      !selection.filtered ||
      (categoryId != null && selection.baseIds.includes(categoryId));
    const allowedForms =
      !selection.filtered ||
      (categoryId != null && selection.formIds.includes(categoryId));
    if (!allowedBase) continue;
    const base = {
      vocabId: word.id,
      english: word.english,
      japanese: word.japanese || "",
      hiragana: word.hiragana,
      readings: word.readings?.length ? word.readings : [word.hiragana],
      categoryName: word.category?.name ?? null,
    };
    for (const link of word.activityVocab.filter(
      (link) => link.activityId === input.activity,
    )) {
      available.set(link.id, {
        ...base,
        english:
          categoryKind(word.category) === "VERB"
            ? `${word.english} (dictionary form)`
            : word.english,
        activityVocabId: link.id,
        previousStatus: link.status,
      });
    }
    if (input.activity !== 5 && allowedForms)
      for (const form of word.verbForms) {
        for (const link of form.activityVocab.filter(
          (link) => link.activityId === input.activity,
        )) {
          available.set(link.id, {
            ...base,
            english: `${word.english} (${form.formType.name})`,
            japanese: form.form,
            hiragana: form.reading,
            readings: [form.reading],
            activityVocabId: link.id,
            previousStatus: link.status,
          });
        }
      }
  }
  const words = input.updates.map((item) => {
    const word = available.get(item.activityVocabId);
    if (!word)
      throw new PracticeSessionError(
        "A practiced word no longer exists or does not belong to this activity. Your practice was not saved.",
      );
    return { ...word, status: item.status };
  });
  const updates = new Map(
    input.updates.map((item) => [item.activityVocabId, item.status]),
  );
  const updateLinks = <T extends { id: number; status: PracticeStatus }>(
    links: T[],
  ) =>
    links.map((link) => ({
      ...link,
      status: updates.get(link.id) ?? link.status,
    }));
  const projected = vocabulary.map((word) => ({
    ...word,
    activityVocab: updateLinks(word.activityVocab),
    verbForms: word.verbForms.map((form) => ({
      ...form,
      activityVocab: updateLinks(form.activityVocab),
    })),
  }));
  const ids = activities.map((item) => item.id);
  const average = (values: ReturnType<typeof vocabularyProgress>) =>
    values.length
      ? values.reduce((sum, word) => sum + word.percentage, 0) / values.length
      : 0;
  return {
    id: null,
    activityId: activity.id,
    activityName: activity.activity,
    date: new Date(input.completedAt).toISOString(),
    startedAt: new Date(input.startedAt).toISOString(),
    completedAt: new Date(input.completedAt).toISOString(),
    durationSeconds: Math.round(
      (Date.parse(input.completedAt) - Date.parse(input.startedAt)) / 1000,
    ),
    wordCount: words.length,
    weakCount: words.filter((word) => word.status === "WEAK").length,
    goodCount: words.filter((word) => word.status === "GOOD").length,
    perfectCount: words.filter((word) => word.status === "PERFECT").length,
    averageBefore: average(vocabularyProgress(vocabulary, ids)),
    averageAfter: average(vocabularyProgress(projected, ids)),
    ...practiceRewards(
      words.length,
      words.filter((word) => word.status === "GOOD").length,
      words.filter((word) => word.status === "PERFECT").length,
    ),
    hasDetails: true,
    selectedCategories: categories,
    starredOnly: input.starredOnly,
    words,
  };
}

type StoredPractice = Prisma.PracticeGetPayload<{
  include: { activity: true };
}>;
export function serializePractice(
  practice: StoredPractice,
): PracticeSessionReview {
  return {
    id: practice.id,
    activityId: practice.activityId,
    activityName: practice.activityName ?? practice.activity.activity,
    date: practice.date.toISOString(),
    startedAt: practice.startedAt?.toISOString() ?? null,
    completedAt: practice.completedAt?.toISOString() ?? null,
    durationSeconds: practice.durationSeconds,
    wordCount: practice.wordCount,
    weakCount: practice.weakCount,
    goodCount: practice.goodCount,
    perfectCount: practice.perfectCount,
    averageBefore: practice.averageBefore,
    averageAfter: practice.averageAfter,
    xpEarned: practice.xpEarned ?? null,
    goldEarned: practice.goldEarned ?? null,
    hasDetails: practice.words !== null,
    selectedCategories:
      practice.selectedCategories as PracticeSessionReview["selectedCategories"],
    starredOnly: practice.starredOnly,
    words: practice.words as unknown as PracticeWordResult[] | null,
  };
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error
    ? error.code
    : null;
}

export async function savePracticeSession(
  input: PracticeSessionInput,
  userId = currentUserId(),
) {
  if (userId !== currentUserId())
    throw new PracticeSessionError("Practice belongs to another account.", 403);
  // Serializable retries protect the before/after average from concurrent saves.
  // The session key makes a retry after a lost response safe as well.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          await assertWriteAccess(tx, "japanese.practice");
          const existing = await tx.practice.findUnique({
            where: {
              userId_sessionKey: { userId, sessionKey: input.sessionKey },
            },
            include: { activity: true },
          });
          if (existing) {
            if (
              existing.userId !== userId ||
              existing.activityId !== input.activity ||
              existing.startedAt?.getTime() !== Date.parse(input.startedAt) ||
              existing.completedAt?.getTime() !==
                Date.parse(input.completedAt) ||
              existing.starredOnly !== input.starredOnly ||
              JSON.stringify(
                ((existing.selectedCategories as { id: number }[] | null) ?? [])
                  .map((category) => category.id)
                  .sort((a, b) => a - b),
              ) !==
                JSON.stringify([...input.categories].sort((a, b) => a - b)) ||
              JSON.stringify(
                (
                  (existing.words as
                    | { activityVocabId: number; status: string }[]
                    | null) ?? []
                )
                  .map(({ activityVocabId, status }) => ({
                    activityVocabId,
                    status,
                  }))
                  .sort((a, b) => a.activityVocabId - b.activityVocabId),
              ) !==
                JSON.stringify(
                  [...input.updates].sort(
                    (a, b) => a.activityVocabId - b.activityVocabId,
                  ),
                )
            )
              throw new PracticeSessionError(
                "This session identifier has already been used. Please start a new practice.",
                409,
              );
            return serializePractice(existing);
          }
          const review = await buildPracticeReview(tx, input, userId);
          // At most three writes, even for a 1,000-word session. Every supplied
          // link was validated against this user's activity by the review above.
          for (const status of ["WEAK", "GOOD", "PERFECT"] as const) {
            const ids = input.updates
              .filter((item) => item.status === status)
              .map((item) => item.activityVocabId);
            if (ids.length)
              await tx.activityVocab.updateMany({
                where: { userId, activityId: input.activity, id: { in: ids } },
                data: { status },
              });
          }
          await tx.activityVocab.updateMany({
            where: {
              id: { in: input.updates.map((item) => item.activityVocabId) },
              activityId: input.activity,
              userId,
              OR: [
                { lastPracticed: null },
                { lastPracticed: { lt: new Date(input.completedAt) } },
              ],
            },
            data: { lastPracticed: new Date(input.completedAt) },
          });
          await tx.vocabulary.updateMany({
            where: {
              userId,
              id: { in: review.words!.map((word) => word.vocabId) },
            },
            data: { lastPracticed: new Date(input.completedAt) },
          });
          const saved = await tx.practice.create({
            data: {
              userId,
              sessionKey: input.sessionKey,
              activityId: input.activity,
              activityName: review.activityName,
              date: new Date(input.completedAt),
              startedAt: new Date(input.startedAt),
              completedAt: new Date(input.completedAt),
              durationSeconds: review.durationSeconds,
              wordCount: review.wordCount,
              weakCount: review.weakCount,
              goodCount: review.goodCount,
              perfectCount: review.perfectCount,
              xpEarned: review.xpEarned,
              goldEarned: review.goldEarned,
              averageBefore: review.averageBefore,
              averageAfter: review.averageAfter,
              selectedCategories: review.selectedCategories!.map(
                (category) => ({ ...category }),
              ),
              starredOnly: input.starredOnly,
              words: review.words!.map((word) => ({ ...word })),
            },
            include: { activity: true },
          });
          if (review.xpEarned || review.goldEarned)
            await tx.user.update({
              where: { id: userId },
              data: {
                totalXp: { increment: review.xpEarned ?? 0 },
                coins: { increment: review.goldEarned ?? 0 },
              },
              select: { id: true },
            });
          await recordJapaneseProgress(tx, userId, new Date(), {
            average: review.averageAfter!,
            vocabularyCount: await tx.vocabulary.count({ where: { userId } }),
          });
          await auditRecordChange(
            tx,
            {
              category: "JAPANESE",
              entityType: "practice",
              entityId: saved.id,
              entityReference: `Practice #${saved.id}`,
              action: "practice.saved",
              summary: "Japanese practice saved",
              eventKey: `practice:${input.sessionKey}`,
            },
            null,
            {
              activityName: review.activityName,
              wordCount: review.wordCount,
              weakCount: review.weakCount,
              goodCount: review.goodCount,
              perfectCount: review.perfectCount,
              xpEarned: review.xpEarned,
              goldEarned: review.goldEarned,
            },
          );
          return serializePractice(saved);
        },
        { isolationLevel: "Serializable", timeout: 20000 },
      );
    } catch (error) {
      if (
        attempt < 2 &&
        (["P2034", "P2002"].includes(String(errorCode(error))) ||
          (error instanceof AccessError && error.status === 409))
      )
        continue;
      throw error;
    }
  }
  throw new PracticeSessionError(
    "Unable to save practice. Please try again.",
    503,
  );
}
