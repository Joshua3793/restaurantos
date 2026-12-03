# Inventory item drawer — Round 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorder the item drawer, add "Used in recipes", inline par for the active kitchen, price lines with unit + invoice link, plain words, a Make-main confirm and an unsaved-edits warning.

**Architecture:** Rework the existing drawer sections in place. Pure copy/derivation helpers go in `src/lib/drawer-copy.ts` (vitest). Server touch: price-history route adds `sessionId` + `rawUnit`. Par writes reuse `PATCH /api/stock-allocations`.

**Tech Stack:** Next.js 14, React client components, Tailwind flat tokens, vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-drawer-round2-design.md`

## Global Constraints
- No schema change. No new API route.
- Par is per kitchen (`StockAllocation.parLevel`, count units), for `activeRc` only; save is MANAGER+ (`canEdit`).
- Money stays hidden below LEAD (`seesMoney`); "Used in recipes" shows qty only, so every role sees it.
- Plain words: never show Dimension, Base unit, Pack chain, Supplier boxes, Main (alone), Pull, Expected now, RC.

## Review Focus
- An ingredient used twice in one recipe → one row for that recipe (Task 1 test).
- An inactive recipe → not listed (Task 1 test).
- Par field emptied → saves "no par" (null), not 0 (Task 3 test of `parInput`).
- Price line with an unknown unit → plain "$X", never "$X a undefined" (Task 1 test).
- Close with no edits made → no warning (Task 5 test of `formIsDirty`).

---

### Task 1: Copy helpers

**Files:** Modify `src/lib/drawer-copy.ts`; Test `src/lib/__tests__/drawer-round2.test.ts`

**Interfaces — Produces:**
- `pricePerText(row: { unitPrice: number; rawUnit?: string | null }): string` — cs/case → "$88.33 a case"; dz → "$9.85 a dozen"; ea/each/ct/pc → "$1.20 each"; kg/lb/g/l/ml → "$5.92 per lb"; else "$X".
- `usedInRecipes(ings: { qtyBase: number | string; unit: string; recipe: { id: string; name: string; type: string; isActive?: boolean } | null }[]): { recipeId: string; name: string; kind: 'Prep' | 'Menu'; amount: string; href: string }[]` — active only, one row per recipe (same unit summed; mixed units joined " + "), sorted by name; href `/recipes?item=<id>` (PREP) or `/menu?item=<id>` (MENU); amount trims to ≤3 decimals ("1 loaf" style: `${qty} ${unit}`).
- `makeMainQuestion(supplier: string, price: string): string` → `Make ${supplier} the main supplier? Recipe costs will use its price (${price}).`

- [ ] Tests: `pricePerText({unitPrice:88.33,rawUnit:'CS'})==='$88.33 a case'`; `'DZ'`→`'$9.85 a dozen'`; `'lb'`→`'$5.92 per lb'`; `null`→`'$4.00'`; `usedInRecipes` merges two rows of recipe A (100 g + 50 g → "150 g"), drops `isActive:false`, PREP href `/recipes?item=A`, MENU href `/menu?item=B`, sorted by name.
- [ ] Run `npx vitest run src/lib/__tests__/drawer-round2.test.ts` → FAIL; implement; → PASS. Commit.

### Task 2: Price history with unit and invoice link

**Files:** Modify `src/app/api/inventory/[id]/price-history/route.ts` (add `sessionId: s.session.id`, `rawUnit: s.rawUnit`), `src/components/inventory/drawer/types.ts` (`PriceHistoryRow` + `sessionId: string; rawUnit: string | null`), `src/components/inventory/drawer/HistorySection.tsx` (row = day · supplier · `pricePerText(h)` · invoice number as `<Link href={`/invoices?session=${h.sessionId}`}>`; title "Price paid" → "Price history").
- [ ] `npm run build` type-checks; commit.

### Task 3: Par for the kitchen you're in

**Files:** Create `src/components/inventory/drawer/ParField.tsx`; Modify `StockSection.tsx`, `AtAGlance.tsx`, `drawer-copy.ts` (+ test in Task 1 file)

**Interfaces — Produces:** `parInput(text: string): number | null | 'bad'` ('' → null, '4' → 4, '-1'/'abc' → 'bad'). `ParField({ itemId, unit, activeRc, canEdit })` — loads `/api/stock-allocations?itemId=`, shows "Par: N unit" (or "No par set") for `activeRc`; canEdit → number input + Save → `PATCH /api/stock-allocations { inventoryItemId, rcId, parLevel }`, error text shown on failure; no `activeRc` → "Pick a kitchen at the top to set par."
- [ ] Test `parInput` cases; implement; place ParField at the top of StockSection (under the on-hand tiles) and in AtAGlance under "On hand". Commit.

### Task 4: Used in recipes + new order + plain words

**Files:** Create `src/components/inventory/drawer/UsedInSection.tsx`; Modify `types.ts` (`InventoryItem.recipeIngredients?`), `InventoryItemDrawer.tsx`, `Header.tsx`, `StockSection.tsx`, `BoxesSection.tsx`, `BridgesSection.tsx`, `SupplierOffersSection.tsx`, `RcAllocationPanel.tsx`, `index.ts`.
- [ ] UsedInSection: CollapsibleSection name "usedin", title `Used in ${n} recipe(s)`; rows link (name · Prep/Menu pill · amount); none → "Not in any recipe yet."
- [ ] View order (sm+): Stock → Cost line → Used in → Suppliers → How it converts → Supplier wordings → History. Phone keeps AtAGlance first, then the same order.
- [ ] Words: tile "Dimension" → "Measured by" (Weight/Volume/Count, no base unit); "Pricing" tile → "Priced" ("by the case" / "per lb"); "Barcode" tile hidden when it equals any box's supplier code, else "Barcode"; "Supplier boxes" → "Suppliers"; "Main" badge → "Main supplier"; "Expected now" → "Should have now"; RcAllocationPanel "Pull" → "Move stock", "in RC"/"not in RC" → "in this kitchen"/"not here"; "Pick a revenue center" → "Pick a kitchen".
- [ ] `npm run build`; commit.

### Task 5: Make-main confirm + unsaved-edits warning

**Files:** Modify `SupplierOffersSection.tsx` (`setPrimary`: `confirm(makeMainQuestion(name, priceText))` first; on failed PATCH show `listError` "Could not change the main supplier. Try again." and reload), `types.ts` (`formIsDirty(a: EditForm, b: EditForm): boolean` — JSON of both with arrays as-is), `InventoryItemDrawer.tsx` (keep `editBaseline` set in openEdit; `requestClose()` = editMode && formIsDirty(baseline, editForm) ? confirm('Discard your changes?') : true; backdrop, X, Back (`useBackDismiss`) and Cancel go through it).
- [ ] Test `formIsDirty` (same → false; name changed → true; allergens reordered → true) in Task 1 test file; implement; commit.

### Task 6: Verify
- [ ] `npm test`, `npm run lint` (no new errors vs main), `npm run build` (routes stay ƒ).
- [ ] Browser (worktree preview, port 3131): Brioche drawer shows order, Used in N recipes links open the recipe, par saves and survives reopen, price line "a case" + invoice opens, Make main asks, Edit→type→X asks.
