# Station line check — design

Date: 2026-12-05 · Owner: Joshua · Design board: https://claude.ai/artifact/Avp1Czq2bxULVPg8MXAwoC

## Problem

Cooks have opening/closing checklists per station (`ChecklistStation`, `/checklist`), but nothing lists the
*food* a station holds and its state. The chef finds out what the line needs for tomorrow by walking it.
The Prep page is kept for real recipe production and stays that way.

## What we build

A per-station **line list** (every item the station holds, by group) that the cook checks at **closing** and
works from at **opening**, plus a chef review of what the line asks to have made.

### Names (decided 2026-12-05)
- The Prep page is called **Production** in the menu, tab bar and its own header. Address stays `/prep`.
- The Checklist page is called **Station** in the menu, tab bar and its own header. Address stays `/checklist`.
- Inside a station, each phase has two tabs: **Prep** (the line list) and **Checklist** (the existing jobs).

### The four states
| State | Shown as | Meaning | Who acts |
|---|---|---|---|
| `PAR` | Par | Enough on the line | nobody |
| `BACKUP` | Backup | Low; the walk-in has more | the cook, before service |
| `PREP` | Prep | Low; the walk-in is out | the chef approves → Production |
| `URGENT` | 911 | None on the line, needed for service | chef alerted now |

- **Recipe items** (linked to a `PrepItem`) can take all four. **Used-as-is items** (herbs, seeds, salt — no
  `PrepItem`) take only Par, Backup, 911. Used-as-is items never reach Production.

### The day
1. **Clock in → pick a station.** The cook's start page (`/today`) opens with a station card: "Open Grill"
   (before 14:00 Pacific) or "Close Grill" (after), using the existing picker and usual station.
2. **Opening · Prep tab — priorities.** Built from the station's last signed **closing**: 911 first, then
   Backup, then "Coming from Production" (Prep items, showing today's production job: who, ready by).
   One tick = done. Items closed on Par fold into one quiet line ("9 items on par at close · Leo T. 22:41").
   "+ Something else is short" adds any station item with a state.
3. **No close last night** → opening shows a yellow note "No one closed Fry last night", and the **full
   list** to check (same control as closing). Once every item is marked, the flagged ones become the
   priorities view. The missed close shows on the Pass.
4. **Closing · Prep tab — plan tomorrow.** The whole list, unmarked, every time (a morning tick never
   carries into the close). One tap per item; "Rest on par" per group. Sign-off of the closing run needs
   every line item marked as well as the existing checklist rules.
5. **Production · Line asks.** A section at the top of Smart Prep: 911 recipe items first, then Prep
   items from every station's latest close. Chef: **Add to prep** (item goes on the draft, normal Smart
   Prep amount) or **Not needed** (one-line reason the cook sees). **Add all**. LEAD and up decide.
6. **911 alert.** Any 911 raises an Inbox item (tag Prep, NOW) that clears itself when the opening tick
   lands or the state changes.

### Setup (chef)
In the existing list builder (`/checklist/edit`, "Build lists"), each station gets a **Prep list** next to
Opening and Closing: groups (drag order), items picked from prep recipes or inventory, container text
(e.g. "1/6 pan", "squeeze bottle"), par text (e.g. "2"). Recipe vs used-as-is is decided by the pick, not a
switch. Edits apply from the next run, so past days stay true.

### History
The existing Checklist history shows, per station per day, the line counts (par / backup / prep / 911), who
signed, and how many asks the chef added.

## Not in scope
Walk-in stock numbers on rows (the design board shows "walk-in 1 L"; the app's stock for prepped items is not
reliable enough yet — rows show container + par only, stock can follow later). Photos. Ordering for
used-as-is items that ran out.
