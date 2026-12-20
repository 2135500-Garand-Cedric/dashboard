CREATE TABLE "FinanceNewsletter" (
  "id" SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "title" VARCHAR(200) NOT NULL,
  "issueDate" VARCHAR(10) NOT NULL,
  "originalName" VARCHAR(200) NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "contentHash" VARCHAR(64) NOT NULL,
  "storageKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "FinanceNewsletter_storageKey_key" ON "FinanceNewsletter"("storageKey");
CREATE UNIQUE INDEX "FinanceNewsletter_userId_contentHash_key" ON "FinanceNewsletter"("userId", "contentHash");
CREATE INDEX "FinanceNewsletter_userId_issueDate_id_idx" ON "FinanceNewsletter"("userId", "issueDate", "id");
