BEGIN;

ALTER TABLE "AssistantPolicy" ADD COLUMN "semanticEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "AssistantSearchDocument" (
  "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sourceType" VARCHAR(24) NOT NULL,
  "sourceId" INTEGER NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 1,
  "indexedGeneration" INTEGER NOT NULL DEFAULT 0,
  "title" TEXT NOT NULL DEFAULT '',
  "taskId" INTEGER,
  "projectId" INTEGER,
  "indexedAt" TIMESTAMPTZ(3),
  "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retryAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "failures" INTEGER NOT NULL DEFAULT 0,
  "available" BOOLEAN NOT NULL DEFAULT false,
  "clipped" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("userId", "sourceType", "sourceId")
);
CREATE INDEX "AssistantSearchDocument_userId_retryAt_idx" ON "AssistantSearchDocument" ("userId", "retryAt");
CREATE INDEX "AssistantSearchDocument_userId_projectId_idx" ON "AssistantSearchDocument" ("userId", "projectId");
CREATE INDEX "AssistantSearchDocument_userId_taskId_idx" ON "AssistantSearchDocument" ("userId", "taskId");

CREATE TABLE "AssistantSearchChunk" (
  "userId" INTEGER NOT NULL,
  "sourceType" VARCHAR(24) NOT NULL,
  "sourceId" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  "heading" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "terms" TEXT NOT NULL,
  "contentHash" CHAR(64) NOT NULL,
  "embeddingConfig" VARCHAR(64),
  "embedding" REAL[] NOT NULL DEFAULT ARRAY[]::REAL[],
  PRIMARY KEY ("userId", "sourceType", "sourceId", "position"),
  CONSTRAINT "AssistantSearchChunk_userId_sourceType_sourceId_fkey"
    FOREIGN KEY ("userId", "sourceType", "sourceId")
    REFERENCES "AssistantSearchDocument" ("userId", "sourceType", "sourceId") ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK (("embeddingConfig" IS NULL AND cardinality("embedding") = 0)
      OR ("embeddingConfig" IS NOT NULL AND cardinality("embedding") = 512))
);
CREATE INDEX "AssistantSearchChunk_terms_gin" ON "AssistantSearchChunk" USING GIN (to_tsvector('simple', "terms"));

CREATE FUNCTION assistant_search_enqueue(owner_id integer, source_type text, source_id integer)
RETURNS void LANGUAGE sql SET search_path FROM CURRENT AS $$
  INSERT INTO "AssistantSearchDocument" ("userId", "sourceType", "sourceId")
  VALUES (owner_id, source_type, source_id)
  ON CONFLICT ("userId", "sourceType", "sourceId") DO UPDATE
  SET "generation" = "AssistantSearchDocument"."generation" + 1,
      "changedAt" = now(), "retryAt" = now(), "failures" = 0;
$$;

CREATE FUNCTION assistant_search_source_change() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  old_type text;
  new_type text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_type := TG_ARGV[0];
    IF old_type = 'note' THEN
      old_type := CASE WHEN OLD."todoId" IS NOT NULL THEN 'task-note' ELSE 'project-note' END;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_type := TG_ARGV[0];
    IF new_type = 'note' THEN
      new_type := CASE WHEN NEW."todoId" IS NOT NULL THEN 'task-note' ELSE 'project-note' END;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (old_type <> new_type OR OLD."userId" <> NEW."userId")) THEN
    DELETE FROM "AssistantSearchDocument"
    WHERE "userId" = OLD."userId" AND "sourceType" = old_type AND "sourceId" = OLD.id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM assistant_search_enqueue(NEW."userId", new_type, NEW.id);
  END IF;

  IF TG_OP = 'UPDATE' AND new_type = 'task' THEN
    IF OLD."projectId" IS DISTINCT FROM NEW."projectId" OR OLD."archivedAt" IS DISTINCT FROM NEW."archivedAt" OR OLD.title IS DISTINCT FROM NEW.title THEN
      PERFORM assistant_search_enqueue(n."userId", 'task-note', n.id)
      FROM "WorkNote" n WHERE n."todoId" = NEW.id AND n."userId" = NEW."userId";
    END IF;
  ELSIF TG_OP = 'UPDATE' AND new_type = 'project' THEN
    IF OLD."archivedAt" IS DISTINCT FROM NEW."archivedAt" OR OLD.name IS DISTINCT FROM NEW.name THEN
      PERFORM assistant_search_enqueue(n."userId", 'project-note', n.id)
      FROM "WorkNote" n WHERE n."projectId" = NEW.id AND n."todoId" IS NULL AND n."userId" = NEW."userId";
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER assistant_search_task AFTER INSERT OR DELETE OR UPDATE OF title, description, "projectId", "archivedAt", "userId"
ON "Todo" FOR EACH ROW EXECUTE FUNCTION assistant_search_source_change('task');
CREATE TRIGGER assistant_search_project AFTER INSERT OR DELETE OR UPDATE OF name, objective, summary, "archivedAt", "userId"
ON "WorkProject" FOR EACH ROW EXECUTE FUNCTION assistant_search_source_change('project');
CREATE TRIGGER assistant_search_note AFTER INSERT OR DELETE OR UPDATE OF body, "removedAt", "todoId", "projectId", "userId"
ON "WorkNote" FOR EACH ROW EXECUTE FUNCTION assistant_search_source_change('note');
CREATE TRIGGER assistant_search_knowledge AFTER INSERT OR DELETE OR UPDATE OF title, summary, body, "archivedAt", "folderId", "userId"
ON "KnowledgeArticle" FOR EACH ROW EXECUTE FUNCTION assistant_search_source_change('knowledge');
CREATE TRIGGER assistant_search_notepad AFTER INSERT OR DELETE OR UPDATE OF body, "deletedAt", "userId"
ON "NotepadNote" FOR EACH ROW EXECUTE FUNCTION assistant_search_source_change('notepad');

CREATE FUNCTION assistant_search_folder_change() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF OLD."parentId" IS DISTINCT FROM NEW."parentId" OR OLD."archivedAt" IS DISTINCT FROM NEW."archivedAt" THEN
    PERFORM assistant_search_enqueue(a."userId", 'knowledge', a.id)
    FROM "KnowledgeArticle" a
    WHERE a."userId" = NEW."userId" AND a."folderId" IN (
      WITH RECURSIVE subtree AS (
        SELECT NEW.id AS id
        UNION
        SELECT f.id FROM "KnowledgeFolder" f JOIN subtree s ON f."parentId" = s.id WHERE f."userId" = NEW."userId"
      ) SELECT id FROM subtree
    );
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER assistant_search_folder AFTER UPDATE OF "parentId", "archivedAt"
ON "KnowledgeFolder" FOR EACH ROW EXECUTE FUNCTION assistant_search_folder_change();

-- Enqueue identities only. Indexing is a separate bounded operation.
INSERT INTO "AssistantSearchDocument" ("userId", "sourceType", "sourceId")
SELECT "userId", 'task', id FROM "Todo" WHERE "archivedAt" IS NULL
UNION ALL SELECT "userId", 'project', id FROM "WorkProject" WHERE "archivedAt" IS NULL
UNION ALL SELECT "userId", CASE WHEN "todoId" IS NOT NULL THEN 'task-note' ELSE 'project-note' END, id
  FROM "WorkNote" WHERE "removedAt" IS NULL AND ("todoId" IS NOT NULL OR "projectId" IS NOT NULL)
UNION ALL SELECT "userId", 'knowledge', id FROM "KnowledgeArticle" WHERE "archivedAt" IS NULL
UNION ALL SELECT "userId", 'notepad', id FROM "NotepadNote" WHERE "deletedAt" IS NULL
ON CONFLICT DO NOTHING;

COMMIT;
