import { randomUUID } from "node:crypto";

export async function seedPhaseSix(db, userId) {
  const tag = randomUUID().slice(0, 8);
  const account = (name, currency) => db.financialAccount.create({
    data: { userId, name, normalizedName: name.toLowerCase(), currency, type: "CHEQUING" },
  });
  const cad = await account(`Cedar chequing ${tag}`, "CAD");
  const savings = await account(`Cedar savings ${tag}`, "CAD");
  const usd = await account(`Cedar USD ${tag}`, "USD");
  const category = (name) => db.financeCategory.create({
    data: { userId, name, normalizedName: name.toLowerCase(), type: "EXPENSE" },
  });
  const grocery = await category(`Cedar groceries ${tag}`);
  const travel = await category(`Cedar travel ${tag}`);
  const transfer = await db.financialTransfer.create({ data: { userId } });
  const ledger = (description, type, amount, date, extra = {}) => db.financialTransaction.create({
    data: { userId, accountId: cad.id, description, type, amount, occurredOn: new Date(date), currency: "CAD", ...extra },
  });
  const expense = await ledger("Cedar weekend groceries", "EXPENSE", "-120.1250", "2026-01-01", { categoryId: grocery.id, notes: "Fixture note excluded from model" });
  await ledger("Cedar transit", "EXPENSE", "-20", "2026-01-31", { categoryId: travel.id });
  const refund = await ledger("Cedar grocery repayment", "REFUND", "15", "2026-01-30", { categoryId: grocery.id });
  await ledger("Cedar paycheck", "INCOME", "1000", "2026-01-15");
  await ledger("Cedar savings debit", "TRANSFER", "-100", "2026-01-25", { transferId: transfer.id });
  await ledger("Cedar savings credit", "TRANSFER", "100", "2026-01-25", { transferId: transfer.id, accountId: savings.id });
  await ledger("Cedar US groceries", "EXPENSE", "-300", "2026-01-13", { categoryId: grocery.id, accountId: usd.id, currency: "USD" });
  await ledger("Cedar prior groceries", "EXPENSE", "-7", "2025-12-31", { categoryId: grocery.id });
  await ledger("Cedar next groceries", "EXPENSE", "-9", "2026-02-01", { categoryId: grocery.id });
  const contact = await db.workContact.create({ data: { userId, name: `Cedar refund ${tag}` } });
  const plan = await db.financialReimbursementPlan.create({
    data: { userId, expenseId: expense.id, person: contact.name, contactId: contact.id, expectedAmount: "25" },
  });
  await db.financialReimbursement.create({ data: { userId, expenseId: expense.id, paymentId: refund.id, planId: plan.id, amount: "15" } });
  const activity = await db.activity.create({ data: { activity: `Cedar reading ${tag}` } });
  const words = await db.category.create({ data: { userId, name: `Cedar vocabulary ${tag}`, normalizedName: `cedar vocabulary ${tag}`, kind: "OTHER" } });
  const vocab = await db.vocabulary.create({
    data: { userId, categoryId: words.id, english: "library", japanese: "図書館", hiragana: "としょかん", readings: ["としょかん"] },
  });
  await db.activityVocab.create({ data: { userId, activityId: activity.id, vocabId: vocab.id, status: "WEAK" } });
  const practice = await db.practice.create({
    data: { userId, activityId: activity.id, date: new Date("2026-02-01T04:59:00Z"), wordCount: 2,
      perfectCount: 0, goodCount: 1, weakCount: 1, durationSeconds: 45, words: [{ vocabId: vocab.id }, { vocabId: vocab.id }] },
  });
  const later = await db.practice.create({
    data: { userId, activityId: activity.id, date: new Date("2026-02-01T05:00:00Z"), wordCount: 1, perfectCount: 1, goodCount: 0, weakCount: 0 },
  });
  const note = await db.notepadNote.create({
    data: { userId, creationKey: randomUUID(), body: "Cedar VPN notes\n\nThe fixture VPN reconnects after a DNS refresh." },
  });
  const folder = await db.knowledgeFolder.create({ data: { userId, name: `Cedar docs ${tag}`, normalizedName: `cedar docs ${tag}` } });
  const article = await db.knowledgeArticle.create({
    data: { userId, folderId: folder.id, title: "Cedar VPN procedure",
      body: "# Diagnosis\n\nInspect the DNS resolver.\n\n# Recovery\n\nReconnect the fixture VPN." },
  });
  const task = await db.todo.create({ data: { userId, title: "Cedar file fixture" } });
  const file = await db.workAttachment.create({
    data: { userId, todoId: task.id, originalName: "cedar-report.pdf", mimeType: "application/pdf",
      byteSize: 512, contentHash: "c".repeat(64), storageKey: `synthetic-${tag}` },
  });
  async function cleanup() {
    await db.workAttachment.delete({ where: { id: file.id } });
    await db.todo.delete({ where: { id: task.id } });
    await db.knowledgeArticleRevision.deleteMany({ where: { userId, articleId: article.id } });
    await db.knowledgeArticle.delete({ where: { id: article.id } });
    await db.knowledgeFolder.delete({ where: { id: folder.id } });
    await db.notepadNote.delete({ where: { id: note.id } });
    await db.practice.deleteMany({ where: { id: { in: [practice.id, later.id] } } });
    await db.vocabulary.deleteMany({ where: { userId, categoryId: words.id } });
    await db.category.delete({ where: { id: words.id } });
    await db.activity.delete({ where: { id: activity.id } });
    await db.financialReimbursement.deleteMany({ where: { userId, planId: plan.id } });
    await db.financialReimbursementPlan.delete({ where: { id: plan.id } });
    await db.financialTransaction.deleteMany({ where: { userId, accountId: { in: [cad.id, savings.id, usd.id] } } });
    await db.financialTransfer.delete({ where: { id: transfer.id } });
    await db.financialAccount.deleteMany({ where: { id: { in: [cad.id, savings.id, usd.id] } } });
    await db.financeCategory.deleteMany({ where: { id: { in: [grocery.id, travel.id] } } });
    await db.workContact.delete({ where: { id: contact.id } });
  }
  return { cad, savings, usd, grocery, travel, expense, note, folder, article, vocab, words, task, file, cleanup };
}
