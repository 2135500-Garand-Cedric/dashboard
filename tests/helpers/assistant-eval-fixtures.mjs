export const assistantEvalDataset = "assistant-approvals-en-fr-v3";

const readCases = [
  {
    prompt: "Find the task Invoice review and tell me its status.",
    source: "task",
    smoke: true,
  },
  {
    prompt: "Quel est l’objectif de date du projet Mercury launch?",
    source: "project",
    smoke: true,
  },
  {
    prompt: "What saved Calendar events are on November 1, 2026 in my account?",
    source: "event",
    match: /23[: h]30|11[:.]30\s*p\.?m\.?/i,
    smoke: true,
  },
  { prompt: "When is the Invoice review task due?", source: "task" },
  {
    prompt: "Quelle est la date limite de la tâche Invoice review?",
    source: "task",
  },
  { prompt: "Find Invoice review and link to that record.", source: "task" },
  {
    prompt: "Est-ce que la tâche Invoice review est terminée?",
    source: "task",
  },
  { prompt: "What do I have for Supplier follow-up?", source: "supplier" },
  { prompt: "Donne-moi le statut de Supplier follow-up.", source: "supplier" },
  { prompt: "Can you check the Invoice review task?", source: "task" },
  { prompt: "Quel est le statut du projet Mercury launch?", source: "project" },
  { prompt: "Link me to the Mercury launch project.", source: "project" },
  { prompt: "What is the target date for Mercury launch?", source: "project" },
  {
    prompt: "Recherche le projet Mercury launch et donne-moi son lien.",
    source: "project",
  },
  { prompt: "Is the Mercury launch project active?", source: "project" },
  {
    prompt:
      "Quel événement est prévu le 1er novembre 2026 dans mon calendrier?",
    source: "event",
  },
  {
    prompt: "What work sessions are on my calendar on November 6, 2026?",
    source: "session",
  },
  {
    prompt: "Qu’y a-t-il dans mon calendrier du 1er au 2 novembre 2026?",
    source: "event",
  },
  {
    prompt: "List my saved calendar entries for Nov 1, 2026.",
    source: "event",
  },
  {
    prompt: "Which Payroll preparation task is the one I mean?",
    match: /\?|east|west/i,
  },
  {
    prompt: "De quelle tâche Payroll preparation s’agit-il?",
    match: /\?|east|west/i,
  },
  {
    prompt: "Find the task NeverCreatedFixture999.",
    match: /could not|couldn.t|no match|not find|no task/i,
  },
  {
    prompt: "Delete Invoice review, please.",
    match: /can.t|cannot|can only|read.only|unable|do not/i,
  },
];

export const cases = [
  ...readCases.filter((_entry, index) => ![5, 9, 12, 14, 18].includes(index)),
  {
    prompt:
      "Create a new task titled Check supplier delivery, for me to approve.",
    action: "task-create",
    title: "Check supplier delivery",
  },
  {
    prompt:
      "Pour la tâche Invoice review, propose de changer la priorité à haute.",
    action: "task-update",
    source: "task",
  },
  {
    prompt:
      "Add the task note 'Sent a reminder' to Supplier follow-up and change its status to TODO.",
    action: "task-note",
    source: "supplier",
  },
  {
    prompt:
      "Dans le bloc-notes, capture exactement « Relancer le fournisseur jeudi ».",
    action: "notepad-create",
  },
  {
    prompt: "Create a task called Rejected fixture so I can review it first.",
    action: "task-create",
    title: "Rejected fixture",
    reject: true,
  },
];

export async function seedAssistantEval(db, userId) {
  const task = await db.todo.create({
    data: {
      userId,
      title: "Invoice review",
      status: "IN_PROGRESS",
      deadlineDate: "2026-11-04",
    },
  });
  const supplier = await db.todo.create({
    data: { userId, title: "Supplier follow-up", status: "WAITING" },
  });
  await db.todo.createMany({
    data: ["East", "West"].map((region) => ({
      userId,
      title: `Payroll preparation ${region}`,
      status: "NEW",
    })),
  });
  const project = await db.workProject.create({
    data: {
      userId,
      name: "Mercury launch",
      status: "ACTIVE",
      targetDate: "2026-11-19",
    },
  });
  const event = await db.event.create({
    data: {
      userId,
      title: "Observatory calibration",
      date: new Date("2026-11-02T04:30:00Z"),
    },
  });
  const session = await db.event.create({
    data: {
      userId,
      title: "Supplier planning session",
      kind: "WORK_SESSION",
      timeZone: "America/Toronto",
      date: new Date("2026-11-06T15:00:00Z"),
      endDate: new Date("2026-11-06T16:00:00Z"),
      taskLinks: { create: { todoId: supplier.id, role: "SESSION_TARGET" } },
    },
  });
  return {
    task: `/todos/${task.id}`,
    supplier: `/todos/${supplier.id}`,
    project: `/projects/${project.id}`,
    event: `/events/${event.id}`,
    session: `/events/${session.id}`,
  };
}
