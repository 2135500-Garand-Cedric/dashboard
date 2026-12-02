import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "../../src/generated/prisma/index.js";
import { loadFinanceServices } from "./finance-services.mjs";
assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const db = new PrismaClient({ log: [] });
try {
  const api = loadFinanceServices(db);
  const bank = await db.financialAccount.create({
    data: {
      userId: 1,
      name: `Browser ${randomUUID()}`,
      normalizedName: randomUUID(),
      currency: "CAD",
      type: "CHEQUING",
    },
  });
  const other = await db.financialAccount.create({
    data: {
      userId: 1,
      name: randomUUID(),
      normalizedName: randomUUID(),
      currency: "CAD",
      type: "SAVINGS",
    },
  });
  const transfer = (
    await api.transactions.saveTransaction(
      api.transactionInput({
        type: "TRANSFER",
        date: "2026-11-05",
        description: "Browser savings transfer",
        amount: "400",
        accountId: bank.id,
        destinationAccountId: other.id,
        currency: "CAD",
        requestKey: randomUUID(),
      }),
    )
  ).transaction;
  const expense = await db.financialTransaction.create({
    data: {
      userId: 1,
      accountId: bank.id,
      occurredOn: new Date("2026-11-05"),
      type: "EXPENSE",
      amount: "-5",
      currency: "CAD",
      description: "Browser transfer fee",
    },
  });
  const buffer = Buffer.from(
    `date,ref #,description,amount\n2026-11-05,${randomUUID()},Browser split statement,-405\n`,
  );
  const parsed = api.csv.parseStatement(buffer, {
    delimiter: "AUTO",
    encoding: "AUTO",
    headerRow: 1,
  });
  const { batch } = await api.statements.createStatement(
    bank.id,
    parsed,
    {
      buffer,
      originalName: "Browser allocations.csv",
      mimeType: "text/csv",
      extension: "csv",
      contentHash: createHash("sha256").update(buffer).digest("hex"),
    },
    api.fixed.fixedStatementPeriod(
      { periodStart: "2026-11-01", periodEnd: "2026-11-30" },
      parsed,
    ),
  );
  const token = randomBytes(32).toString("base64url");
  await db.authSession.create({
    data: {
      userId: 1,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expires: new Date(Date.now() + 3600000),
    },
  });
  writeFileSync(
    "/tmp/statement-browser-fixture.json",
    JSON.stringify({
      token,
      batchId: batch.id,
      transferId: transfer.id,
      expenseId: expense.id,
      bankId: bank.id,
    }),
    { mode: 0o600 },
  );
} finally {
  await db.$disconnect();
}
