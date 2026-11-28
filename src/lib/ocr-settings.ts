// ── Invoice scanner settings — the ONE place to switch scanner behaviour ──────
//
// Every setting reads an environment variable; unset (or invalid) = the
// default below. Chosen 2026-11-28 from the eval (scripts/ocr-eval,
// docs/ocr-upgrade/phase-3-results.md): Sonnet 5.5 + native photo size +
// compact answers + cached instructions — qty / price / pack / pricing mode all
// equal or better than before, ≈ $0.07 per invoice instead of $0.127.
//
// ROLL BACK (one setting): OCR_PROFILE=legacy restores every pre-upgrade value
// at once (Vercel → Settings → Environment Variables, then redeploy). Single
// variables below still override either profile.
//
// | Variable               | Default (current)  | legacy (pre-11-2026) | Options / meaning                                   |
// |------------------------|--------------------|----------------------|-----------------------------------------------------|
// | OCR_PROFILE            | current            |                      | current · legacy                                    |
// | OCR_MODEL              | claude-sonnet-5-5  | claude-sonnet-4-6    | claude-sonnet-4-6 · claude-sonnet-5-5                |
// | OCR_QUICK_MODEL        | claude-sonnet-4-6  | claude-sonnet-4-6    | + claude-haiku-5-5 (tested: 1 confident wrong       |
// |                        |                    |                      |   invoice # in 17 — keep off)                       |
// | OCR_IMAGE_RESIZE       | native             | legacy               | legacy = 2500/3500 px, only photos > 4 MB / non-JPEG;|
// |                        |                    |                      | native = every photo sized to what the model reads  |
// | OCR_COMPACT_OUTPUT     | on                 | off                  | one-line JSON, empty keys left out                  |
// | OCR_PROMPT_CACHE       | on                 | off                  | the fixed part of the instructions is cached        |
// | OCR_THINKING_LEARNING  | 12000              | 12000                | Sonnet 4.6 thinking tokens: new supplier / < 3 appr.|
// | OCR_THINKING_NORMAL    | 8000               | 8000                 | Sonnet 4.6: known supplier, no layout rules / notes |
// | OCR_THINKING_FAMILIAR  | 8000               | 8000                 | Sonnet 4.6: known supplier WITH layout rules / notes|
// | OCR_EFFORT_LEARNING    | high               | high                 | Sonnet 5.5 effort (low · medium · high), same tiers.|
// | OCR_EFFORT_NORMAL      | high               | high                 |   medium for familiar suppliers was tested: 2 lines |
// | OCR_EFFORT_FAMILIAR    | high               | high                 |   flipped case → by-weight. Keep high.              |
// | OCR_REFUSAL_FALLBACK   | on                 | on                   | Sonnet 5.5 only: a declined invoice is retried on a |
// |                        |                    |                      | fallback model inside the same call                 |

export type OcrModel = 'claude-sonnet-4-6' | 'claude-sonnet-5-5' | 'claude-haiku-5-5'
export type Effort = 'low' | 'medium' | 'high'
export type Familiarity = 'learning' | 'normal' | 'familiar'

export const SCAN_MODELS: readonly OcrModel[] = ['claude-sonnet-4-6', 'claude-sonnet-5-5']
export const QUICK_MODELS: readonly OcrModel[] = ['claude-sonnet-4-6', 'claude-sonnet-5-5', 'claude-haiku-5-5']

/**
 * Image tier per model (platform.claude.com/docs/en/build-with-claude/vision,
 * checked 2026-11-28): "Claude 4.7 and later" read up to 2,576 px / 4,784 visual
 * tokens; everything else 1,568 px / 1,568 tokens. Bigger images are shrunk by
 * the API anyway. Thinking: Sonnet 4.6 takes a token budget; the 5.x models take
 * an effort level and reject budgets.
 */
export const MODEL_INFO: Record<OcrModel, { tier: 'standard' | 'high'; thinking: 'budget' | 'effort' }> = {
  'claude-sonnet-4-6': { tier: 'standard', thinking: 'budget' },
  'claude-sonnet-5-5': { tier: 'high',     thinking: 'effort' },
  'claude-haiku-5-5':  { tier: 'high',     thinking: 'effort' },
}

export const IMAGE_TIERS = {
  standard: { maxEdge: 1568, maxTokens: 1568 },
  high:     { maxEdge: 2576, maxTokens: 4784 },
} as const

export interface OcrSettings {
  model: OcrModel
  quickModel: OcrModel
  imageResize: 'legacy' | 'native'
  compactOutput: boolean
  promptCache: boolean
  refusalFallback: boolean
  thinking: Record<Familiarity, number>
  effort: Record<Familiarity, Effort>
}

/** The scanner exactly as it ran before the 2026-11 upgrade (OCR_PROFILE=legacy). */
export const OCR_LEGACY: OcrSettings = {
  model: 'claude-sonnet-4-6',
  quickModel: 'claude-sonnet-4-6',
  imageResize: 'legacy',
  compactOutput: false,
  promptCache: false,
  refusalFallback: true,
  thinking: { learning: 12000, normal: 8000, familiar: 8000 },
  effort: { learning: 'high', normal: 'high', familiar: 'high' },
}

/** Current defaults, chosen from the 2026-11-28 eval. */
export const OCR_DEFAULTS: OcrSettings = {
  ...OCR_LEGACY,
  model: 'claude-sonnet-5-5',
  quickModel: 'claude-sonnet-4-6',
  imageResize: 'native',
  compactOutput: true,
  promptCache: true,
}

type Env = Record<string, string | undefined>

function pick<T extends string>(env: Env, key: string, allowed: readonly T[], fallback: T): T {
  const v = env[key]?.trim()
  if (!v) return fallback
  if ((allowed as readonly string[]).includes(v)) return v as T
  console.warn(`[ocr-settings] ${key}="${v}" is not one of ${allowed.join(', ')} — using ${fallback}`)
  return fallback
}

function onOff(env: Env, key: string, fallback: boolean): boolean {
  const v = env[key]?.trim().toLowerCase()
  if (!v) return fallback
  if (v === 'on' || v === 'true' || v === '1') return true
  if (v === 'off' || v === 'false' || v === '0') return false
  console.warn(`[ocr-settings] ${key}="${v}" is not on/off — using ${fallback ? 'on' : 'off'}`)
  return fallback
}

function budget(env: Env, key: string, fallback: number): number {
  const v = env[key]?.trim()
  if (!v) return fallback
  const n = Number(v)
  // The API minimum is 1,024; keep well under max_tokens (40k / 48k).
  if (Number.isInteger(n) && n >= 1024 && n <= 32000) return n
  console.warn(`[ocr-settings] ${key}="${v}" must be a whole number 1024–32000 — using ${fallback}`)
  return fallback
}

export function readOcrSettings(env: Env = process.env): OcrSettings {
  const profile = pick(env, 'OCR_PROFILE', ['current', 'legacy'] as const, 'current')
  const d = profile === 'legacy' ? OCR_LEGACY : OCR_DEFAULTS
  const model = pick(env, 'OCR_MODEL', SCAN_MODELS, d.model)
  const efforts: readonly Effort[] = ['low', 'medium', 'high']
  return {
    model,
    // The peek is pinned to its own model (Sonnet 4.6) — it does not follow OCR_MODEL.
    quickModel: pick(env, 'OCR_QUICK_MODEL', QUICK_MODELS, d.quickModel),
    imageResize: pick(env, 'OCR_IMAGE_RESIZE', ['legacy', 'native'] as const, d.imageResize),
    compactOutput: onOff(env, 'OCR_COMPACT_OUTPUT', d.compactOutput),
    promptCache: onOff(env, 'OCR_PROMPT_CACHE', d.promptCache),
    refusalFallback: onOff(env, 'OCR_REFUSAL_FALLBACK', d.refusalFallback),
    thinking: {
      learning: budget(env, 'OCR_THINKING_LEARNING', d.thinking.learning),
      normal:   budget(env, 'OCR_THINKING_NORMAL',   d.thinking.normal),
      familiar: budget(env, 'OCR_THINKING_FAMILIAR', d.thinking.familiar),
    },
    effort: {
      learning: pick(env, 'OCR_EFFORT_LEARNING', efforts, d.effort.learning),
      normal:   pick(env, 'OCR_EFFORT_NORMAL',   efforts, d.effort.normal),
      familiar: pick(env, 'OCR_EFFORT_FAMILIAR', efforts, d.effort.familiar),
    },
  }
}

/** Visual tokens the API charges for an image: ⌈w/28⌉ × ⌈h/28⌉ (vision docs). */
export function visualTokens(w: number, h: number): number {
  return Math.ceil(w / 28) * Math.ceil(h / 28)
}

/**
 * The largest size (same aspect ratio, never enlarged) that the model reads
 * without shrinking it again: long edge ≤ tier.maxEdge AND visual tokens ≤
 * tier.maxTokens.
 */
export function nativeImageSize(w: number, h: number, tier: { maxEdge: number; maxTokens: number }): { width: number; height: number } {
  let s = Math.min(1, tier.maxEdge / Math.max(w, h), Math.sqrt((tier.maxTokens * 784) / (w * h)))
  let width = Math.max(1, Math.floor(w * s))
  let height = Math.max(1, Math.floor(h * s))
  // The ⌈⌉ rounding can tip it one patch row over — step down until it fits.
  while (visualTokens(width, height) > tier.maxTokens && s > 0.01) {
    s *= 0.995
    width = Math.max(1, Math.floor(w * s))
    height = Math.max(1, Math.floor(h * s))
  }
  return { width, height }
}
