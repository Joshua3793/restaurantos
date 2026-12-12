-- CreateTable
CREATE TABLE "EventShopItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "inventoryItemId" TEXT,
    "customName" TEXT,
    "qtyOverride" DECIMAL(65,30),
    "qtyText" TEXT,
    "status" TEXT NOT NULL DEFAULT 'TO_BUY',
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "statusByName" TEXT,
    "statusAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventShopItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventShopItem_eventId_idx" ON "EventShopItem"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "EventShopItem_eventId_inventoryItemId_key" ON "EventShopItem"("eventId", "inventoryItemId");

-- AddForeignKey
ALTER TABLE "EventShopItem" ADD CONSTRAINT "EventShopItem_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventShopItem" ADD CONSTRAINT "EventShopItem_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

