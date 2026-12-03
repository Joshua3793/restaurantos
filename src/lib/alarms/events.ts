// A screen tells the alarm tray a job was just done on this phone, so the ring
// stops at once — even when the answer is still queued with no signal.
export const ALARM_DONE_EVENT = 'alarms:done'

export type AlarmDone =
  | { kind: 'TEMP'; unitId: string; time: string }
  | { kind: 'CHECK'; lineId: string }
  /** Something changed on the server — fetch the alarms again. */
  | { kind: 'REFRESH' }

export function markAlarmDone(d: AlarmDone): void {
  try { window.dispatchEvent(new CustomEvent<AlarmDone>(ALARM_DONE_EVENT, { detail: d })) } catch { /* no window */ }
}
