import type { PracticeStatus } from "./practice-session-types";

type ReviewWord = {
  status: PracticeStatus;
  lastPracticed: Date | string | null;
};

// Clamp month-end dates (March 31 -> February 28) and compare actual instants.
function monthsBefore(now: Date, count: number) {
  const cutoff = new Date(now);
  const day = cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - count);
  const lastDay = new Date(
    Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0),
  ).getUTCDate();
  cutoff.setUTCDate(Math.min(day, lastDay));
  return cutoff.getTime();
}

// These are selection tiers only; stored ratings still control borders/averages.
export function practicePriority(
  word: ReviewWord,
  now = new Date(),
): PracticeStatus {
  const practicedAt =
    word.lastPracticed === null ? NaN : new Date(word.lastPracticed).getTime();
  if (
    word.status === "WEAK" ||
    !Number.isFinite(practicedAt) ||
    practicedAt < monthsBefore(now, 2)
  )
    return "WEAK";
  if (word.status === "GOOD" || practicedAt < monthsBefore(now, 1))
    return "GOOD";
  return "PERFECT";
}

export function selectPracticeWords<T extends ReviewWord>(
  words: T[],
  count: number,
  now = new Date(),
): T[] {
  const groups: Record<PracticeStatus, T[]> = {
    WEAK: [],
    GOOD: [],
    PERFECT: [],
  };
  for (const word of words) groups[practicePriority(word, now)].push(word);
  const result: T[] = [];
  for (const status of ["WEAK", "GOOD", "PERFECT"] as const) {
    const group = groups[status];
    for (let index = group.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [group[index], group[other]] = [group[other], group[index]];
    }
    result.push(...group.slice(0, Math.max(0, count - result.length)));
    if (result.length >= count) break;
  }
  return result;
}
