-- Food Safety Stage 8: documents.
-- Additive only: one new type and six new tables. No existing table, row or
-- column is changed.

-- CreateEnum
CREATE TYPE "FsDocKind" AS ENUM ('FOOD_SAFETY_PLAN', 'SANITATION_PLAN', 'SOP', 'PERMIT', 'CERTIFICATE', 'SDS');

-- CreateTable
CREATE TABLE "FsDocument" (
    "id" TEXT NOT NULL,
    "kind" "FsDocKind" NOT NULL,
    "title" TEXT NOT NULL,
    "number" TEXT,
    "issuer" TEXT,
    "cookId" TEXT,
    "certType" TEXT,
    "reviewMonths" INTEGER,
    "needsSignature" BOOLEAN NOT NULL DEFAULT false,
    "ownerName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdByName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "archivedByName" TEXT,
    "archiveReason" TEXT,

    CONSTRAINT "FsDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FsDocumentVersion" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "pageCount" INTEGER,
    "body" TEXT,
    "effectiveOn" TEXT NOT NULL,
    "expiresOn" TEXT,
    "changeNotes" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedById" TEXT,
    "uploadedByName" TEXT,

    CONSTRAINT "FsDocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FsAcknowledgement" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "cookId" TEXT NOT NULL,
    "cookName" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byUserId" TEXT,
    "byUserName" TEXT,

    CONSTRAINT "FsAcknowledgement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FsDocumentReview" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" TEXT,
    "byName" TEXT,
    "note" TEXT,

    CONSTRAINT "FsDocumentReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FsDocumentEdit" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "versionId" TEXT,
    "field" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT NOT NULL,
    "byId" TEXT,
    "byName" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FsDocumentEdit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FsInspectionSession" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedById" TEXT,
    "startedByName" TEXT,
    "endedAt" TIMESTAMP(3),
    "endedByName" TEXT,

    CONSTRAINT "FsInspectionSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FsDocument_kind_idx" ON "FsDocument"("kind");
CREATE INDEX "FsDocument_cookId_idx" ON "FsDocument"("cookId");
CREATE UNIQUE INDEX "FsDocumentVersion_documentId_versionNo_key" ON "FsDocumentVersion"("documentId", "versionNo");
CREATE UNIQUE INDEX "FsAcknowledgement_versionId_cookId_key" ON "FsAcknowledgement"("versionId", "cookId");
CREATE INDEX "FsDocumentEdit_documentId_idx" ON "FsDocumentEdit"("documentId");
CREATE UNIQUE INDEX "FsInspectionSession_tokenHash_key" ON "FsInspectionSession"("tokenHash");

-- AddForeignKey
ALTER TABLE "FsDocumentVersion" ADD CONSTRAINT "FsDocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "FsDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FsAcknowledgement" ADD CONSTRAINT "FsAcknowledgement_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "FsDocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FsDocumentReview" ADD CONSTRAINT "FsDocumentReview_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "FsDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FsDocumentEdit" ADD CONSTRAINT "FsDocumentEdit_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "FsDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
