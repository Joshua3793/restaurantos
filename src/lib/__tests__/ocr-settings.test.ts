import { describe, it, expect, vi } from 'vitest'
import { readOcrSettings, OCR_DEFAULTS, OCR_LEGACY, nativeImageSize, visualTokens, IMAGE_TIERS } from '@/lib/ocr-settings'
import { scanRequestParams, buildSystem, parseOcrResponse } from '@/lib/invoice-ocr'

describe('ocr settings', () => {
  it('no variables = the defaults chosen from the 2026-11-28 eval', () => {
    expect(readOcrSettings({})).toEqual(OCR_DEFAULTS)
    expect(OCR_DEFAULTS).toMatchObject({
      model: 'claude-sonnet-5-5', quickModel: 'claude-sonnet-4-6', imageResize: 'native', compactOutput: true, promptCache: true,
    })
    expect(OCR_DEFAULTS.effort).toEqual({ learning: 'high', normal: 'high', familiar: 'high' })
  })

  it('OCR_PROFILE=legacy is the one-switch rollback to the pre-upgrade scanner', () => {
    expect(readOcrSettings({ OCR_PROFILE: 'legacy' })).toEqual(OCR_LEGACY)
    expect(OCR_LEGACY).toMatchObject({
      model: 'claude-sonnet-4-6', quickModel: 'claude-sonnet-4-6', imageResize: 'legacy', compactOutput: false, promptCache: false,
      thinking: { learning: 12000, normal: 8000, familiar: 8000 },
    })
    // single variables still override a profile
    expect(readOcrSettings({ OCR_PROFILE: 'legacy', OCR_COMPACT_OUTPUT: 'on' }).compactOutput).toBe(true)
  })

  it('the peek stays on its own model when the scan model changes', () => {
    expect(readOcrSettings({ OCR_MODEL: 'claude-sonnet-4-6' }).quickModel).toBe('claude-sonnet-4-6')
    expect(readOcrSettings({ OCR_QUICK_MODEL: 'claude-haiku-5-5' }).quickModel).toBe('claude-haiku-5-5')
  })

  it('a bad value falls back to the default instead of breaking scans', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = readOcrSettings({ OCR_MODEL: 'gpt-4', OCR_THINKING_FAMILIAR: '50', OCR_COMPACT_OUTPUT: 'maybe', OCR_PROFILE: 'old' })
    expect(s.model).toBe('claude-sonnet-5-5')
    expect(s.thinking.familiar).toBe(8000)
    expect(s.compactOutput).toBe(true)
    warn.mockRestore()
  })
})

describe('scan request', () => {
  it('legacy request is the old one: Sonnet 4.6 with a 12k / 8k thinking budget', () => {
    expect(scanRequestParams('learning', OCR_LEGACY)).toEqual({
      model: 'claude-sonnet-4-6', max_tokens: 48000, thinking: { type: 'enabled', budget_tokens: 12000 },
    })
    expect(scanRequestParams('familiar', OCR_LEGACY)).toEqual({
      model: 'claude-sonnet-4-6', max_tokens: 40000, thinking: { type: 'enabled', budget_tokens: 8000 },
    })
  })

  it('Sonnet 5.5 uses adaptive thinking + effort (budgets are rejected there)', () => {
    const s = readOcrSettings({ OCR_MODEL: 'claude-sonnet-5-5', OCR_EFFORT_FAMILIAR: 'medium' })
    expect(scanRequestParams('familiar', s)).toEqual({
      model: 'claude-sonnet-5-5', max_tokens: 40000, thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' }, fallbacks: 'default',
    })
    expect(scanRequestParams('learning', s)).toMatchObject({ output_config: { effort: 'high' } })
  })

  it('caching splits the same instructions into a cached fixed part and the supplier part', () => {
    const plain = buildSystem('Sysco Canada', false, null, OCR_LEGACY)
    expect(typeof plain).toBe('string')
    const cached = buildSystem('Sysco Canada', false, null, { ...OCR_LEGACY, promptCache: true })
    expect(Array.isArray(cached)).toBe(true)
    const blocks = cached as Array<{ text: string; cache_control?: unknown }>
    expect(blocks.map(b => b.text).join('')).toBe(plain)
    expect(blocks[0].cache_control).toEqual({ type: 'ephemeral' })
    expect(blocks[1].text).toContain('SYSCO CANADA')      // supplier rules stay after the cached part
    expect(blocks[0].text).not.toContain('SYSCO CANADA')
  })

  it('compact rules are added only when switched on, inside the fixed part', () => {
    const plain = buildSystem(null, false, null, OCR_LEGACY) as string
    const compact = buildSystem(null, false, null, { ...OCR_LEGACY, compactOutput: true, promptCache: true }) as Array<{ text: string }>
    expect(plain).not.toContain('COMPACT OUTPUT')
    expect(compact[0].text).toContain('COMPACT OUTPUT')
  })
})

describe('compact answers read the same as full ones', () => {
  it('a missing key reads as null / false / []', () => {
    const full = parseOcrResponse(JSON.stringify({
      supplierName: 'Sysco', invoiceNumber: null, otherCharges: [], total: 12.5, formatNotes: null,
      lineItems: [{ description: 'GOAT CHEESE', supplierItemCode: null, pricingMode: 'per_case', pricingModeSignal: 'default_case',
        qtyShipped: 1, packQty: null, unitPrice: 12.5, rate: null, isCatchweight: false, lineTotal: 12.5,
        bbox: { page: 0, x: 0, y: 0.2, w: 1, h: 0.03 }, confidence: 'high', confidenceNotes: null }],
      pageRotations: [0],
    }))
    const compact = parseOcrResponse('{"supplierName":"Sysco","total":12.5,"lineItems":[{"description":"GOAT CHEESE","pricingMode":"per_case","pricingModeSignal":"default_case","qtyShipped":1,"unitPrice":12.5,"lineTotal":12.5,"bbox":{"page":0,"x":0,"y":0.2,"w":1,"h":0.03},"confidence":"high"}],"pageRotations":[0]}')
    expect(compact).toEqual(full)
  })
})

describe('native image size', () => {
  it('a 12 MP phone photo fits the standard tier (Sonnet 4.6)', () => {
    const { width, height } = nativeImageSize(3024, 4032, IMAGE_TIERS.standard)
    expect(Math.max(width, height)).toBeLessThanOrEqual(1568)
    expect(visualTokens(width, height)).toBeLessThanOrEqual(1568)
    expect(visualTokens(width, height)).toBeGreaterThan(1450)      // not needlessly small
    expect(width / height).toBeCloseTo(3024 / 4032, 2)
  })

  it('the same photo fits the high-res tier (Sonnet 5.5) at ~3× the detail', () => {
    const { width, height } = nativeImageSize(3024, 4032, IMAGE_TIERS.high)
    expect(Math.max(width, height)).toBeLessThanOrEqual(2576)
    expect(visualTokens(width, height)).toBeLessThanOrEqual(4784)
    expect(visualTokens(width, height)).toBeGreaterThan(4500)
  })

  it('never enlarges a small image; matches the docs example for 1920×1080', () => {
    expect(nativeImageSize(800, 600, IMAGE_TIERS.high)).toEqual({ width: 800, height: 600 })
    expect(nativeImageSize(1920, 1080, IMAGE_TIERS.high)).toEqual({ width: 1920, height: 1080 }) // 2,691 tokens, not resized
  })
})
