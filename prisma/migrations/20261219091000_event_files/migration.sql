CREATE TABLE "EventFile" (
  "id" SERIAL PRIMARY KEY,
  "eventId" INTEGER NOT NULL REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" VARCHAR(200) NOT NULL,
  "mimeType" TEXT NOT NULL,
  "content" BYTEA NOT NULL,
  "contentHash" VARCHAR(64) NOT NULL
);
CREATE UNIQUE INDEX "EventFile_eventId_contentHash_key" ON "EventFile"("eventId", "contentHash");
