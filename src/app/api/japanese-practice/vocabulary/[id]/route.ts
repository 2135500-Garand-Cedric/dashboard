import { updateVocabularyInDb } from "@/lib/japanese/vocabulary-write";
import { assertWriteAccess, AccessError } from "@/lib/accounts/policy";
import { categoryKind } from "@/lib/japanese/category-kind";
import { auditedCommand } from "@/lib/audit/command";
import { withUserTimeZone } from "@/lib/user-settings";
import {
  VocabularyReadingError,
} from "@/lib/japanese/readings";
import { requirePermission } from "@/lib/accounts/access";
import { currentUserId } from "@/lib/accounts/context.mjs";
// GET /api/japanese-practice/vocabulary/[id]
// Fetches a specific vocabulary entry with verb forms and activity status
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordJapaneseProgress } from "@/lib/japanese/progress-history";
import {
  VerbConjugationError,
} from "@/lib/japanese/conjugation";
import { calculateActivityStats } from "@/lib/japanese/utils"; // import the util
import {
  getKnownKanji,
  isKanjiWritingEligible,
  getApplicableActivityIds,
} from "@/lib/japanese/kanji-writing";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const accessError = await requirePermission("japanese.vocabulary.read", req);
  if (accessError) return accessError;
  return withUserTimeZone(async () => {
    try {
      const { id } = await context.params;
      const vocabId = Number(id);
      if (isNaN(vocabId)) {
        return NextResponse.json(
          { success: false, error: "Invalid vocabulary ID" },
          { status: 400 },
        );
      }

      const userId = currentUserId();

      // fetch total activities once
      const activities = await prisma.activity.findMany({
        select: { id: true },
      });
      const activityIds = activities.map((activity) => activity.id);

      const vocab = await prisma.vocabulary.findUnique({
        where: { id: vocabId, userId: currentUserId() },
        include: {
          category: true,
          activityVocab: true,
          verbForms: {
            include: {
              formType: true,
              activityVocab: true, // make sure VerbForm has relation to ActivityVocab
            },
          },
        },
      });

      if (!vocab) {
        return NextResponse.json(
          { success: false, error: "Vocabulary not found" },
          { status: 404 },
        );
      }

      const kanjiVocabulary = await prisma.vocabulary.findMany({
        where: { userId, category: { kind: "KANJI" } },
        include: { category: true },
      });
      const knownKanji = getKnownKanji(kanjiVocabulary);
      const { worstStatus, percentage } = calculateActivityStats(
        vocab.activityVocab,
        getApplicableActivityIds(
          activityIds,
          isKanjiWritingEligible(vocab.japanese, knownKanji),
        ),
      );

      // Calculate stats for verb forms if category is Verb
      let verbFormsResult: {
        id: number;
        formType: string;
        form: string;
        reading: string;
        worst_status: string;
        percentage: string;
      }[] = [];
      if (categoryKind(vocab.category) === "VERB") {
        verbFormsResult = vocab.verbForms.map((vf) => {
          const { worstStatus: worst_status, percentage: percentage } =
            calculateActivityStats(
              vf.activityVocab,
              getApplicableActivityIds(activityIds, false, true),
            );

          return {
            id: vf.id,
            formType: vf.formType.name,
            form: vf.form,
            reading: vf.reading,
            worst_status,
            percentage,
          };
        });
      }

      const result = {
        id: vocab.id,
        english: vocab.english,
        japanese: vocab.japanese,
        hiragana: vocab.hiragana,
        readings: vocab.readings,
        categoryId: vocab.category?.id,
        worst_status: worstStatus,
        percentage,
        starred: vocab.starred,
        verbType: vocab.verbType,
        verbForms: verbFormsResult,
      };

      return NextResponse.json({ success: true, vocabulary: result });
    } catch (error: unknown) {
      if (error instanceof AccessError)
        return NextResponse.json(
          { error: error.message },
          { status: error.status },
        );
      console.error("Japanese operation failed.");
      return NextResponse.json(
        {
          success: false,
          error:
            error instanceof Error && !("code" in error)
              ? error.message
              : "An unexpected error occurred",
        },
        { status: 500 },
      );
    }
  });
}

// PATCH /api/japanese-practice/vocabulary/[id]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const accessError = await requirePermission(
    "japanese.vocabulary.manage",
    req,
  );
  if (accessError) return accessError;
  return withUserTimeZone(async () => {
    try {
      const { id } = await context.params;
      const vocabId = Number(id);

      if (isNaN(vocabId)) {
        return NextResponse.json(
          { success: false, error: "Invalid vocabulary ID" },
          { status: 400 },
        );
      }

      const body = await req.json();

      const result = await prisma.$transaction(async (tx) => {
        await assertWriteAccess(tx, "japanese.vocabulary.manage");
        return updateVocabularyInDb(tx, vocabId, body);
      });

      return NextResponse.json({ success: true, vocabulary: result });
    } catch (error: unknown) {
      if (error instanceof AccessError)
        return NextResponse.json(
          { error: error.message },
          { status: error.status },
        );
      if (
        error instanceof VerbConjugationError ||
        error instanceof VocabularyReadingError
      ) {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 400 },
        );
      }
      console.error("Japanese operation failed.");
      return NextResponse.json(
        {
          success: false,
          error:
            error instanceof Error && !("code" in error)
              ? error.message
              : "An unexpected error occurred",
        },
        { status: 500 },
      );
    }
  });
}

// DELETE /api/japanese-practice/vocabulary/[id]
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const accessError = await requirePermission(
    "japanese.vocabulary.manage",
    req,
  );
  if (accessError) return accessError;
  return withUserTimeZone(async () => {
    try {
      const { id } = await context.params;
      const vocabId = Number(id);
      if (isNaN(vocabId)) {
        return NextResponse.json(
          { success: false, error: "Invalid vocabulary ID" },
          { status: 400 },
        );
      }

      await prisma.$transaction(async (tx) => {
        await assertWriteAccess(tx, "japanese.vocabulary.manage");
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
            await tx.vocabulary.delete({
              where: { id: vocabId, userId: currentUserId() },
            });
            await recordJapaneseProgress(tx, currentUserId());
          },
        );
      });
      return NextResponse.json({ success: true });
    } catch (error: unknown) {
      if (error instanceof AccessError)
        return NextResponse.json(
          { error: error.message },
          { status: error.status },
        );
      console.error("Japanese operation failed.");
      return NextResponse.json(
        {
          success: false,
          error:
            error instanceof Error && !("code" in error)
              ? error.message
              : "An unexpected error occurred",
        },
        { status: 500 },
      );
    }
  });
}
