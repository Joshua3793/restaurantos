# Temp and checklist reminders + alarms — design (2026-12-03)

## Why
Cooks forget fridge temp checks and timed checklist jobs. Today a checklist job with
"due by" only turns red when late; temp units have no schedule at all. Joshua wants the
phone to remind, then ring, until the job is done.

## Decided with Joshua
- Every cook on shift hears a temp alarm; the first reading logged stops it for everyone.
- Reminder 15 min before, alarm at the time, repeating every 5 min until done.
- Checklist jobs get an Alarm switch next to "due by"; only cooks on that station hear it;
  whole-kitchen (shared) jobs ring for everyone on shift.
- Locked phones ring in the phone app; each phone has its own mute.

## Approaches considered
1. **Reuse the prep wait-alarm machinery app-wide (picked).** One hook in the app shell polls a
   small "my alarms today" endpoint; chime/buzz/banner/locked-phone notifications reuse the prep code.
2. Server push notifications — needs a push service + device tokens; nothing exists. Too big for now.
3. Turn temp checks into checklist jobs — temps need several checks a day; checklist jobs are once per phase.

## Design
- Data: `TempUnit.checkTimes` (Json array of 'HH:MM', default []), `ChecklistItem.alarm` (bool, default false).
  Both additive; applied to the live DB only on Joshua's yes.
- Temp slot: check time T. Reminder at T−15, due at T, slot ends at the next check's reminder
  (or end of day). Done when the unit has a reading timed at or after T−30 within the slot.
- Checklist alarm: a TODO line on today's run whose item has alarm on and a due-by time;
  reminder at due−15, due at due-by, ends 3 h later. Done = line not TODO (shared copies already
  sync through the line PUT).
- Who: temps → STAFF/LEAD signed in to that kitchen, or anyone who picked a station there today.
  Checklist → crew of that station's run; shared-station jobs → same audience as temps.
- Ringing: soft single chime at the reminder; at due a chime + buzz every 5 min, capped at 60 min
  (banner stays until done or the slot ends). Mute per phone (localStorage).
- Locked phone (Capacitor app): local notifications at reminder and due times for open alarms,
  cancelled when done.
- Banner on every app screen with the job name, time and a button to the Temps page / checklist.

## Non-goals
- Push to phones with the app never opened that day.
- Escalation to managers when missed.

## Builder's calls
- 30-min early window counts a reading made just before the reminder.
- 60-min ring cap so a missed check does not ring all night.
