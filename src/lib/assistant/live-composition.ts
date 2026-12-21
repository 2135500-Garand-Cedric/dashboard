import "server-only";
import type { AssistantSourceLink } from "./contracts";
import { projectNameContains } from "./task-query-evidence";
import type { verifyTaskList } from "./task-list-coverage";

type ListEvidence = ReturnType<typeof verifyTaskList>;

export function composeTaskList(
  evidence: ListEvidence,
  model: { text: string; sources: AssistantSourceLink[] },
  recommendations: boolean,
  debug?: { recommendationCheck?: string },
) {
  if (!recommendations) return;
  function reject(reason: string) {
    if (debug) debug.recommendationCheck = reason;
    return undefined;
  }
  if (!evidence.reply || !evidence.complete) return reject("incomplete-records");
  // Keep a separately identifiable recommendation section. Counts and the
  // task list always come from verified data, regardless of preceding prose.
  const heading = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:\*\*)?(?:recommendations?|(?:my )?(?:recommended (?:order|priorities)|(?:top )?(?:three|3) (?:priorities|tasks))|work on (?:these |them )?first|what i(?:['’]d| would) (?:tackle|do|work on) first)[ \t]*(?:\*\*)?[ \t]*(?::(?:\*\*)?|(?=\n|$))[ \t]*/i.exec(model.text);
  // Accept alternative headings only when followed by grounded advice.
  const alternate = heading ?? /(?:^|\n)[ \t]*(?:#{1,6}\s*)?(?:\*\*)?(?:my |the )?(?:recommendations? (?:for|to|on)|top (?:3|three)|what (?:to |i(?:['’]d| would) )|which (?:three|3)|where (?:to |i)|prioriti[sz]|recommended |i(?:['’]d| would) (?:start|recommend|prioriti[sz]))[^\n]{0,90}(?=\n)/i.exec(model.text);
  const ranked = [...model.text.matchAll(/(?:^|\n)(?=[ \t]*(?:\*\*)?1[.)]\s)/g)].at(-1);
  if (!alternate && !ranked) return reject("unrecognized-section");
  const start = alternate ? alternate.index + alternate[0].length : ranked!.index;
  const advice = model.text.slice(start).trim().split(/\n\s*(?:#{1,6}\s|(?:\*\*)?Sources?\s*:)/i)[0].trim();
  const entries = advice.split(/\n(?=[ \t]*(?:\*\*)?(?:\d+[.)]|[-*])\s)/);
  if ((!alternate || entries.length > 1) && entries.some((entry) =>
    !evidence.items.some(({ reference, title }) => entry.includes('[' + reference + ']') &&
      (alternate || projectNameContains(entry, title))))) return reject("ungrounded-entry");
  if (!alternate && !/\b(?:first|prioriti[sz]e|start|recommend|because|blocker)\b/i.test(advice))
    return reject("no-analysis");
  const taskSources = new Set(evidence.items.map(({ reference }) => reference));
  const scoped = new Set(evidence.reply.sources.map(({ reference }) => reference));
  const linked = model.sources.filter(({ reference }) => advice.includes(`[${reference}]`));
  if (!advice || linked.some(({ reference }) => !scoped.has(reference)) ||
      !(linked.some(({ reference }) => taskSources.has(reference)) ||
        evidence.items.some(({ title }) => projectNameContains(advice, title)))) return reject("out-of-scope");
  // Leave mixed factual prose to the verified fallback.
  const quantity = "[:—]|\\bhas";
  const count = "(?:\\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)";
  const scopeCount = new RegExp(`^[\\s*]*(?:${quantity})\\s*\\*{0,2}${count}\\b`, "i");
  if (new RegExp(`\\b${count}\\s+(?:(?:incomplete|unarchived|open|matching|non-archived)[ ,]+)+tasks?\\b`, "i").test(advice) ||
      evidence.projects.some(({ title }) => advice.split("\n").some((line) =>
        projectNameContains(line, title) && scopeCount.test(line.slice(line.toLowerCase().indexOf(title.toLowerCase()) + title.length))))) return reject("mixed-counts");
  const waiting = evidence.items.filter((item) => item.waiting &&
    (advice.includes(`[${item.reference}]`) || projectNameContains(advice, item.title)));
  if (debug) debug.recommendationCheck = heading ? "standard-section" : "grounded-ranking";
  const caveat = waiting.filter(({ title, reference }) => !entries.some((entry) =>
    (entry.includes('[' + reference + ']') || projectNameContains(entry, title)) &&
    /\bwaiting\b/i.test(entry) && /\b(?:block\w*|until|unblock\w*|dependenc\w*|follow up)\b/i.test(entry)
  )).map(({ title, reference }) =>
    `- ${title.replace(/[\[\]\r\n]/g, " ")} [${reference}] is WAITING. Check or resolve the blocker first. Resume the task only once it clears.`,
  ).join("\n");
  return {
    text: `Verified task list\n${evidence.factText}\n\nRecommendations\n${caveat ? caveat + "\n" : ""}${advice}`,
    sources: evidence.reply.sources,
    strategy: "composed" as const,
  };
}
