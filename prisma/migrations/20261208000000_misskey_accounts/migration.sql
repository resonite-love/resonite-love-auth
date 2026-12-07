ALTER TABLE "User" ADD COLUMN "displayName" TEXT;
CREATE TABLE "MisskeyAccount" (
    "id" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "MisskeyAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MisskeyAccount_origin_externalUserId_key" ON "MisskeyAccount"("origin", "externalUserId");
CREATE UNIQUE INDEX "MisskeyAccount_userId_origin_key" ON "MisskeyAccount"("userId", "origin");
ALTER TABLE "MisskeyAccount" ADD CONSTRAINT "MisskeyAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
INSERT INTO "MisskeyAccount" ("id", "origin", "externalUserId", "username", "userId")
SELECT "id" || ':resonite', 'https://misskey.resonite.love', "misskeyId", '', "id" FROM "User" WHERE "misskeyId" IS NOT NULL;
