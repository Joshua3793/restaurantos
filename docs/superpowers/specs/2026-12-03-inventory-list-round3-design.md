# Inventory list — Round 3 (design, approved 2026-12-03)

Round 3 of the inventory audit (report https://claude.ai/artifact/Jhs4oY9hBHntvNv8em5QYZ).
Approved by Joshua in chat ("Yes, build it"); "Out of stock" meaning chosen by him:
**only what needs ordering**.

## Facts (live, 2026-12-02, Kitchen)
479 active items. "Out of stock" pill = 218: 213 were counted at 0 on the shelf, 5 ran out
since the Nov 30 count. "High value" = 336 (any item over 1¢/g). Low stock = 0 (no pars).
Stock value: strip $19,660 (theoretical, kitchen) vs cost-check drawer $19,750
(stockOnHand, all kitchens) vs Reports dashboard/analytics (stockOnHand + allocations).

## Rules (src/lib/inventory-pills.ts — shared by the page and the export)
- **Ran out** = counted above 0 at its last count in this scope (`countedQtyScoped > 0`) and now ≤ 0.
- **Out of stock** pill = ran out, or has a par and is at/below 0.
- **Low stock** = has a par and 0 < on hand < par (unchanged).
- **Needs ordering** (order list) = out of stock or low stock.
- **High value** = on-hand value ≥ $100 (theoretical × price).
- Counted at 0 with no par → grey "None on hand", no yellow row tint. Never counted → grey "Not counted".

## Changes
1. Filters + row status as above; yellow tint only for needs-ordering rows.
2. Search: names, any supplier's name, supplier item codes, barcode; client waits 250 ms after typing.
3. Top cards: skeleton until loaded; stock value is the scope total from the same source as the
   top strip (not the searched rows); Last counted value follows the kitchen picked.
4. One stock value: a shared server helper (theoretical × last cost, scoped like the strip) used by
   cost-chrome, spine-audit, Reports dashboard/analytics stock value, and the chat's stock value.
5. Order list loads the whole scope (no search/category filter), needs-ordering rows only.
6. Phone: switch an item off from the phone (MANAGER+); rows wrap names; drawer copy no longer says
   "Edit on a computer" where the phone can act.
7. A failed list load says so (with Try again), not "No items found".
8. Tidy: drop unused page code; item GET stops loading every invoice line (unused).

## Non-goals
No schema change. Count, drawer (Round 2) untouched beyond the copy line.
