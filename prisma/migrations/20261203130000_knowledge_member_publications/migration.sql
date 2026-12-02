CREATE TABLE "KnowledgePublication" (
 "id" SERIAL PRIMARY KEY,
 "articleId" INTEGER NOT NULL UNIQUE,
 "publisherId" INTEGER NOT NULL,
 "title" VARCHAR(300) NOT NULL,
 "summary" VARCHAR(1000) NOT NULL,
 "body" TEXT NOT NULL,
 "type" VARCHAR(30) NOT NULL,
 "sourceRevision" INTEGER NOT NULL,
 "active" BOOLEAN NOT NULL DEFAULT true,
 "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT "KnowledgePublication_owner" CHECK ("publisherId"=1),
 CONSTRAINT "KnowledgePublication_article_fkey" FOREIGN KEY("articleId","publisherId") REFERENCES "KnowledgeArticle"("id","userId") ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX "KnowledgePublication_active_publishedAt_idx" ON "KnowledgePublication"("active","publishedAt");
