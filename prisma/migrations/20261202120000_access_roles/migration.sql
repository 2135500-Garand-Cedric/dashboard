-- Unknown legacy grants require review instead of silently changing access.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "UserPermission" WHERE capability NOT IN (
    'japanese.vocabulary.read', 'japanese.vocabulary.manage', 'japanese.practice',
    'japanese.statistics.read', 'japanese.history.read'
  )) THEN RAISE EXCEPTION 'Review unsupported legacy permissions before applying access roles'; END IF;
END $$;
CREATE TABLE "AccessRole" (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  "normalizedName" VARCHAR(80) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  active BOOLEAN NOT NULL DEFAULT true,
  "builtIn" BOOLEAN NOT NULL DEFAULT false,
  "creationKey" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "AccessRole_normalizedName_key" ON "AccessRole"("normalizedName");
CREATE UNIQUE INDEX "AccessRole_creationKey_key" ON "AccessRole"("creationKey");
CREATE TABLE "AccessRoleCapability" (
  "roleId" INTEGER NOT NULL REFERENCES "AccessRole"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  capability VARCHAR(60) NOT NULL,
  PRIMARY KEY ("roleId", capability)
);
INSERT INTO "AccessRole" (name,"normalizedName",description,"builtIn") VALUES
  ('Japanese learner', 'japanese learner', 'Vocabulary, practice, statistics, and history for your own Japanese workspace.', true),
  ('No access', 'no access', 'Account settings only. No module permissions.', true);
INSERT INTO "AccessRoleCapability" ("roleId", capability)
SELECT r.id, p FROM "AccessRole" r CROSS JOIN unnest(ARRAY[
  'japanese.vocabulary.read', 'japanese.vocabulary.manage', 'japanese.practice',
  'japanese.statistics.read', 'japanese.history.read'
]) p WHERE r."normalizedName" = 'japanese learner';
ALTER TABLE "User" ADD COLUMN "accessRoleId" INTEGER;
ALTER TABLE "User" ADD COLUMN "accessVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "UserInvitation" ADD COLUMN "accessRoleId" INTEGER;
DO $$ DECLARE item RECORD; grants TEXT[]; assigned INTEGER; BEGIN
  FOR item IN SELECT id FROM "User" WHERE role <> 'OWNER' ORDER BY id LOOP
    SELECT coalesce(array_agg(capability::TEXT ORDER BY capability), ARRAY[]::TEXT[]) INTO grants
      FROM "UserPermission" WHERE "userId" = item.id;
    SELECT r.id INTO assigned FROM "AccessRole" r
      WHERE (SELECT coalesce(array_agg(c.capability::TEXT ORDER BY c.capability), ARRAY[]::TEXT[])
        FROM "AccessRoleCapability" c WHERE c."roleId" = r.id) = grants LIMIT 1;
    IF assigned IS NULL THEN
      INSERT INTO "AccessRole" (name,"normalizedName",description)
      VALUES ('Migrated access ' || item.id, 'migrated access ' || item.id,
        'Preserves existing member permissions during the role migration.') RETURNING id INTO assigned;
      INSERT INTO "AccessRoleCapability" ("roleId",capability) SELECT assigned, unnest(grants);
    END IF;
    UPDATE "User" SET "accessRoleId" = assigned WHERE id = item.id;
  END LOOP;
END $$;
UPDATE "UserInvitation" SET "accessRoleId" = (SELECT id FROM "AccessRole" WHERE "normalizedName" = 'japanese learner');
ALTER TABLE "UserInvitation" ALTER COLUMN "accessRoleId" SET NOT NULL;
ALTER TABLE "User" ADD CONSTRAINT "User_accessRoleId_fkey" FOREIGN KEY ("accessRoleId") REFERENCES "AccessRole"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UserInvitation" ADD CONSTRAINT "UserInvitation_accessRoleId_fkey" FOREIGN KEY ("accessRoleId") REFERENCES "AccessRole"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_accessVersion_check" CHECK ("accessVersion" > 0);
ALTER TABLE "User" ADD CONSTRAINT "User_member_role_check" CHECK (role = 'OWNER' OR "accessRoleId" IS NOT NULL);
-- Backend fixtures/integrations that do not select a role get no module access.
-- This is intentionally NOT the Japanese learner role used by explicit invites.
CREATE FUNCTION default_access_role() RETURNS INTEGER LANGUAGE SQL STABLE AS $$
  SELECT id FROM "AccessRole" WHERE "builtIn" AND "normalizedName" = 'no access' AND active LIMIT 1
$$;
ALTER TABLE "User" ALTER COLUMN "accessRoleId" SET DEFAULT default_access_role();
