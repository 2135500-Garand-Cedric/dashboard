import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadFinanceServices } from "./helpers/finance-services.mjs";

test(
  "statement allocations support splits, installments, independent transfer legs and atomic capacity limits",
  {
    skip: process.env.RUN_STATEMENT_ALLOCATIONS_DB_TEST !== "1",
    timeout: 120000,
  },
  async (t) => {
    assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
    assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    const root = await mkdtemp(join(tmpdir(), "allocation-test-"));
    const previous = process.env.FINANCE_UPLOAD_DIR;
    process.env.FINANCE_UPLOAD_DIR = root;
    const api = loadFinanceServices(db);
    const account = async (currency = "CAD", userId = 1) =>
      await db.financialAccount.create({
        data: {
          userId,
          name: randomUUID(),
          normalizedName: randomUUID(),
          type: "CHEQUING",
          currency,
        },
      });
    const bank = await account(),
      savings = await account();
    const movement = (
      type,
      amount,
      accountId = bank.id,
      userId = 1,
      currency = "CAD",
    ) =>
      db.financialTransaction.create({
        data: {
          userId,
          accountId,
          type,
          amount,
          currency,
          occurredOn: new Date("2026-11-05"),
          description: randomUUID(),
        },
      });
    const statement = async (
      amounts,
      accountId = bank.id,
      from = "2026-11-01",
      to = "2026-11-30",
    ) => {
      const bytes = Buffer.from(
        "date,ref #,description,amount\n" +
          amounts
            .map(
              (amount, i) => `2026-11-05,${randomUUID()},Line ${i},${amount}`,
            )
            .join("\n") +
          "\n",
      );
      const parsed = api.csv.parseStatement(bytes, {
        delimiter: "AUTO",
        encoding: "AUTO",
        headerRow: 1,
      });
      const file = {
        buffer: bytes,
        originalName: "split.csv",
        mimeType: "text/csv",
        extension: "csv",
        contentHash: createHash("sha256").update(bytes).digest("hex"),
      };
      return (
        await api.statements.createStatement(
          accountId,
          parsed,
          file,
          api.fixed.fixedStatementPeriod(
            { periodStart: from, periodEnd: to },
            parsed,
          ),
        )
      ).batch;
    };
    const save = (batch, updates) =>
      api.statements.updateStatement(batch.id, {
        expectedRevision: batch.revision,
        rows: updates.map(([index, allocations]) => ({
          id: batch.rows[index].id,
          action: "MATCH",
          review: { ...batch.rows[index].review, matchId: null, allocations },
        })),
      });
    const allocation = (transactionId, amount) => ({ transactionId, amount });
    try {
      await t.test(
        "405 row splits into 400 transfer plus 5 expense, without additional ledger activity",
        async () => {
          const transfer = (
            await api.transactions.saveTransaction(
              api.transactionInput({
                type: "TRANSFER",
                date: "2026-11-05",
                description: randomUUID(),
                accountId: bank.id,
                destinationAccountId: savings.id,
                currency: "CAD",
                amount: "400",
                requestKey: randomUUID(),
              }),
            )
          ).transaction;
          const expense = await movement("EXPENSE", "-5");
          let batch = await statement(["-405"]);
          const count = await db.financialTransaction.count();
          for (const amount of ["4.99", "5.01"])
            await assert.rejects(
              save(batch, [
                [
                  0,
                  [
                    allocation(transfer.id, "400"),
                    allocation(expense.id, amount),
                  ],
                ],
              ]),
              /exactly/i,
            );
          batch = await save(batch, [
            [0, [allocation(transfer.id, "400"), allocation(expense.id, "5")]],
          ]);
          assert.equal(batch.status, "COMPLETED");
          assert.equal(batch.rows[0].allocations.length, 2);
          assert.equal(batch.rows[0].transactionId, null);
          assert.equal(await db.financialTransaction.count(), count);
          const detail = await api.transactions.getTransaction(transfer.id);
          assert.equal(detail.statementMatching.status, "PARTIAL");
          const incoming = detail.transfer.transactionId;
          let other = await statement(["400"], savings.id);
          other = await save(other, [[0, [allocation(incoming, "400")]]]);
          assert.equal(
            (await api.transactions.getTransaction(transfer.id))
              .statementMatching.status,
            "MATCHED",
          );
          const unmatched = await api.transactions.listTransactions(
            new URLSearchParams({
              activity: "transfers",
              statement: "unmatched",
            }),
          );
          assert.ok(
            !unmatched.transactions.some((item) => item.id === transfer.id),
          );
          const summary = await api.statements.listStatements(
            new URLSearchParams(),
          );
          assert.equal(
            summary.batches.find((item) => item.id === batch.id).matchedCount,
            1,
          );
        },
      );
      await t.test(
        "five 5-dollar rows match a 25-dollar expense; partial/full badges, filters, retries and suggestions",
        async () => {
          const expense = await movement("EXPENSE", "-25");
          let batch = await statement(["-5", "-5", "-5", "-5", "-5"]);
          batch = await save(batch, [[0, [allocation(expense.id, "5")]]]);
          assert.equal(
            (await api.transactions.getTransaction(expense.id))
              .statementMatching.status,
            "PARTIAL",
          );
          let list = await api.transactions.listTransactions(
            new URLSearchParams({
              activity: "expenses",
              statement: "unmatched",
            }),
          );
          assert.ok(list.transactions.some((item) => item.id === expense.id));
          batch = await save(
            batch,
            [1, 2, 3, 4].map((i) => [i, [allocation(expense.id, "5")]]),
          );
          assert.equal(
            (await api.transactions.getTransaction(expense.id))
              .statementMatching.status,
            "MATCHED",
          );
          const count = await db.financialMatchEvent.count({
            where: { match: { transactionId: expense.id, kind: "STATEMENT" } },
          });
          batch = await save(batch, [[0, [allocation(expense.id, "5")]]]);
          assert.equal(
            await db.financialMatchEvent.count({
              where: {
                match: { transactionId: expense.id, kind: "STATEMENT" },
              },
            }),
            count,
          );
          list = await api.transactions.listTransactions(
            new URLSearchParams({
              activity: "expenses",
              statement: "unmatched",
            }),
          );
          assert.ok(!list.transactions.some((item) => item.id === expense.id));
          const newer = await statement(["-5"]);
          assert.ok(
            !newer.rows[0].candidates.some((item) => item.id === expense.id),
          );
          await assert.rejects(
            save(newer, [[0, [allocation(expense.id, "5")]]]),
            /exceed/i,
          );
          batch = await save(batch, [[0, []]]);
          assert.equal(
            (await api.transactions.getTransaction(expense.id))
              .statementMatching.status,
            "PARTIAL",
          );
          assert.ok(
            (
              await api.statements.getStatement(newer.id)
            ).rows[0].candidates.some((item) => item.id === expense.id),
          );
          await assert.rejects(
            api.transactions.deleteTransaction(expense.id),
            /import|unlink/i,
          );
        },
      );
      await t.test(
        "cross-import capacity, signed account/currency/owner checks, period edits and period ordering",
        async () => {
          const expense = await movement("EXPENSE", "-500");
          let first = await statement(["-400"]),
            second = await statement(["-400"]);
          first = await save(first, [[0, [allocation(expense.id, "400")]]]);
          await assert.rejects(
            save(second, [[0, [allocation(expense.id, "400")]]]),
            /exceed/i,
          );
          assert.equal(
            (await api.statements.getStatement(second.id)).status,
            "DRAFT",
          );
          let remainder = await statement(["-100"]);
          remainder = await save(remainder, [
            [0, [allocation(expense.id, "100")]],
          ]);
          const fullyMatched = await api.transactions.getTransaction(
            expense.id,
          );
          assert.equal(fullyMatched.statementMatching.status, "MATCHED");
          assert.equal(fullyMatched.statementMatches.length, 2);
          const other = await movement("EXPENSE", "-400", savings.id),
            positive = await movement("INCOME", "400");
          await assert.rejects(
            save(second, [[0, [allocation(other.id, "400")]]]),
            /owned|account/i,
          );
          await assert.rejects(
            save(second, [[0, [allocation(positive.id, "400")]]]),
            /direction/i,
          );
          const foreign = await db.user.create({
              data: { name: "Allocation foreign" },
            }),
            foreignAccount = await account("CAD", foreign.id),
            foreignRecord = await movement(
              "EXPENSE",
              "-400",
              foreignAccount.id,
              foreign.id,
            );
          await assert.rejects(
            save(second, [[0, [allocation(foreignRecord.id, "400")]]]),
            /owned/i,
          );
          const usd = await account("USD"),
            foreignCurrency = await movement(
              "EXPENSE",
              "-400",
              usd.id,
              1,
              "USD",
            );
          await assert.rejects(
            save(second, [[0, [allocation(foreignCurrency.id, "400")]]]),
            /owned/i,
          );
          const edited = await api.statements.updateStatement(first.id, {
            expectedRevision: first.revision,
            periodStart: "2026-10-01",
            periodEnd: "2026-12-31",
          });
          assert.equal(edited.periodEnd, "2026-12-31");
          await assert.rejects(
            api.statements.updateStatement(edited.id, {
              expectedRevision: edited.revision,
              periodStart: "2026-11-06",
              periodEnd: "2026-11-30",
            }),
            /include row/i,
          );
          assert.equal(
            (await api.statements.listStatements(new URLSearchParams()))
              .batches[0].id,
            first.id,
          );
        },
      );
      await t.test(
        "concurrent 400 allocations cannot overmatch a 500 expense",
        async () => {
          const expense = await movement("EXPENSE", "-500"),
            a = await statement(["-400"]),
            b = await statement(["-400"]);
          const result = await Promise.allSettled([
            save(a, [[0, [allocation(expense.id, "400")]]]),
            save(b, [[0, [allocation(expense.id, "400")]]]),
          ]);
          assert.equal(
            result.filter((item) => item.status === "fulfilled").length,
            1,
          );
          const used = await db.financialMatch.aggregate({
            where: {
              kind: "STATEMENT",
              status: "CONFIRMED",
              transactionId: expense.id,
            },
            _sum: { amount: true },
          });
          assert.equal(used._sum.amount.toFixed(4), "400.0000");
        },
      );
      await t.test(
        "database rejects bypassed aggregate and incomplete-row allocations at commit",
        async () => {
          const expense = await movement("EXPENSE", "-500"),
            a = await statement(["-400"]),
            b = await statement(["-400"]);
          await save(a, [[0, [allocation(expense.id, "400")]]]);
          const raw = (entry, amount) =>
            db.financialMatch.create({
              data: {
                userId: 1,
                kind: "STATEMENT",
                pairKey: `STATEMENT:${entry.id}:${expense.id}`,
                importEntryId: entry.id,
                transactionId: expense.id,
                amount,
                currency: "CAD",
                status: "CONFIRMED",
                sourceSnapshot: {},
              },
            });
          await assert.rejects(raw(b.rows[0], "400"), /exceed/i);
          await assert.rejects(raw(b.rows[0], "50"), /fully allocated/i);
        },
      );
    } finally {
      process.env.FINANCE_UPLOAD_DIR = previous ?? "";
      await db.$disconnect();
      await rm(root, { recursive: true, force: true });
    }
  },
);
