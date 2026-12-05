-- CreateEnum
CREATE TYPE "LineState" AS ENUM ('PAR', 'BACKUP', 'PREP', 'URGENT');

-- CreateEnum
CREATE TYPE "LineAskStatus" AS ENUM ('PENDING', 'ADDED', 'DECLINED');

-- CreateTable
CREATE TABLE "LineGroup" (
    "id" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LineItem" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prepItemId" TEXT,
    "inventoryItemId" TEXT,
    "container" TEXT,
    "par" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LineCheck" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "lineItemId" TEXT,
    "groupName" TEXT NOT NULL,
    "groupOrder" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "prepItemId" TEXT,
    "container" TEXT,
    "par" TEXT,
    "sortOrder" INTEGER NOT NULL,
    "state" "LineState",
    "markedById" TEXT,
    "markedByName" TEXT,
    "markedAt" TIMESTAMP(3),
    "doneById" TEXT,
    "doneByName" TEXT,
    "doneAt" TIMESTAMP(3),
    "askStatus" "LineAskStatus",
    "askById" TEXT,
    "askByName" TEXT,
    "askAt" TIMESTAMP(3),
    "askNote" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LineGroup_stationId_isActive_idx" ON "LineGroup"("stationId", "isActive");

-- CreateIndex
CREATE INDEX "LineItem_groupId_isActive_idx" ON "LineItem"("groupId", "isActive");

-- CreateIndex
CREATE INDEX "LineCheck_runId_idx" ON "LineCheck"("runId");

-- CreateIndex
CREATE INDEX "LineCheck_askStatus_idx" ON "LineCheck"("askStatus");

-- CreateIndex
CREATE UNIQUE INDEX "LineCheck_runId_lineItemId_key" ON "LineCheck"("runId", "lineItemId");

-- AddForeignKey
ALTER TABLE "LineGroup" ADD CONSTRAINT "LineGroup_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "ChecklistStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineItem" ADD CONSTRAINT "LineItem_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "LineGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineCheck" ADD CONSTRAINT "LineCheck_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ChecklistRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

