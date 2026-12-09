import { describe, it, expect } from 'vitest'
import { tempCsvRows, type HistoryReading } from '@/components/temps/temp-utils'

const base: HistoryReading = {
  id: 'r1', unitId: 'u1', logDate: '2026-12-07', time: '16:20', temp: 3, recordedBy: 'Sam Lee', note: null,
  unit: { id: 'u1', name: 'Fridge ALPHA', type: 'FRIDGE', safeMin: 0, safeMax: 4 },
}

describe('tempCsvRows', () => {
  it('has the honesty columns after the old ones', () => {
    const [head] = tempCsvRows([])
    expect(head).toEqual([
      'Date', 'Unit', 'Type', 'Safe min (°C)', 'Safe max (°C)', 'Time', 'Temp (°C)', 'Status', 'Action taken', 'Logged by',
      'Late', 'Sent late', 'Edited (original value)', 'Voided', 'Reason',
    ])
  })

  it('an edited, late reading shows its original value and the reason', () => {
    const [, row] = tempCsvRows([{
      ...base, slotAt: '16:00', late: true, sentLate: false,
      edits: [{ field: 'temp', oldValue: '13', newValue: '3', reason: 'typo, probe read 3', editedByName: 'Pat', editedAt: '2026-12-07T23:40:00.000Z' }],
    }])
    expect(row.slice(10)).toEqual(['Late entry (check was 16:00)', '', '13', '', 'Edited by Pat: typo, probe read 3'])
    expect(row[6]).toBe('3')
  })

  it('a clean reading leaves the honesty columns empty', () => {
    const [, row] = tempCsvRows([base])
    expect(row.slice(10)).toEqual(['', '', '', '', ''])
  })

  it('a sent-late, voided reading says so, with who and why', () => {
    const [, row] = tempCsvRows([{ ...base, sentLate: true, voidedAt: '2026-12-08T01:00:00.000Z', voidedByName: 'Pat', voidReason: 'wrong fridge' }])
    expect(row.slice(10)).toEqual(['', 'Sent late', '', 'VOIDED', 'Voided by Pat: wrong fridge'])
    expect(row[7]).toBe('VOIDED')
  })
})
