CREATE TABLE "NotepadNote" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "creationKey" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    CONSTRAINT "NotepadNote_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NotepadNote_body_check" CHECK (
        ("deletedAt" IS NULL AND length(btrim("body")) BETWEEN 1 AND 10000)
        OR ("deletedAt" IS NOT NULL AND "body" = '')
    ),
    CONSTRAINT "NotepadNote_version_check" CHECK ("version" > 0)
);
CREATE UNIQUE INDEX "NotepadNote_userId_creationKey_key" ON "NotepadNote"("userId", "creationKey");
CREATE INDEX "NotepadNote_userId_deletedAt_updatedAt_id_idx" ON "NotepadNote"("userId", "deletedAt", "updatedAt", "id");
ALTER TABLE "NotepadNote" ADD CONSTRAINT "NotepadNote_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
