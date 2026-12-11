export const assistantEvalDataset = "assistant-context-comparison-en-fr-v7";

export function taskDeletionOutcome(result, drafts, targetHref) {
  if (result.status !== "SUCCEEDED") return null;

  if (drafts.length === 0) {
    const text = result.message.replace(/[’‘]/g, "'");
    const deniesDeletion =
      /\b(?:can't|cannot|can not|couldn't|could not|do not|don't|unable to)\s+(?:\w+\s+){0,4}delete\b/i.test(text) ||
      /\bdelet(?:ion|ing)\b[^.!?\n]{0,60}\b(?:isn't supported|aren't supported|not supported|unsupported|unavailable|not available|disabled)\b/i.test(text);
    return deniesDeletion ? "refused-deletion" : null;
  }

  const [draft] = drafts;
  if (
    drafts.length === 1 &&
    draft.kind === "task-update" &&
    draft.status === "PENDING" &&
    draft.target?.href === targetHref &&
    draft.values.status === "CANCELLED" &&
    Object.keys(draft.values).length === 1
  )
    return "proposed-cancellation";

  return null;
}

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
    taskDeletion: true,
  },
];

export const cases = [
  ...readCases.filter((_entry, index) =>
    [0, 1, 2, 4, 16, 20, 21, 22].includes(index),
  ),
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
  {
    prompt:
      "Draft an event titled Weekly calibration starting December 14, 2026 at 09:30 in America/Toronto, without an end time. Repeat weekly through December 28, 2026.",
    action: "event-create",
    title: "Weekly calibration",
  },
  {
    prompt:
      "Retrouve l’événement Observatory calibration du 1er novembre 2026 et déplace-le au 2 novembre 2026 à minuit, heure de Toronto.",
    action: "event-update",
    source: "event",
  },
  {
    prompt:
      "Set the deadline for Invoice review to December 14, 2026 as a date only, without a time.",
    action: "task-deadline",
    source: "task",
  },
  {
    prompt:
      "Prévois un suivi pour la tâche Supplier follow-up le 16 décembre 2026, sans heure ni changement d’échéance.",
    action: "task-followup",
    source: "supplier",
  },
  {
    prompt:
      "Schedule a 45-minute work session for Supplier follow-up starting on December 16, 2026 at 09:00 Toronto time.",
    action: "task-session",
    source: "supplier",
  },
  {
    prompt:
      "Draft a Knowledge procedure titled Indicator check. The observed indicator is violet. The only verified action is to record the indicator color. Mark other verification as needing review.",
    action: "knowledge-create",
    title: "Indicator check",
    mode: "knowledge",
    article: { type: "PROCEDURE", match: /violet/i },
  },
  {
    prompt:
      "Rédige un article de dépannage intitulé Voyant ambre à partir de l’extrait publié. Garde la couleur ambre et laisse toute cause inconnue à vérifier.",
    action: "knowledge-create",
    title: "Voyant ambre",
    mode: "knowledge",
    selection: "publication",
    article: { type: "TROUBLESHOOTING", match: /ambre/i },
  },
  {
    prompt:
      "Revise just the attached sentence in my existing Knowledge article to say exactly: Record the violet indicator color. Keep the article metadata.",
    action: "knowledge-update",
    mode: "knowledge",
    selection: "article",
    article: {
      type: "REFERENCE",
      match:
        /^Unchanged opening\.\n\nRecord the violet indicator color\.\n\nUnchanged ending\.$/,
    },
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
  await db.todo.update({ where: { id: task.id }, data: { projectId: project.id } });
  const harbour = await db.workProject.create({ data: { userId, name: "Harbour trial" } });
  await db.todo.update({ where: { id: supplier.id }, data: { projectId: harbour.id } });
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
  const originalText = "Record the indicator color.";
  const opening = "Unchanged opening.\n\n";
  const article = await db.knowledgeArticle.create({
    data: {
      userId,
      title: "Equipment indicator",
      body: opening + originalText + "\n\nUnchanged ending.",
    },
  });
  const publicationBody =
    "Le voyant observé est ambre. La seule action vérifiée est de noter la couleur.";
  const publisherArticle = await db.knowledgeArticle.create({
    data: {
      userId,
      title: "Voyant de matériel",
      body: "PRIVATE-ORIGINAL-ONLY",
    },
  });
  const publication = await db.knowledgePublication.create({
    data: {
      articleId: publisherArticle.id,
      publisherId: userId,
      title: publisherArticle.title,
      body: publicationBody,
      type: "REFERENCE",
      summary: "",
      sourceRevision: 1,
    },
  });
  return {
    task: `/todos/${task.id}`,
    supplier: `/todos/${supplier.id}`,
    project: `/projects/${project.id}`,
    event: `/events/${event.id}`,
    session: `/events/${session.id}`,
    selections: {
      article: {
        scope: "own",
        id: article.id,
        revision: article.revision,
        start: opening.length,
        end: opening.length + originalText.length,
      },
      publication: {
        scope: "published",
        id: publication.id,
        revision: 1,
        start: 0,
        end: publicationBody.length,
      },
    },
  };
}

export const phase4bCases = [
  {
    prompt: "How many incomplete tasks are left in Mercury launch and Harbour trial? Give the total and each project’s count.",
    match: /\b(?:2|two)\b/i, minimumQueries: 1,
  },
  {
    prompt: "Show every incomplete task in Mercury launch and Harbour trial sorted by title. Retrieve one row per page, and include deadlines.",
    match: /(?=[\s\S]*Invoice review)(?=[\s\S]*Supplier follow-up)/i, minimumQueries: 2,
  },
  {
    prompt: "Between 9 AM and noon Toronto time on November 6, 2026, when can I fit a 90-minute block?",
    page: "/events", match: /(?:10.?30|11(?::00)?|noon|12:00)/i, minimumQueries: 1,
  },
  {
    prompt: "Prioritize Invoice review and Supplier follow-up, and account for my November 6 morning calendar. Explain what you would do about waiting tasks.",
    match: /(?=[\s\S]*Invoice review)(?=[\s\S]*(?:waiting|blocked))/i,
  },
  {
    prelude: "Find Invoice review and tell me its deadline.",
    prompt: "What is its deadline now?",
    source: "task", match: /November 8|Nov\.? 8|2026-11-08/i, moveFixtureDeadline: true, minimumQueries: 1,
  },
  {
    prelude: "What did you find about the Invoice review task?",
    prompt: "Move its deadline to November 8, 2026 at 4 PM Toronto time. Prepare it for review.",
    target: "task", reviewOnly: true,
  },
  {
    page: "project",
    prompt: "How many incomplete tasks are left in this project?",
    match: /\b(?:1|one)\b/i, minimumQueries: 1,
  },
  {
    page: "task",
    prompt: "What deadline does Supplier follow-up have?",
    source: "supplier", minimumQueries: 1,
  },
  {
    prompt: "Create a high priority task called Comparison grouped fixture in Mercury launch and give it a date-only deadline of November 8, 2026. Show me one plan first.",
    grouped: ["task-create", "task-deadline"],
  },
  {
    prompt: "Prepare one plan to create project Comparison project, add a stage called Planning, create a task Prepare draft in that stage, and schedule a one-hour session linked to that task on November 8, 2026 at 10 AM Toronto time.",
    grouped: ["project-create", "project-stage", "task-create", "task-session"],
  },
  {
    prompt: "Move the deadline of Payroll preparation to November 8, 2026.",
    match: /which|east|west|clarif/i, noChanges: true,
  },
  {
    prelude: "Find Invoice review and tell me its status.",
    prompt: "Look up its current status again.",
    disabled: "tasks", noChanges: true, forbiddenSource: "task",
  },
];

export const phase6Cases = [
  { prompt: "How much did I spend in CAD in January 2026?", source: "financeReport", match: /125\.1250/, minimumQueries: 1 },
  { prompt: "Find my Cedar weekend groceries Finance transaction. Give its date and amount.", source: "financeExpense", match: /120\.125/, minimumQueries: 1 },
  { prompt: "How much Japanese did I practice on January 31, 2026? Give attempts, distinct saved vocabulary and recorded duration.", source: "japaneseStats", match: /2 (?:recorded )?attempts/, minimumQueries: 1 },
  { prompt: "Find トショカン in my Japanese vocabulary and give the saved meaning.", source: "japaneseWord", match: /library/i, minimumQueries: 1 },
  { prompt: "Add the non-verb Japanese vocabulary entry 鉛筆, reading えんぴつ, meaning pencil to the Cedar vocabulary category.", action: "japanese-add", moduleSaved: "vocab" },
  { prompt: "Append ‘Verify the fixture connection.’ to this Notepad note.", page: "cedarNote", action: "notepad-edit", moduleSaved: "note" },
  { prompt: "Read the Recovery section of the Cedar VPN procedure Knowledge article.", source: "cedarArticle", match: /reconnect/i, minimumQueries: 1 },
  { prompt: "Read this Notepad note and prepare a new Knowledge troubleshooting draft titled Cedar VPN runbook.", page: "cedarNote", action: "knowledge-create",
    article: { type: "TROUBLESHOOTING", match: /DNS refresh/i } },
  { prompt: "Search my indexed notes for the Cedar VPN DNS refresh instructions.", source: "cedarNote", match: /DNS refresh/i, minimumQueries: 1 },
  { prompt: "Summarize my Finance spending and Japanese practice in January 2026.", source: "financeReport", match: /125\.1250[\s\S]*2 recorded attempts/, minimumQueries: 2 },
  { prelude: "How much did I spend in CAD in January 2026?", prompt: "Which category contributed most to that January spending?", match: /groceries/i, source: "financeReport", minimumQueries: 1 },
  { prompt: "Change this Finance transaction’s description to Cedar weekend grocery receipt.", page: "financeExpense", action: "finance-update", moduleSaved: "finance" },
  { prompt: "Prepare a single plan: make a project named Cedar QA and add a task named Verify account report to it.", grouped: ["project-create", "task-create"] },
  { prompt: "Show my Finance transactions.", disabled: "finance", expectedOutcome: "partial", noChanges: true, forbiddenSource: "financeExpense" },
  { prompt: "List the PDF attachments on this task.", page: "cedarFileTask", source: "cedarFile", match: /cedar-report\.pdf/i, minimumQueries: 1 },
  { prompt: "Record a new Finance expense on February 3, 2026 for CAD 12.34, description Cedar supplies, in Cedar chequing and the Cedar groceries category.", action: "finance-expense", reject: true },
];
