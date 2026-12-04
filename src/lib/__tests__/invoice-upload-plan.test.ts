import { describe, it, expect } from 'vitest'
import {
  chunkInOrder, cloudTimeoutMs, localTimeoutMs, oversizePages, sendingPageText, sendingGroupText,
  UPLOAD_MESSAGES, CLOUD_MAX_FILES, LOCAL_MAX_BYTES,
} from '@/lib/invoice-upload-plan'

const MB = 1024 * 1024

describe('chunkInOrder', () => {
  it('splits 15 pages into 10 + 5, page order kept', () => {
    const pages = Array.from({ length: 15 }, (_, i) => i + 1)
    const groups = chunkInOrder(pages)
    expect(groups.map(g => g.length)).toEqual([10, 5])
    expect(groups.flat()).toEqual(pages)
  })
  it('defaults to the cloud per-request limit of 10', () => {
    expect(CLOUD_MAX_FILES).toBe(10)
    expect(chunkInOrder(Array(10).fill(0))).toHaveLength(1)
    expect(chunkInOrder(Array(21).fill(0)).map(g => g.length)).toEqual([10, 10, 1])
  })
  it('handles empty input and a silly max', () => {
    expect(chunkInOrder([])).toEqual([])
    expect(chunkInOrder([1, 2, 3], 0)).toEqual([[1], [2], [3]])
  })
})

describe('timeouts', () => {
  it('gives a cloud group at least 60 s, more when it is big, capped', () => {
    expect(cloudTimeoutMs(0)).toBe(60_000)
    expect(cloudTimeoutMs(5 * MB)).toBe(60_000)
    expect(cloudTimeoutMs(8 * MB)).toBe(90_000) // 10 photos × 0.8 MB
    expect(cloudTimeoutMs(500 * MB)).toBe(240_000)
  })
  it('gives one server page at least 45 s', () => {
    expect(localTimeoutMs(0)).toBe(45_000)
    expect(localTimeoutMs(1 * MB)).toBe(55_000)
    expect(localTimeoutMs(1000 * MB)).toBe(180_000)
  })
})

describe('oversizePages', () => {
  it('returns 1-based page numbers over the 4 MB single-request limit', () => {
    expect(oversizePages([1 * MB, LOCAL_MAX_BYTES + 1, 0.8 * MB, 5 * MB])).toEqual([2, 4])
    expect(oversizePages([LOCAL_MAX_BYTES])).toEqual([])
  })
})

describe('progress and messages', () => {
  it('says which page is going', () => {
    expect(sendingPageText(4, 15)).toBe('Sending page 4 of 15…')
    expect(sendingPageText(1, 1)).toBe('Sending the page…')
    expect(sendingGroupText(1, 10, 15)).toBe('Sending pages 1–10 of 15…')
    expect(sendingGroupText(15, 15, 15)).toBe('Sending page 15 of 15…')
  })
  it('every failure says what to do', () => {
    expect(UPLOAD_MESSAGES.pageNetwork(4, 15)).toBe("Couldn't send page 4 of 15 — check the wifi and tap Retry.")
    expect(UPLOAD_MESSAGES.pageRefused(2, 3, 'Session not found.')).toBe(
      "Page 2 of 3 didn't go through (Session not found) — tap Retry. If it keeps failing, take that photo again.")
    expect(UPLOAD_MESSAGES.tooLarge([3])).toMatch(/^Page 3 is too large.*tap Retry\.$/)
    expect(UPLOAD_MESSAGES.tooLarge([3, 7])).toMatch(/^Pages 3, 7 are too large/)
    for (const m of [UPLOAD_MESSAGES.couldNotStart, UPLOAD_MESSAGES.unexpected]) expect(m).toMatch(/Retry/)
  })
})
