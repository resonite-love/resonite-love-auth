CREATE TABLE "UserAlias" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "UserAlias_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "UserAlias_userId_idx" ON "UserAlias"("userId");
ALTER TABLE "UserAlias" ADD CONSTRAINT "UserAlias_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
