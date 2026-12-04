import "server-only";
import type { Prisma } from "@/generated/prisma";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import {
  parseProjectFields,
  validateProjectFields,
} from "@/lib/work-management/project-server";
import { workText } from "@/lib/work-management/validation";
import type { AssistantProposalValues } from "./contracts";

export async function inspectProjectDraft(
  db: Prisma.TransactionClient,
  userId: number,
  kind: "project-create" | "project-update",
  targetId: number | null,
  draft: AssistantProposalValues,
) {
  const input = allowedFields(draft, [
    "name", "objective", "summary", "startDate", "targetDate", "activityType",
  ]);
  const project = targetId === null ? null : await db.workProject.findFirst({
    where: { id: targetId, userId, archivedAt: null },
    select: {
      id: true,
      name: true,
      objective: true,
      summary: true,
      startDate: true,
      targetDate: true,
      activityTypeId: true,
      activityType: { select: { name: true } },
      revision: true,
    },
  });
  if (kind === "project-update" && !project)
    throw new AccessError("Choose an available project.", 404);
  if (kind === "project-create" && targetId !== null)
    throw new AccessError("Choose project update to edit an existing project.", 400);

  const { activityType, ...metadata } = input;
  for (const field of ["objective", "summary", "startDate", "targetDate"])
    if (metadata[field] === "") metadata[field] = null;
  const projectFields = parseProjectFields(metadata);
  if (kind === "project-create" && !projectFields.name)
    throw new AccessError("Enter a project name.", 400);

  const values: AssistantProposalValues = { ...projectFields };
  const before: AssistantProposalValues = {};
  if (project) {
    for (const key of ["name", "objective", "summary", "startDate", "targetDate"] as const)
      if (Object.hasOwn(values, key)) before[key] = project[key];
  }
  if (activityType !== undefined) {
    const name = workText(activityType, "activity type", 100, true)?.trim();
    const matches = name ? await db.activityType.findMany({
      where: {
        userId,
        name: { equals: name, mode: "insensitive" },
        OR: [{ active: true }, { id: project?.activityTypeId ?? 0 }],
      },
      select: { id: true, name: true },
      take: 2,
    }) : [];
    if (name && matches.length !== 1)
      throw new AccessError(
        matches.length ? "Several activity types match. Choose a unique type." : "Choose an existing active activity type.",
        400,
      );
    const activity = matches[0];
    projectFields.activityTypeId = activity?.id ?? null;
    values.activityType = activity?.name ?? null;
    if (project) before.activityType = project.activityType?.name ?? null;
  }
  if (!Object.keys(values).length)
    throw new AccessError("Choose at least one project field to change.", 400);
  await validateProjectFields(db, projectFields, project ?? undefined);

  return {
    args: {
      targetId,
      values,
      projectFields,
      revisions: {
        task: null,
        project: project?.revision ?? null,
        activityType: typeof projectFields.activityTypeId === "number"
          ? projectFields.activityTypeId
          : undefined,
      },
    },
    preview: {
      target: project ? { title: project.name, href: `/projects/${project.id}` } : null,
      before,
      after: values,
    },
  };
}
