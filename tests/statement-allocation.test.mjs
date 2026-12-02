import test from "node:test";
import assert from "node:assert/strict";
import { accountModules } from "./helpers/accounts.mjs";
const { allocationInput, validateRowAllocation, matchingProgress } =
  accountModules({}).load("src/lib/finance/statement-allocation.ts");
const review = (amount, allocations) => ({
  amount,
  allocations,
  matchId: null,
});
test("row allocations use exact amounts and require a complete split or no allocation", () => {
  assert.deepEqual(
    validateRowAllocation(
      review("-405", [
        { transactionId: 1, amount: "400" },
        { transactionId: 2, amount: "5" },
      ]),
    ),
    [
      { transactionId: 1, amount: "400.0000" },
      { transactionId: 2, amount: "5.0000" },
    ],
  );
  assert.deepEqual(validateRowAllocation(review("-405", [])), []);
  for (const amount of ["4.9999", "5.0001"])
    assert.throws(
      () =>
        validateRowAllocation(
          review("-405", [
            { transactionId: 1, amount: "400" },
            { transactionId: 2, amount },
          ]),
        ),
      /exactly/,
    );
  const large = "999999999999999.9999";
  assert.equal(
    validateRowAllocation(
      review(large, [{ transactionId: 1, amount: large }]),
    )[0].amount,
    large,
  );
});
test("allocations reject repeated records, ownership fields, nonpositive values and numeric money", () => {
  for (const value of [
    [{ transactionId: 1, amount: "0" }],
    [{ transactionId: 1, amount: "-1" }],
    [{ transactionId: 1, amount: 5 }],
    [{ transactionId: 0, amount: "5" }],
    [{ transactionId: 1, amount: "5", userId: 2 }],
    [
      { transactionId: 1, amount: "5" },
      { transactionId: 1, amount: "5" },
    ],
  ])
    assert.throws(() => allocationInput(value));
});
test("record status distinguishes unmatched, partial and full matching", () => {
  assert.equal(matchingProgress("-25", "0").status, "UNMATCHED");
  assert.deepEqual(matchingProgress("-25", "5"), {
    total: "25.0000",
    matched: "5.0000",
    remaining: "20.0000",
    status: "PARTIAL",
  });
  assert.equal(matchingProgress("-25", "25").status, "MATCHED");
});
