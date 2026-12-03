// A screen tells the alarm tray a job was just done on this phone, so the ring
// stops at once — even when the answer is still queued with no signal.
export const ALARM_DONE_EVENT = 'alarms:done'

export type AlarmDone =
  | { kind: 'TEMP'; unitId: string; time: string }
  /** jobId = the line's linkId, else its itemId (the alarm's key). */
  | { kind: 'CHECK'; jobId: string }
  /** Something changed on the server — fetch the alarms again. */
  | { kind: 'REFRESH' }
  /** An answer was taken back (untick, deleted reading): forget this phone's marks and fetch again. */
  | { kind: 'CLEAR' }

export function markAlarmDone(d: AlarmDone): void {
  try { window.dispatchEvent(new CustomEvent<AlarmDone>(ALARM_DONE_EVENT, { detail: d })) } catch { /* no window */ }
}
