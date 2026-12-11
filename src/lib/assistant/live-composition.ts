import "server-only";
import type { AssistantSourceLink } from "./contracts";
import { projectNameContains } from "./task-query-evidence";
import type { verifyTaskList } from "./task-list-coverage";

type ListEvidence = ReturnType<typeof verifyTaskList>;

export function composeTaskList(
  evidence: ListEvidence,
  model: { text: string; sources: AssistantSourceLink[] },
  recommendations: boolean,
) {
  if (!evidence.reply || !evidence.complete || !recommendations) return;
  // Keep a separately identifiable recommendation section. Counts and the
  // task list always come from verified data, regardless of preceding prose.
  const heading = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:\*\*)?(?:recommendations?|(?:my )?(?:recommended (?:order|priorities)|(?:top )?(?:three|3) (?:priorities|tasks))|work on (?:these |them )?first|what i(?:['’]d| would) (?:tackle|do|work on) first)[ \t]*(?:\*\*)?[ \t]*(?::(?:\*\*)?|(?=\n|$))[ \t]*/i.exec(model.text);
  if (!heading) return;
  const start = heading.index + heading[0].length;
  const advice = model.text.slice(start).trim().split(/\n\s*(?:#{1,6}\s|(?:\*\*)?Sources?\s*:)/i)[0].trim();
  const taskSources = new Set(evidence.items.map(({ reference }) => reference));
  const scoped = new Set(evidence.reply.sources.map(({ reference }) => reference));
  const linked = model.sources.filter(({ reference }) => advice.includes(`[${reference}]`));
  if (!advice || linked.some(({ reference }) => !scoped.has(reference)) ||
      !(linked.some(({ reference }) => taskSources.has(reference)) ||
        evidence.items.some(({ title }) => projectNameContains(advice, title)))) return;
  // Leave mixed factual prose to the verified fallback.
  const quantity = "[:—]|\\bhas";
  const count = "(?:\\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)";
  const scopeCount = new RegExp(`(?:${quantity})\\s*\\*{0,2}${count}\\b`, "i");
  if (new RegExp(`\\b${count}\\s+(?:(?:incomplete|unarchived|open|matching|non-archived)[ ,]+)+tasks?\\b`, "i").test(advice) ||
      evidence.projects.some(({ title }) => advice.split("\n").some((line) =>
        projectNameContains(line, title) && scopeCount.test(line)))) return;
  return {
    text: `Verified task list\n${evidence.factText}\n\nRecommendations\n${advice}`,
    sources: evidence.reply.sources,
    strategy: "composed" as const,
  };
}
