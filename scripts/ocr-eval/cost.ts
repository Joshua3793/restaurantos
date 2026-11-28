// OCR eval — turns the API's real `usage` numbers into dollars.
import type { OcrCallUsage } from '@/lib/invoice-ocr'
import { PRICES } from './config'

export interface CostLine {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  usd: number
}

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function callCost(c: OcrCallUsage): CostLine {
  const u = c.usage ?? {}
  const p = PRICES[c.model] ?? PRICES[c.model.replace(/-\d{8}$/, '')]
  if (!p) throw new Error(`[ocr-eval] no price for model ${c.model} — add it to PRICES in config.ts`)
  const input = n(u.input_tokens), output = n(u.output_tokens)
  const cacheWrite = n(u.cache_creation_input_tokens), cacheRead = n(u.cache_read_input_tokens)
  const usd = (input * p.input + output * p.output + cacheWrite * p.cacheWrite + cacheRead * p.cacheRead) / 1_000_000
  return { input, output, cacheWrite, cacheRead, usd }
}

export function sumCost(calls: OcrCallUsage[], filter?: (c: OcrCallUsage) => boolean): CostLine {
  const t: CostLine = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, usd: 0 }
  for (const c of calls) {
    if (filter && !filter(c)) continue
    const x = callCost(c)
    t.input += x.input; t.output += x.output; t.cacheWrite += x.cacheWrite; t.cacheRead += x.cacheRead; t.usd += x.usd
  }
  return t
}
