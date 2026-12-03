import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { syncPrepToInventory } from '@/lib/recipeCosts'
import { tombstonedRows, TOMBSTONE_EDIT_ERROR } from '@/lib/item-merge-rows'
import { invalidatesTheoretical } from '@/lib/theoretical-cache'
import { requireSession, AuthError } from '@/lib/auth'
import { splitBulkDelete } from '@/lib/inventory-bulk-delete'

// Mutating handlers must never be statically prerendered.
export const dynamic = 'force-dynamic'

async function handlePOST(req: NextRequest) {
  // Item edits are MANAGER+ (src/lib/inventory-redact.ts canEditItems).
  try { await requireSession('MANAGER') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  try {
    const { ids, action, value } = await req.json()

    // Merge tombstones are excluded from every bulk action — activate would make
    // one un-undoable AND un-mergeable, delete would destroy the row an undo
    // restores onto. One tombstone in the selection refuses the whole call
    // rather than silently skipping it: a partial bulk is worse than none.
    if (Array.isArray(ids) && ids.length > 0) {
      const merged = await prisma.inventoryItem.findMany({
        where: { id: { in: ids }, mergedIntoId: { not: null } },
        select: { id: true, mergedIntoId: true, itemName: true },
      })
      const blocked = tombstonedRows(merged)
      if (blocked.length) {
        const names = merged.map(m => m.itemName).join(', ')
        return NextResponse.json(
          { error: `${TOMBSTONE_EDIT_ERROR} (${names})`, blocked: true, blockedIds: blocked },
          { status: 409 },
        )
      }
    }

    switch (action) {
      case 'activate':
        await prisma.inventoryItem.updateMany({ where: { id: { in: ids } }, data: { isActive: true } })
        break
      case 'deactivate':
        await prisma.inventoryItem.updateMany({ where: { id: { in: ids } }, data: { isActive: false } })
        break
      case 'setStorageArea': {
        // Only items actually changing area are written, and they lose their
        // shelf position (it belongs to the old area's walk order). Items
        // already in that area keep theirs. SQL `<>` skips NULLs, so an item
        // with no area is matched explicitly.
        const area: string | null = value || null
        await prisma.inventoryItem.updateMany({
          where: {
            id: { in: ids },
            ...(area
              ? { OR: [{ storageAreaId: null }, { storageAreaId: { not: area } }] }
              : { storageAreaId: { not: null } }),
          },
          data: { storageAreaId: area, shelfOrder: null },
        })
        break
      }
      case 'setCategory':
        await prisma.inventoryItem.updateMany({ where: { id: { in: ids } }, data: { category: value } })
        break
      case 'assignAllergens': {
        const { allergens: newAllergens, mode } = value as { allergens: string[]; mode: 'add' | 'replace' }
        if (mode === 'replace') {
          await prisma.inventoryItem.updateMany({ where: { id: { in: ids } }, data: { allergens: newAllergens } })
        } else {
          const items = await prisma.inventoryItem.findMany({
            where: { id: { in: ids } },
            select: { id: true, allergens: true },
          })
          await Promise.all(items.map(item => {
            const merged = Array.from(new Set([...item.allergens, ...newAllergens]))
            return prisma.inventoryItem.update({ where: { id: item.id }, data: { allergens: merged } })
          }))
        }
        const affectedRecipes = await prisma.recipe.findMany({
          where: {
            type: 'PREP',
            inventoryItemId: { not: null },
            ingredients: { some: { inventoryItemId: { in: ids } } },
          },
          select: { id: true },
        })
        await Promise.all(affectedRecipes.map(r => syncPrepToInventory(r.id)))
        break
      }
      case 'delete': {
        // Same rule as deleting one item (DELETE /api/inventory/[id]): an item
        // with any history — recipes, invoices, counts, wastage, transfers, prep,
        // by-products — is never erased, because that history feeds past food
        // cost. Those are switched off instead; only items nothing points at are
        // really deleted. (Before 2026-12-02 bulk delete erased the history.)
        const idList: string[] = Array.isArray(ids) ? ids : []
        const where = { inventoryItemId: { in: idList } }
        const [ri, rec, inv, cl, snap, wl, st, pi, bp] = await Promise.all([
          prisma.recipeIngredient.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.recipe.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.invoiceLineItem.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.countLine.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.inventorySnapshot.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.wastageLog.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.stockTransfer.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
          prisma.prepItem.findMany({ where: { linkedInventoryItemId: { in: idList } }, select: { linkedInventoryItemId: true }, distinct: ['linkedInventoryItemId'] }),
          prisma.recipeByproduct.findMany({ where, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
        ])
        const used = new Set<string>()
        for (const rows of [ri, rec, inv, cl, snap, wl, st, bp]) {
          for (const r of rows as { inventoryItemId: string | null }[]) if (r.inventoryItemId) used.add(r.inventoryItemId)
        }
        for (const r of pi) if (r.linkedInventoryItemId) used.add(r.linkedInventoryItemId)
        const { keep, erase } = splitBulkDelete(idList, used)

        await prisma.$transaction([
          ...(keep.length ? [prisma.inventoryItem.updateMany({ where: { id: { in: keep } }, data: { isActive: false } })] : []),
          ...(erase.length ? [
            // Metadata-only links, as in the single delete. StockAllocation,
            // supplier boxes and supplier wordings cascade.
            prisma.invoiceMatchRule.deleteMany({ where: { inventoryItemId: { in: erase } } }),
            prisma.priceAlert.deleteMany({ where: { inventoryItemId: { in: erase } } }),
            prisma.invoiceScanItem.updateMany({ where: { matchedItemId: { in: erase } }, data: { matchedItemId: null } }),
            prisma.inventoryItem.deleteMany({ where: { id: { in: erase } } }),
          ] : []),
        ])
        return NextResponse.json({ success: true, affected: idList.length, deleted: erase.length, deactivated: keep.length })
      }
      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    }

    return NextResponse.json({ success: true, affected: ids.length })
  } catch (err) {
    console.error('[bulk] error:', err)
    return NextResponse.json({ error: 'That change didn’t save. Try again.' }, { status: 500 })
  }
}

// Stock-moving writes drop the cached theoretical-stock map (inventory list, cost chrome).
export const POST = invalidatesTheoretical(handlePOST)
