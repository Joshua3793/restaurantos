-- Closing notes get a "Got it": who read which note, and when. One new table,
-- nothing existing is changed.

-- CreateTable
CREATE TABLE "HandoverAck" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HandoverAck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HandoverAck_kind_sourceId_idx" ON "HandoverAck"("kind", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverAck_kind_sourceId_userId_key" ON "HandoverAck"("kind", "sourceId", "userId");
