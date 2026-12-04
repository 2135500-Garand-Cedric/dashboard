import assert from "node:assert/strict";
import test from "node:test";
import { loadWorkModule } from "./helpers/work-support.mjs";
const { practicePriority, selectPracticeWords } = loadWorkModule(
  "src/lib/japanese/practice-selection.ts",
);
const { localDaysAgo } = loadWorkModule("src/lib/work-management/date-format.ts");
const now = new Date("2026-12-02T12:00:00Z");
const word = (id, status, lastPracticed) => ({ id, status, lastPracticed });
test("practice dates count local calendar days and distinguish unseen words", () => {
  const zone = "America/Toronto";
  const sunday = new Date("2026-03-08T12:00:00Z");
  assert.equal(localDaysAgo("2026-03-08T00:00:00Z", sunday, zone), 1);
  assert.equal(localDaysAgo("2026-03-08T11:50:00Z", sunday, zone), 0);
  assert.equal(localDaysAgo(null, sunday, zone), null);
});
test("three tiers use ratings and strict one/two calendar-month cutoffs", () => {
  assert.equal(practicePriority(word(1, "PERFECT", null), now), "WEAK");
  assert.equal(practicePriority(word(1, "WEAK", now), now), "WEAK");
  assert.equal(practicePriority(word(1, "GOOD", now), now), "GOOD");
  assert.equal(
    practicePriority(word(1, "PERFECT", "2026-10-02T11:59:59.999Z"), now),
    "WEAK",
  );
  assert.equal(
    practicePriority(word(1, "PERFECT", "2026-10-02T12:00:00Z"), now),
    "GOOD",
  );
  assert.equal(
    practicePriority(word(1, "PERFECT", "2026-11-02T11:59:59.999Z"), now),
    "GOOD",
  );
  assert.equal(
    practicePriority(word(1, "PERFECT", "2026-11-02T12:00:00Z"), now),
    "PERFECT",
  );
  assert.equal(practicePriority(word(1, "PERFECT", "invalid"), now), "WEAK");
});
test("selection exhausts each randomized tier before moving on without changing ratings", () => {
  const words = [
    word(1, "PERFECT", null),
    word(2, "WEAK", now),
    word(3, "GOOD", now),
    word(4, "PERFECT", "2026-10-15"),
    word(5, "PERFECT", now),
  ];
  const copy = structuredClone(words);
  assert.deepEqual(
    selectPracticeWords(words, 2, now)
      .map((x) => x.id)
      .sort(),
    [1, 2],
  );
  const four = selectPracticeWords(words, 4, now);
  assert.deepEqual(
    four
      .slice(0, 2)
      .map((x) => x.id)
      .sort(),
    [1, 2],
  );
  assert.deepEqual(
    four
      .slice(2)
      .map((x) => x.id)
      .sort(),
    [3, 4],
  );
  assert.equal(selectPracticeWords(words, 5, now)[4].id, 5);
  assert.deepEqual(words, copy);
  assert.equal(selectPracticeWords(words, 0, now).length, 0);
  assert.equal(selectPracticeWords(words, 100, now).length, 5);
  const orders = new Set(
    Array.from({ length: 30 }, () =>
      selectPracticeWords(words, 2, now)
        .map((x) => x.id)
        .join(","),
    ),
  );
  assert.equal(orders.size, 2);
});
test("month ends clamp safely and each activity's timer remains independent", () => {
  const end = new Date("2026-03-31T12:00:00Z");
  assert.equal(
    practicePriority(word(1, "PERFECT", "2026-02-28T11:59:59Z"), end),
    "GOOD",
  );
  assert.equal(
    practicePriority(word(1, "PERFECT", "2026-02-28T12:00:00Z"), end),
    "PERFECT",
  );
  assert.equal(practicePriority(word(1, "PERFECT", "2026-09-01"), now), "WEAK");
  assert.equal(practicePriority(word(1, "PERFECT", now), now), "PERFECT");
});
