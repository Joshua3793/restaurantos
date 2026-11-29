// The restaurant's time zone — the ONE value every business-date, prep-day,
// checklist, close, inbox and Toast-sync rule reads. Pure and client-safe.
//
// The restaurant is in BC, and BC clocks no longer change: they stay on UTC-7
// all year. The IANA zone 'America/Vancouver' would be the natural name, but the
// time-zone data shipped with Node (tzdata 2025a in Node 20) still applies the
// old UTC-8 winter offset to it — on 2026-11-28 it reads UTC-8, one hour behind
// the kitchen clocks. So this is pinned to a fixed UTC-7 offset instead.
//
// 'Etc/GMT+7' IS UTC-7: the POSIX 'Etc/GMT' names flip the sign. It has no
// daylight-saving rule, so it is UTC-7 in every month.
//
// Never hardcode a zone anywhere else; import this. Pinned by
// src/lib/__tests__/restaurant-tz.test.ts.
export const RESTAURANT_TZ = 'Etc/GMT+7'

/** The restaurant's offset from UTC, in hours (fixed — no DST). */
export const RESTAURANT_UTC_OFFSET_HOURS = -7
