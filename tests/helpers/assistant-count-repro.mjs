export const taskCountPrompt = "How many incomplete tasks do I have in AI Test Alpha and AI Test Beta? Give me the total and a breakdown by project. Exclude archived tasks.";
export const separateCountPrompt = "Give me a breakdown of the remaining open work in Alpha and Beta, excluding archived tasks. How many tasks are left in total?";

export const taskDetailsPrompt = "Find all incomplete tasks in AI Test Alpha and AI Test Beta. Summarize their priorities and upcoming deadlines, then recommend which three tasks I should work on first. Do not make any changes.";
export const taskDetailsWithContextPrompt = "Please " + taskDetailsPrompt.replace(/^Find/, "find");
export const taskExhaustivePrompt = "List every unarchived task in AI Test Alpha and AI Test Beta, including completed tasks. Make sure you retrieve all matching records, not just the first page.";
export const taskStagePrompt = "List all incomplete tasks in AI Test Alpha. Include their priority, status, deadline and project stage. Sort them by deadline, with tasks without deadlines at the end.";
export const crossModulePrompt = "Analyze my overdue tasks in AI Test Alpha and AI Test Beta, check my calendar for tomorrow and recommend which tasks I should prioritize and when I should work on them. Do not make any changes.";
export const calendarGapPrompt = "Find the earliest two-hour period tomorrow between 9 AM and 5 PM when I have no calendar commitments.";

export const capturedCountReply = `You have **8 incomplete, non-archived tasks** across the two projects:

- **AI Test Alpha:** 5
- **AI Test Beta:** 3

Incomplete excludes tasks marked DONE or CANCELLED. Counts are for active (non-archived) tasks. **Sources:** total and project breakdown: S5; individual project counts: AI Test Alpha S3, AI Test Beta S4.`;
export const pagedTaskPrompt = "List every unarchived task in AI Test Alpha and AI Test Beta, including completed tasks. Retrieve the records in pages of four and continue until you have retrieved every matching task.";
export const actionDeadlinePrompt = "Create a high-priority task called 'AI Test - Review server backups' in AI Test Alpha with a deadline of tomorrow at 5 PM. Add a description explaining that I need to verify the latest backups.";
export const actionProjectPrompt = "Create a new project called 'AI Test - Website Redesign'. Create a project stage called Planning. Create a high-priority task called 'Define website requirements' in that stage, with a deadline in three days. Schedule a one-hour work session tomorrow at 10 AM linked to that new task. Present everything for my approval before making changes.";
export const discoveryPrompt = "Find a free window tomorrow, and tell me about the project named AI Test Alpha.";
export const actionDefaultStagePrompt = "Create a new project called 'AI Test - Website Redesign Default Stage'. Create a high-priority task called 'Define website requirements' in that project using its default stage, with a deadline in three days. Schedule a one-hour work session tomorrow at 10 AM linked to that new task. Present everything in a single grouped action plan for my approval before making any changes.";
export const taskDetailsWrongCountsPrompt = taskDetailsPrompt.replace("Find all", "Find ALL");
export const actionOmittedStagePrompt = actionProjectPrompt.replace("Present everything", "Please present everything");
export const stageNullFilterPrompt = taskStagePrompt.replace("List all", "List ALL");
export const stageInvalidScopePrompt = taskStagePrompt.replace("List all", "Show all");
export const sequentialPagedTaskPrompt = pagedTaskPrompt.replace("List every", "Show every");
export const actionSelectiveDeadlinePrompt = "Create Phase 4A Task A, Phase 4A Task B and Phase 4A Task C with NORMAL priority, all due tomorrow. Show me the grouped plan for approval.";

export const existingPriorityDeadlinePrompt = "Change the priority of my task 'AI Test - Review server backups' to low and postpone its deadline by three days.";
export const existingDeadlinePrompt = "Propose moving its deadline to tomorrow at 4 PM.";
