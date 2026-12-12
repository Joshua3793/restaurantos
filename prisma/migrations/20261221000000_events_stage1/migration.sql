-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "revenueCenterId" TEXT NOT NULL,
    "eventDate" TIMESTAMP(3) NOT NULL,
    "arriveMinutes" INTEGER,
    "place" TEXT,
    "serviceStyle" TEXT,
    "expectedGuests" INTEGER NOT NULL DEFAULT 0,
    "confirmedGuests" INTEGER,
    "finalCountDue" TIMESTAMP(3),
    "spareCovers" INTEGER NOT NULL DEFAULT 2,
    "pricePerGuest" DECIMAL(65,30),
    "contactName" TEXT,
    "contactPhone" TEXT,
    "createdByName" TEXT NOT NULL,
    "copiedFromId" TEXT,
    "actualGuests" INTEGER,
    "leftoverNote" TEXT,
    "changeNote" TEXT,
    "wrappedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventCourse" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timeMinutes" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EventCourse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventDish" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "recipeId" TEXT,
    "customCostEach" DECIMAL(65,30),
    "dietId" TEXT,
    "perGuest" DECIMAL(65,30) NOT NULL DEFAULT 1,
    "qtyOverride" DECIMAL(65,30),
    "unitLabel" TEXT NOT NULL DEFAULT 'portions',

    CONSTRAINT "EventDish_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventDiet" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "allergenKey" TEXT,
    "count" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EventDiet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Event_revenueCenterId_eventDate_idx" ON "Event"("revenueCenterId", "eventDate");

-- CreateIndex
CREATE INDEX "EventCourse_eventId_idx" ON "EventCourse"("eventId");

-- CreateIndex
CREATE INDEX "EventDish_eventId_idx" ON "EventDish"("eventId");

-- CreateIndex
CREATE INDEX "EventDiet_eventId_idx" ON "EventDiet"("eventId");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventCourse" ADD CONSTRAINT "EventCourse_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventDish" ADD CONSTRAINT "EventDish_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventDish" ADD CONSTRAINT "EventDish_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "EventCourse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventDish" ADD CONSTRAINT "EventDish_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventDish" ADD CONSTRAINT "EventDish_dietId_fkey" FOREIGN KEY ("dietId") REFERENCES "EventDiet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventDiet" ADD CONSTRAINT "EventDiet_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

