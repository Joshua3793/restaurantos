# Temp + checklist alarms Implementation Plan

> Executed natively in one session (owner does not code; CLAUDE.md asks for no ceremony), one whole-branch review at the end.

**Goal:** Phones remind 15 min before and ring at the time until a fridge temp is logged or a checklist job with Alarm on is done.
**Architecture:** Pure slot rules in `src/lib/alarms/rules.ts`; server loader + `GET /api/alarms?rcId=`; one client hook + banner mounted in the app shell, reusing the prep chime/buzz/native notification helpers.
**Spec:** `docs/superpowers/specs/2026-12-03-check-alarms-design.md`

## Global Constraints
- Reminder lead 15 min; repeat 5 min; ring cap 60 min after due; temp early window 30 min; checklist alarm ends 3 h after due.
- Restaurant time is fixed UTC-7 (`RESTAURANT_TZ`); never hardcode a zone.
- Migration is additive and applied to the live DB only after the owner's yes.

## Review Focus
- Check time after midnight on a CLOSE job (00:30) → belongs to the next calendar day of the shift.
- A reading logged at 14:50 for a 15:00 check counts as done (early window).
- Muted phone never asks for notification permission or rings.
- A unit with no check times never produces alarms.
- Manager signed in at home with no station picked hears nothing.

### Task 1: Schema + pure rules (tests: `src/lib/__tests__/check-alarms.test.ts`)
- `prisma/schema.prisma`: `TempUnit.checkTimes Json @default("[]")`, `ChecklistItem.alarm Boolean @default(false)`; migration `20261203000000_check_alarms`.
- `src/lib/alarms/rules.ts`: `parseCheckTimes(raw: unknown): string[] | undefined`, `pacificMs(date: string, hhmm: string): number`, `shiftMs(businessDate, hhmm)`, `tempSlots(unit, readings, date)`, `checkAlarmFor(line, businessDate)`, `alarmState(a, nowMs)`, `shouldRing(a, lastRangMs, nowMs)`.

### Task 2: Server loader + route
- `src/lib/alarms/server.ts` `loadMyAlarms(user, rcId, now)`; `src/app/api/alarms/route.ts` (force-dynamic, requireSession, isRcInScope).

### Task 3: Editors
- Temps: PATCH/POST/serialize accept `checkTimes`; desktop row + phone sheet get a "Check at" field (MANAGER+).
- Checklist: `alarm` through item-input, edit-server select, JOB_FIELDS, link route; ItemSheet switch shown when due-by is set.

### Task 4: Ringing
- `src/lib/alarm-sound.ts` (moved from useWaitAlarms); `src/components/alarms/useCheckAlarms.ts`, `AlarmTray.tsx`, mounted in `AppShell` on app routes.

### Task 5: Verify
- `npm test`, `npm run build`, browser check against the local dev server (read-only on live data).
