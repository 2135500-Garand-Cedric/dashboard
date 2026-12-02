export const JAPANESE_CAPABILITIES = [
  "japanese.vocabulary.read",
  "japanese.vocabulary.manage",
  "japanese.practice",
  "japanese.statistics.read",
  "japanese.history.read",
] as const;
export const CAPABILITIES = [
  ...JAPANESE_CAPABILITIES,
  "notepad.read",
  "notepad.create",
  "notepad.update",
  "notepad.delete",
  "dashboard.read",
  "work.read",
  "work.create",
  "work.update",
  "work.delete",
  "work.schedule",
  "work.files.read",
  "work.files.manage",
  "projects.read",
  "projects.create",
  "projects.update",
  "projects.delete",
  "calendar.read",
  "calendar.create",
  "calendar.update",
  "calendar.delete",
  "calendar.settings",
  "knowledge.access",
  "knowledge.read",
  "knowledge.create",
  "knowledge.update",
  "knowledge.delete",
  "knowledge.files.read",
  "knowledge.files.manage",
  "knowledge.export",
  "knowledge.published.read",
  "finance.read",
  "finance.create",
  "finance.update",
  "finance.delete",
  "finance.settings",
  "finance.import",
  "finance.export",
  "finance.documents",
  "people.read",
  "people.manage",
  "activity.read",
  "activity.manage",
  "notifications.read",
  "notifications.manage",
  "email.manage",
  "email.send",
  "reports.read",
  "reports.export",
  "search.read",
  "music.read",
  "logs.read",
  "assistant.use",
  "assistant.actions",
  "assistant.transcribe",
  "assistant.usage.read",
] as const;
export type Capability = (typeof CAPABILITIES)[number] | "knowledge.publish";

export const CAPABILITY_GROUPS = [
  {
    name: "Japanese",
    scope: "Own vocabulary and practice",
    capabilities: [
      { key: "japanese.vocabulary.read", label: "View vocabulary" },
      {
        key: "japanese.vocabulary.manage",
        label: "Manage vocabulary and categories",
      },
      { key: "japanese.practice", label: "Practice and save results" },
      { key: "japanese.statistics.read", label: "View statistics" },
      { key: "japanese.history.read", label: "View practice history" },
    ],
  },
  {
    name: "Notepad",
    scope: "Own notes only",
    capabilities: [
      { key: "notepad.read", label: "View and search notes" },
      { key: "notepad.create", label: "Create notes" },
      { key: "notepad.update", label: "Edit notes" },
      { key: "notepad.delete", label: "Delete notes" },
    ],
  },
  {
    name: "Dashboard",
    scope: "Own records only",
    capabilities: [{ key: "dashboard.read", label: "View dashboard" }],
  },
  {
    name: "Work",
    scope: "Own records only",
    capabilities: [
      { key: "work.read", label: "View tasks and My Work" },
      { key: "work.create", label: "Create tasks" },
      { key: "work.update", label: "Edit tasks, notes and relationships" },
      { key: "work.delete", label: "Delete tasks" },
      { key: "work.schedule", label: "Schedule work sessions" },
      { key: "work.files.read", label: "View task/project files" },
      { key: "work.files.manage", label: "Manage task/project files" },
    ],
  },
  {
    name: "Projects",
    scope: "Own records only",
    capabilities: [
      { key: "projects.read", label: "View projects and stages" },
      { key: "projects.create", label: "Create projects" },
      {
        key: "projects.update",
        label: "Edit projects, stages, milestones and notes",
      },
      { key: "projects.delete", label: "Delete or archive projects" },
    ],
  },
  {
    name: "Calendar",
    scope: "Own records only",
    capabilities: [
      { key: "calendar.read", label: "View calendar" },
      { key: "calendar.create", label: "Create events" },
      { key: "calendar.update", label: "Edit events and recurrence" },
      { key: "calendar.delete", label: "Delete events" },
      { key: "calendar.settings", label: "Manage birthdays and holidays" },
    ],
  },
  {
    name: "Knowledge",
    scope: "Own records only",
    capabilities: [
      { key: "knowledge.access", label: "Open Knowledge" },
      { key: "knowledge.read", label: "Read own private articles" },
      { key: "knowledge.create", label: "Create own articles" },
      {
        key: "knowledge.update",
        label: "Edit own articles, folders and templates",
      },
      {
        key: "knowledge.delete",
        label: "Archive own articles and remove files",
      },
      { key: "knowledge.files.read", label: "Read own Knowledge originals" },
      {
        key: "knowledge.files.manage",
        label: "Manage own Knowledge originals",
      },
      { key: "knowledge.export", label: "Export own Knowledge" },
      { key: "knowledge.published.read", label: "Read member publications" },
    ],
  },
  {
    name: "Finance",
    scope: "Own records only",
    capabilities: [
      { key: "finance.read", label: "View own financial records and overview" },
      { key: "finance.create", label: "Create income, expenses and transfers" },
      {
        key: "finance.update",
        label: "Edit financial records and reimbursements",
      },
      { key: "finance.delete", label: "Delete financial records" },
      {
        key: "finance.settings",
        label: "Manage accounts, balances, categories and sources",
      },
      { key: "finance.import", label: "Import and match statements" },
      { key: "finance.export", label: "Export financial data" },
      { key: "finance.documents", label: "View original financial documents" },
    ],
  },
  {
    name: "People",
    scope: "Own records only",
    capabilities: [
      { key: "people.read", label: "View own people directory" },
      { key: "people.manage", label: "Manage own people directory" },
    ],
  },
  {
    name: "Activity types",
    scope: "Own records only",
    capabilities: [
      { key: "activity.read", label: "View own activity types" },
      { key: "activity.manage", label: "Manage own activity types" },
    ],
  },
  {
    name: "Notifications",
    scope: "Own records only",
    capabilities: [
      { key: "notifications.read", label: "Read own notification inbox" },
      {
        key: "notifications.manage",
        label: "Manage inbox, devices and notification preferences",
      },
    ],
  },
  {
    name: "Email",
    scope: "Own records only",
    capabilities: [
      { key: "email.manage", label: "Manage own email consent and recipient" },
      { key: "email.send", label: "Request own report emails" },
    ],
  },
  {
    name: "Reports",
    scope: "Own records only",
    capabilities: [
      {
        key: "reports.read",
        label: "Read weekly reports for permitted modules",
      },
      { key: "reports.export", label: "Download weekly reports" },
    ],
  },
  {
    name: "Search",
    scope: "Own records only",
    capabilities: [{ key: "search.read", label: "Search permitted modules" }],
  },
  {
    name: "Music",
    scope: "Own records only",
    capabilities: [{ key: "music.read", label: "Use dashboard music" }],
  },
  {
    name: "Logs",
    scope: "Own records only",
    capabilities: [{ key: "logs.read", label: "Read own activity logs" }],
  },
  {
    name: "Assistant",
    scope: "Own requests and usage",
    capabilities: [
      { key: "assistant.use", label: "Use the Assistant pilot" },
      { key: "assistant.usage.read", label: "Read own Assistant usage" },
      { key: "assistant.actions", label: "Approve Assistant actions (future phase)" },
      { key: "assistant.transcribe", label: "Transcribe recordings (future phase)" },
    ],
  },
] as const;

export const OWNER_ONLY_MODULES = ["User and role administration"] as const;

export const prerequisites: Partial<Record<Capability, readonly Capability[]>> =
  {
    "japanese.vocabulary.manage": ["japanese.vocabulary.read"],
    "japanese.practice": ["japanese.vocabulary.read"],
    "notepad.create": ["notepad.read"],
    "notepad.update": ["notepad.read"],
    "notepad.delete": ["notepad.read"],
  };
Object.assign(prerequisites, {
  "assistant.actions": ["assistant.use"],
  "assistant.transcribe": ["assistant.use"],
  "assistant.usage.read": ["assistant.use"],
  "work.create": ["work.read", "people.read"],
  "work.update": ["work.read", "people.read"],
  "work.delete": ["work.read"],
  "work.schedule": ["work.read", "calendar.create"],
  "work.files.read": ["work.read"],
  "work.files.manage": ["work.read", "work.files.read"],
  "projects.create": ["projects.read"],
  "projects.update": ["projects.read"],
  "projects.delete": ["projects.read"],
  "calendar.create": ["calendar.read"],
  "calendar.update": ["calendar.read"],
  "calendar.delete": ["calendar.read"],
  "calendar.settings": ["calendar.read"],
  "knowledge.create": ["knowledge.read"],
  "knowledge.update": ["knowledge.read"],
  "knowledge.delete": ["knowledge.read"],
  "knowledge.files.read": ["knowledge.read"],
  "knowledge.files.manage": ["knowledge.read", "knowledge.files.read"],
  "knowledge.export": ["knowledge.read", "knowledge.files.read"],
  "finance.create": ["finance.read", "people.read"],
  "finance.update": ["finance.read", "people.read"],
  "finance.delete": ["finance.read"],
  "finance.settings": ["finance.read"],
  "finance.import": ["finance.read"],
  "finance.export": ["finance.read"],
  "finance.documents": ["finance.read"],
  "people.manage": ["people.read"],
  "activity.manage": ["activity.read"],
  "notifications.manage": ["notifications.read"],
  "reports.export": ["reports.read"],
  "projects.read": ["work.read", "activity.read"],
  "work.read": ["activity.read"],
  "calendar.read": ["activity.read"],
  "knowledge.read": ["knowledge.access"],
  "knowledge.published.read": ["knowledge.access"],
  "email.send": ["email.manage", "reports.read", "reports.export"],
});

export function validPermissions(value: unknown): Capability[] {
  if (
    !Array.isArray(value) ||
    value.some((item) => !CAPABILITIES.includes(item))
  )
    throw new Error("Choose supported permissions.");
  const result = [...new Set(value)] as Capability[];
  for (const key of result) {
    if (prerequisites[key]?.some((required) => !result.includes(required)))
      throw new Error(
        `Enable ${prerequisites[key]!.join(", ")} before granting ${key}.`,
      );
  }
  return result.sort();
}

export function effectivePermissions(
  role:
    | { active: boolean; capabilities: { capability: string }[] }
    | null
    | undefined,
): Capability[] {
  if (!role?.active) return [];
  try {
    return validPermissions(role.capabilities.map((row) => row.capability));
  } catch {
    return [];
  }
}

export function firstMemberPage(
  permissions: readonly string[],
  initialized: boolean,
) {
  if (
    permissions.some((permission) => permission.startsWith("japanese.")) &&
    !initialized
  )
    return "/onboarding";
  if (permissions.includes("dashboard.read")) return "/";
  if (permissions.includes("japanese.practice")) return "/japanese/practice";
  if (permissions.includes("japanese.vocabulary.read"))
    return "/japanese/vocabulary";
  if (permissions.includes("japanese.statistics.read"))
    return "/japanese/statistics";
  if (permissions.includes("japanese.history.read"))
    return "/japanese/practice/history";
  if (permissions.includes("notepad.read")) return "/notepad";
  const page = MEMBER_PAGES.find((page) =>
    permissions.includes(page.capability),
  );
  if (page) return page.href;
  return "/settings/account";
}

export const MEMBER_PAGES = [
  {
    name: "Japanese Practice",
    href: "/japanese/practice",
    capability: "japanese.practice",
  },
  {
    name: "Vocabulary",
    href: "/japanese/vocabulary",
    capability: "japanese.vocabulary.read",
  },
  {
    name: "Japanese Statistics",
    href: "/japanese/statistics",
    capability: "japanese.statistics.read",
  },
  {
    name: "Practice history",
    href: "/japanese/practice/history",
    capability: "japanese.history.read",
  },
  { name: "Notepad", href: "/notepad", capability: "notepad.read" },
  { name: "Main Dashboard", href: "/", capability: "dashboard.read" },
  { name: "Weekly report", href: "/weekly-report", capability: "reports.read" },
  { name: "My Work", href: "/my-work", capability: "work.read" },
  { name: "All Work", href: "/todos", capability: "work.read" },
  { name: "Projects", href: "/projects", capability: "projects.read" },
  { name: "Calendar", href: "/events", capability: "calendar.read" },
  { name: "Knowledge", href: "/knowledge", capability: "knowledge.access" },
  { name: "Finance", href: "/finance", capability: "finance.read" },
  { name: "People", href: "/settings/people", capability: "people.read" },
  {
    name: "Notifications",
    href: "/notifications",
    capability: "notifications.read",
  },
  { name: "Logs", href: "/logs", capability: "logs.read" },
] as const;

export function memberCanVisit(href: string, permissions: readonly string[]) {
  return (
    href === "/settings" ||
    MEMBER_PAGES.some(
      (page) => page.href === href && permissions.includes(page.capability),
    )
  );
}
