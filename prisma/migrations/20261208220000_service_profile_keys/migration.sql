CREATE TABLE "ServiceApiKey" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "prefix" VARCHAR(16) NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    CONSTRAINT "ServiceApiKey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServiceApiKey_tokenHash_key" ON "ServiceApiKey"("tokenHash");
CREATE INDEX "ServiceApiKey_createdAt_idx" ON "ServiceApiKey"("createdAt");
