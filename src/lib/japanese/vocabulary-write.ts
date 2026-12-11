import { ActivityVocabStatus, type Prisma } from "@/generated/prisma";
import { currentUserId } from "@/lib/accounts/context.mjs";
import { auditedCommand } from "@/lib/audit/command";
import { categoryKind } from "./category-kind";
import { conjugateVerb } from "./conjugation";
import { recordJapaneseProgress } from "./progress-history";
import { validateReadings } from "./readings";

type DB = Prisma.TransactionClient;
type VocabularyFields = {
  english?: string;
  japanese?: string | null;
  hiragana?: string;
  readings?: unknown;
  categoryId?: number;
  starred?: boolean;
  verbType?: string | null;
};

export async function lockVocabularyChanges(db: DB, userId: number) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(94743, ${userId}::integer)`;
}

export async function createVocabularyInDb(
  tx: DB,
  body: VocabularyFields & { english: string; japanese: string; categoryId: number },
) {
  const userId = currentUserId();
  const { english, japanese, categoryId, starred, verbType } = body;
  let { hiragana } = body;
  await lockVocabularyChanges(tx, userId);
  return auditedCommand(
    tx,
    {
      model: "vocabulary",
      category: "JAPANESE",
      entityType: "vocabulary",
      label: "Vocabulary",
      resultId: (r) => r.id,
    },
    async () => {
      const category = await tx.category.findUnique({
        where: { id: categoryId, userId: currentUserId() },
      });
      if (!category) throw new Error("Choose one of your categories.");
      const readings = validateReadings(
        body.readings,
        hiragana,
        categoryKind(category) === "KANJI",
      );
      hiragana = readings[0];

      const vocab = await tx.vocabulary.create({
        data: {
          english,
          japanese,
          hiragana,
          readings,
          categoryId,
          userId,
          starred,
          verbType,
        },
      });

      const activities = await tx.activity.findMany({
        select: { id: true },
      });
      await tx.activityVocab.createMany({
        data: activities.map((a) => ({
          userId: currentUserId(),
          activityId: a.id,
          vocabId: vocab.id,
          status: ActivityVocabStatus.WEAK,
        })),
      });

      if (categoryKind(category) === "VERB" && verbType) {
        const forms = conjugateVerb(japanese, hiragana, verbType as Parameters<typeof conjugateVerb>[2]);

        // get form types from DB
        const formTypes = await tx.verbFormType.findMany();

        const formTypeMap: Record<string, number> = {};
        formTypes.forEach((ft) => {
          formTypeMap[ft.name] = ft.id;
        });

        // Create the verb forms
        await tx.verbForm.createMany({
          data: Object.entries(forms).map(([name, value]) => ({
            userId: currentUserId(),
            baseVocabId: vocab.id,
            formTypeId: formTypeMap[name],
            form: value.form,
            reading: value.reading,
          })),
        });

        // Fetch the created verb forms to get their IDs
        const verbForms = await tx.verbForm.findMany({
          where: { baseVocabId: vocab.id },
          select: { id: true },
        });

        // Link each verb form to all activities in activityVocab
        const activities = await tx.activity.findMany({
          select: { id: true },
        });

        await tx.activityVocab.createMany({
          data: activities.flatMap((a) =>
            verbForms.map((vf) => ({
              userId: currentUserId(),
              activityId: a.id,
              verbFormId: vf.id,
              status: ActivityVocabStatus.WEAK,
            })),
          ),
        });
      }

      await recordJapaneseProgress(tx, userId);
      return vocab;
    },
  );
}

export async function updateVocabularyInDb(
  tx: DB,
  vocabId: number,
  body: VocabularyFields,
  options?: { meaningOnly: true },
) {
  const { english, japanese, categoryId, starred, verbType } = body;
  let { hiragana } = body;
  await lockVocabularyChanges(tx, currentUserId());
  return auditedCommand(
    tx,
    {
      model: "vocabulary",
      category: "JAPANESE",
      entityType: "vocabulary",
      label: "Vocabulary",
      id: vocabId,
    },
    async () => {

      const existing = await tx.vocabulary.findUnique({
        where: { id: vocabId, userId: currentUserId() },
      });

      if (!existing) {
        throw new Error("Vocabulary not found");
      }

      if (options?.meaningOnly) {
        return tx.vocabulary.update({
          where: { id: existing.id, userId: existing.userId }, data: { english },
        });
      }
      const category = await tx.category.findUnique({
        where: {
          id: categoryId ?? existing.categoryId ?? 0,
          userId: currentUserId(),
        },
      });
      const isKanji = categoryKind(category) === "KANJI";
      const readingInput =
        body.readings !== undefined
          ? body.readings
          : hiragana !== undefined
            ? [hiragana]
            : isKanji
              ? existing.readings.length
                ? existing.readings
                : [existing.hiragana]
              : [existing.hiragana];
      if (
        !category &&
        (categoryId !== undefined || existing.categoryId !== null)
      )
        throw new Error("Choose one of your categories.");
      const readings = validateReadings(
        readingInput,
        hiragana ?? existing.hiragana,
        isKanji,
      );
      hiragana = readings[0];

      const changes = {
        readings:
          JSON.stringify(readings) !== JSON.stringify(existing.readings),
        english: english !== undefined && english !== existing.english,
        japanese:
          japanese !== undefined && japanese !== existing.japanese,
        hiragana:
          hiragana !== undefined && hiragana !== existing.hiragana,
        categoryId:
          categoryId !== undefined && categoryId !== existing.categoryId,
        starred: starred !== undefined && starred !== existing.starred,
        verbType:
          verbType !== undefined && verbType !== existing.verbType,
      };

      const hasChanges = Object.values(changes).some(Boolean);

      if (!hasChanges) {
        return existing;
      }

      const data: Prisma.VocabularyUpdateInput = {};
      if (changes.readings) data.readings = readings;
      if (changes.english) data.english = english;
      if (changes.japanese) data.japanese = japanese;
      if (changes.hiragana) data.hiragana = hiragana;
      if (changes.starred) data.starred = starred;
      if (changes.categoryId)
        data.category = { connect: { id: categoryId } };
      if (changes.verbType) data.verbType = verbType;

      const updatedVocab = await tx.vocabulary.update({
        where: { id: vocabId, userId: currentUserId() },
        data,
      });

      const isVerb =
        categoryKind(category) === "VERB" &&
        (verbType ?? existing.verbType);

      const baseChanged =
        changes.japanese || changes.hiragana || changes.verbType;

      if (isVerb && baseChanged) {
        const base = japanese ?? existing.japanese;
        const reading = hiragana ?? existing.hiragana;
        const type = verbType ?? existing.verbType;

        if (!base || !reading || !type) {
          await recordJapaneseProgress(tx, currentUserId());
          return updatedVocab;
        }

        const forms = conjugateVerb(base, reading, type as Parameters<typeof conjugateVerb>[2]);

        const formTypes = await tx.verbFormType.findMany();
        const formTypeMap: Record<string, number> = {};
        formTypes.forEach((ft) => {
          formTypeMap[ft.name] = ft.id;
        });

        await tx.verbForm.deleteMany({
          where: { baseVocabId: vocabId },
        });

        await tx.verbForm.createMany({
          data: Object.entries(forms).map(([name, value]) => ({
            userId: currentUserId(),
            baseVocabId: vocabId,
            formTypeId: formTypeMap[name],
            form: value.form,
            reading: value.reading,
          })),
        });

        const createdVerbForms = await tx.verbForm.findMany({
          where: { baseVocabId: vocabId },
          select: { id: true },
        });

        const activities = await tx.activity.findMany({
          select: { id: true },
        });

        await tx.activityVocab.createMany({
          data: activities.flatMap((a) =>
            createdVerbForms.map((vf) => ({
              userId: currentUserId(),
              activityId: a.id,
              verbFormId: vf.id,
              status: ActivityVocabStatus.WEAK,
            })),
          ),
        });
      }

      await recordJapaneseProgress(tx, currentUserId());
      return updatedVocab;
    },
  );
}
