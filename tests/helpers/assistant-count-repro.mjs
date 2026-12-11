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
