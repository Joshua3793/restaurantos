# Inventory item drawer — Round 2 (design, approved 2026-12-02)

Round 2 of the inventory audit (report: https://claude.ai/artifact/Jhs4oY9hBHntvNv8em5QYZ).
Approved by Joshua as sketched in chat ("Yes, build it").

## Why
The drawer hides what chefs ask for most — which recipes use an item, and its par — and
speaks in code words. Zero items have a par today (live, 2026-12-02), so the Low Stock
filter and the order list's "below par" are always empty. Par sits ~4 taps deep in the
per-kitchen panel.

## Goals
1. **New order (view mode, all sizes):** Stock + par → Price → Used in recipes → Suppliers → How it converts → Supplier wordings → History.
2. **Par for the kitchen you're in**, editable inline in the Stock block (LEAD+/canEdit), in the
   item's count unit. Writes `StockAllocation.parLevel` for `activeRc` through the existing
   `PATCH /api/stock-allocations` (reorderQty left as is). No kitchen picked → says "Pick a kitchen to set par".
3. **Used in recipes:** list from `recipeIngredients` (already in `GET /api/inventory/[id]`):
   recipe name, Prep/Menu, qty + unit, links to `/recipes?item=<recipeId>` (PREP) or `/menu?item=<recipeId>` (MENU)
   — builder checks which param each page reads. Visible to every role (no money).
4. **Price history:** each line says what the price is per ("$88.33 a case", from the
   invoice pack wording / unit), and the invoice number opens `/invoices?session=<sessionId>`
   (route adds `sessionId`).
5. **Plain words:** Dimension → "Measured by", Base unit / Pack chain → "How it's packed",
   Supplier boxes → "Suppliers", Main → "Main supplier", Pull → "Move stock", Expected now →
   "Should have now", Barcode tile hidden when it equals a supplier item code (show as "Supplier code").
6. **Make main confirm:** "Make Sysco the main supplier? Recipe costs will use its price ($X)." Failure shows an error.
7. **Unsaved edits warning:** in edit mode, closing (backdrop, X, Back) with changes asks "Discard your changes?".

## Non-goals
List page, filters, top cards (Round 3). No schema change. No per-item par outside kitchens.
Phone/computer split stays as is (phone keeps its At a glance block, which gains par).

## Approach
One sensible way: rework the existing drawer sections in place (`src/components/inventory/drawer/*`,
`InventoryItemDrawer.tsx`) — the data is already loaded; only par writes and the price-history
`sessionId` touch the server. A full rewrite was rejected (risk to tested edit/save rules).

## Left to the builder
Exact copy, styling, test coverage of pure helpers (labels, price-per text, recipe-link builder,
dirty-form check) in vitest.
