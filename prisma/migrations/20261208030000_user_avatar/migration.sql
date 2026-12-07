CREATE TABLE "UserAvatar" (
  "userId" TEXT NOT NULL,
  "dataUrl" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserAvatar_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "UserAvatar_dataUrl_size" CHECK (octet_length("dataUrl") <= 102400)
);

ALTER TABLE "UserAvatar" ADD CONSTRAINT "UserAvatar_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
