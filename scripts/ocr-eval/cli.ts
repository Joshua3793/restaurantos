// OCR eval — command line.
//
//   npm run ocr:eval -- live                          score what the live app got (free)
//   npm run ocr:eval -- estimate [--variant baseline] rough cost of a run (free)
//   npm run ocr:eval -- run --variant baseline --yes  re-scan the 20 invoices (COSTS MONEY)
//        [--name my-run] [--only <id>,<id>]
//   npm run ocr:eval -- compare <runA> <runB>         side by side + where B got worse
//
// Read-only against the database (see db.ts). Results go to
// scripts/ocr-eval/results/<run-name>/ (gitignored).
import fs from 'fs'
import path from 'path'
import { AsyncLocalStorage } from 'async_hooks'
import { execSync } from 'child_process'
import { EVAL_SESSIONS, VARIANTS, PRICES, CONCURRENCY, SUPPLIER_CONTEXT } from './config'
import { loadEvalSessions, type EvalSession } from './db'
import { scoreSession, addTally, KEY_FIELDS, MUST_NOT_REGRESS, type SessionScore, type Tally } from './score'
import { sumCost, type CostLine } from './cost'
import type { OcrCallUsage } from '@/lib/invoice-ocr'
import { readOcrSettings } from '@/lib/ocr-settings'

const RESULTS = path.resolve(process.cwd(), 'scripts/ocr-eval/results')

interface SessionResult {
  id: string
  label: string
  supplierGroup: string
  pages: number
  learning: boolean
  ok: boolean
  error: string | null
  ms: number
  calls: OcrCallUsage[]
  cost: { total: CostLine; peek: CostLine; scan: CostLine }
  retries: number
  perPageFallback: boolean
  fileErrors: string[]
  score: SessionScore | null
  output: unknown
}

// ── args ─────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const cmd = argv[0]
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : 'true') : null
}

export function supplierGroup(name: string | null): string {
  const s = name ?? ''
  if (/sysco/i.test(s)) return 'Sysco'
  if (/snow cap/i.test(s)) return 'Snow Cap'
  if (/acecard|legends/i.test(s)) return 'Legends Haul'
  if (/intercity/i.test(s)) return 'Intercity'
  if (/north arm/i.test(s)) return 'North Arm'
  return 'Other'
}

const pct = (t?: { right: number; total: number }) => (!t || t.total === 0 ? '  —  ' : `${(100 * t.right / t.total).toFixed(1).padStart(5)}%`)
const usd = (x: number) => `$${x.toFixed(3)}`

function selectedSessions() {
  const only = flag('only')
  if (!only) return EVAL_SESSIONS
  const ids = new Set(only.split(','))
  return EVAL_SESSIONS.filter(s => ids.has(s.id) || ids.has(s.id.slice(0, 8)))
}

function gitCommit(): string {
  try { return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() } catch { return 'unknown' }
}

function writeRun(name: string, meta: object, results: SessionResult[]) {
  const dir = path.join(RESULTS, name)
  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true })
  for (const r of results) fs.writeFileSync(path.join(dir, 'sessions', `${r.id}.json`), JSON.stringify(r, null, 2))
  const summary = summarize(results)
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2))
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2))
  return { dir, summary }
}

function readRun(name: string): { meta: Record<string, unknown>; results: SessionResult[] } {
  const dir = path.join(RESULTS, name)
  if (!fs.existsSync(dir)) throw new Error(`no run called "${name}" in ${RESULTS}`)
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'))
  const results = fs.readdirSync(path.join(dir, 'sessions'))
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, 'sessions', f), 'utf8')) as SessionResult)
  const order = new Map(EVAL_SESSIONS.map((s, i) => [s.id, i]))
  results.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99))
  return { meta, results }
}

// ── summary ──────────────────────────────────────────────────────────────────
interface Summary {
  invoices: number
  failed: number
  fields: Tally
  agreement: Tally
  keyLines: number
  missed: number
  extra: number
  mathLine: { right: number; total: number }
  mathSubtotal: { right: number; total: number }
  costAvg: number
  costMax: number
  costTotal: number
  peekAvg: number
  msAvg: number
  msMax: number
  retries: number
  perPageFallbacks: number
  bySupplier: Record<string, Tally>
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number }
}

function summarize(results: SessionResult[]): Summary {
  const s: Summary = {
    invoices: results.length, failed: 0, fields: {}, agreement: {}, keyLines: 0, missed: 0, extra: 0,
    mathLine: { right: 0, total: 0 }, mathSubtotal: { right: 0, total: 0 },
    costAvg: 0, costMax: 0, costTotal: 0, peekAvg: 0, msAvg: 0, msMax: 0, retries: 0, perPageFallbacks: 0,
    bySupplier: {}, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
  }
  for (const r of results) {
    if (!r.ok || !r.score) { s.failed++ }
    if (r.score) {
      addTally(s.fields, r.score.fields)
      addTally(s.agreement, r.score.agreement)
      addTally((s.bySupplier[r.supplierGroup] ??= {}), r.score.fields)
      s.keyLines += r.score.keyLineCount
      s.missed += r.score.missed
      s.extra += r.score.extra
      s.mathLine.total += r.score.math.lineChecks
      s.mathLine.right += r.score.math.linePass
      if (r.score.math.subtotalChecked) {
        s.mathSubtotal.total++
        if (r.score.math.subtotalPass) s.mathSubtotal.right++
      }
    }
    s.costTotal += r.cost.total.usd
    s.costMax = Math.max(s.costMax, r.cost.total.usd)
    s.peekAvg += r.cost.peek.usd
    s.msAvg += r.ms
    s.msMax = Math.max(s.msMax, r.ms)
    s.retries += r.retries
    if (r.perPageFallback) s.perPageFallbacks++
    s.tokens.input += r.cost.total.input
    s.tokens.output += r.cost.total.output
    s.tokens.cacheWrite += r.cost.total.cacheWrite
    s.tokens.cacheRead += r.cost.total.cacheRead
  }
  const n = Math.max(1, results.length)
  s.costAvg = s.costTotal / n
  s.peekAvg /= n
  s.msAvg /= n
  return s
}

function printSummary(name: string, s: Summary, live = false) {
  console.log(`\n═══ ${name} — ${s.invoices} invoices, ${s.keyLines} approved lines ═══`)
  console.log('Accuracy vs approved invoice:')
  for (const f of [...KEY_FIELDS, 'invoiceNumber', 'invoiceDate']) {
    const star = (MUST_NOT_REGRESS as readonly string[]).includes(f) ? ' *' : ''
    console.log(`  ${(f + star).padEnd(16)} ${pct(s.fields[f])}   (${s.fields[f]?.right ?? 0}/${s.fields[f]?.total ?? 0})`)
  }
  console.log(`  missed lines     ${s.missed}   extra lines ${s.extra}`)
  console.log(`  maths: line ${pct(s.mathLine)}  lines=subtotal ${pct(s.mathSubtotal)}`)
  console.log('Agreement only (not a fair answer key):')
  for (const f of ['itemCode', 'subtotal', 'taxes', 'total', 'supplierName']) console.log(`  ${f.padEnd(16)} ${pct(s.agreement[f])}`)
  if (!live) {
    console.log(`Cost: avg ${usd(s.costAvg)}  max ${usd(s.costMax)}  total ${usd(s.costTotal)}  (peek avg ${usd(s.peekAvg)})`)
    console.log(`Tokens: in ${s.tokens.input}  out ${s.tokens.output}  cache write ${s.tokens.cacheWrite}  cache read ${s.tokens.cacheRead}`)
    console.log(`Time: avg ${(s.msAvg / 1000).toFixed(1)}s  max ${(s.msMax / 1000).toFixed(1)}s   JSON retries ${s.retries}  per-page fallbacks ${s.perPageFallbacks}  failed ${s.failed}`)
  }
  console.log('By supplier (qty / price / pack / mode / weight):')
  for (const [g, t] of Object.entries(s.bySupplier)) {
    console.log(`  ${g.padEnd(13)} ${['qty', 'price', 'pack', 'pricingMode', 'weight'].map(f => pct(t[f])).join(' ')}`)
  }
  console.log('(* = must not get worse)')
}

// ── commands ─────────────────────────────────────────────────────────────────
async function cmdLive() {
  const name = flag('name') ?? 'live'
  const sessions = await loadEvalSessions(selectedSessions())
  const { liveOutput } = await import('./pipeline')
  const results: SessionResult[] = sessions.map(s => {
    const out = liveOutput(s)
    const zero = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, usd: 0 }
    return {
      id: s.id, label: s.label, supplierGroup: supplierGroup(s.supplierName), pages: s.files.length,
      learning: false, ok: true, error: null, ms: 0, calls: [], cost: { total: zero, peek: zero, scan: zero },
      retries: 0, perPageFallback: out.perPageFallback, fileErrors: [],
      score: scoreSession(s, out.meta, out.lineItems), output: { meta: out.meta, lineItems: out.lineItems },
    }
  })
  const { dir, summary } = writeRun(name, { kind: 'live', at: new Date().toISOString(), commit: gitCommit() }, results)
  printSummary(`${name} (what the live app got)`, summary, true)
  console.log(`\nSaved to ${dir}`)
}

function estimateFor(sessions: EvalSession[], variant: Record<string, string>) {
  // Deliberately rough, calibrated on the 2026-11-28 baseline run (Sonnet 4.6
  // used ~half its thinking budget; ~280 JSON tokens per line). Newer models:
  // ~1.3× tokens for the same text, ~4,700 tokens per photo page (high-res tier).
  // Effort guesses for 5.5: high ≈ 4.6's thinking, medium 60%, low 30%.
  const st = readOcrSettings(variant)
  const model = st.model
  const peekModel = st.quickModel
  const p = PRICES[model], pp = PRICES[peekModel]
  const newTok = model !== 'claude-sonnet-4-6'
  const textX = newTok ? 1.3 : 1
  const pageTok = newTok ? 4700 : 1500
  const compact = st.compactOutput
  const cache = st.promptCache
  const effortX = (e?: string) => (e === 'low' ? 0.3 : e === 'medium' ? 0.6 : 1)
  let total = 0, max = 0
  for (const s of sessions) {
    const learning = !s.supplierName || s.approvedCount < 3
    const pages = s.files.length
    const sysTok = 4500 * textX
    const inTok = 600 * textX + pages * pageTok
    const thinking = newTok
      ? 4200 * textX * effortX(learning ? st.effort.learning : st.effort.familiar)
      : (learning ? 12000 : 8000) * 0.52
    const json = Math.max(1, s.keyLines.length) * 280 * textX * (compact ? 0.5 : 1)
    const sysCost = cache ? sysTok * (0.2 * p.cacheWrite + 0.8 * p.cacheRead) : sysTok * p.input
    const peekIn = peekModel === 'claude-sonnet-4-6' ? 3000 : 6500
    const c = (sysCost + inTok * p.input + (thinking + json) * p.output + peekIn * pp.input + 150 * pp.output) / 1e6
    total += c
    max = Math.max(max, c)
  }
  return { total, avg: total / Math.max(1, sessions.length), max, model }
}

async function cmdEstimate() {
  const vName = flag('variant') ?? 'baseline'
  const variant = VARIANTS[vName]
  if (!variant) throw new Error(`unknown variant ${vName}; known: ${Object.keys(VARIANTS).join(', ')}`)
  const sessions = await loadEvalSessions(selectedSessions())
  const e = estimateFor(sessions, variant)
  console.log(`Estimate for "${vName}" (${e.model}), ${sessions.length} invoices: total ~${usd(e.total)}, avg ~${usd(e.avg)}, max ~${usd(e.max)}`)
  const learningOnes = sessions.filter(s => !s.supplierName || s.approvedCount < 3)
  if (learningOnes.length) console.log(`  learning mode for: ${learningOnes.map(s => s.label).join(', ')}`)
}

async function cmdRun() {
  const vName = flag('variant') ?? 'baseline'
  const variant = VARIANTS[vName]
  if (!variant) throw new Error(`unknown variant ${vName}; known: ${Object.keys(VARIANTS).join(', ')}`)
  const name = flag('name') ?? `${vName}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`
  const sessions = await loadEvalSessions(selectedSessions())
  const est = estimateFor(sessions, variant)
  if (flag('yes') !== 'true') {
    console.log(`This run re-scans ${sessions.length} invoices with "${vName}" — about ${usd(est.total)}. Add --yes to spend it.`)
    return
  }

  // Apply the variant BEFORE the scanner code loads (settings are read at import).
  for (const [k, v] of Object.entries(variant)) process.env[k] = v
  const ocr = await import('@/lib/invoice-ocr')
  const { runPipeline } = await import('./pipeline')

  const bucket = new AsyncLocalStorage<OcrCallUsage[]>()
  ocr.setOcrUsageListener(u => { bucket.getStore()?.push(u) })

  console.log(`Running "${vName}" as "${name}" on ${sessions.length} invoices (≈${usd(est.total)}), ${CONCURRENCY} at a time…`)
  const results: SessionResult[] = new Array(sessions.length)
  let next = 0, done = 0
  const worker = async () => {
    while (next < sessions.length) {
      const i = next++
      const s = sessions[i]
      const calls: OcrCallUsage[] = []
      const t0 = Date.now()
      let r: SessionResult
      try {
        const out = await bucket.run(calls, () => runPipeline(s))
        r = base(s, calls, Date.now() - t0)
        r.learning = out.learning
        r.perPageFallback = out.perPageFallback
        r.fileErrors = out.fileErrors
        r.score = scoreSession(s, out.meta, out.lineItems)
        r.output = { meta: out.meta, lineItems: out.lineItems }
      } catch (e) {
        r = base(s, calls, Date.now() - t0)
        r.ok = false
        r.error = e instanceof Error ? e.message : String(e)
      }
      results[i] = r
      done++
      console.log(`  [${done}/${sessions.length}] ${s.label.padEnd(26)} ${r.ok ? 'ok ' : 'ERR'} ${usd(r.cost.total.usd)} ${(r.ms / 1000).toFixed(0)}s${r.error ? '  ' + r.error.slice(0, 120) : ''}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  ocr.setOcrUsageListener(null)

  const { dir, summary } = writeRun(name, {
    kind: 'run', variant: vName, settings: variant, supplierContext: SUPPLIER_CONTEXT,
    at: new Date().toISOString(), commit: gitCommit(), prices: PRICES,
  }, results)
  printSummary(name, summary)
  console.log(`\nSaved to ${dir}`)
}

function base(s: EvalSession, calls: OcrCallUsage[], ms: number): SessionResult {
  return {
    id: s.id, label: s.label, supplierGroup: supplierGroup(s.supplierName), pages: s.files.length,
    learning: false, ok: true, error: null, ms, calls,
    cost: { total: sumCost(calls), peek: sumCost(calls, c => c.kind === 'peek'), scan: sumCost(calls, c => c.kind !== 'peek') },
    retries: calls.filter(c => c.attempt > 1).length, perPageFallback: false, fileErrors: [], score: null, output: null,
  }
}

function cmdCompare() {
  const [a, b] = argv.slice(1)
  if (!a || !b) throw new Error('usage: compare <runA> <runB>')
  const A = readRun(a), B = readRun(b)
  const sa = summarize(A.results), sb = summarize(B.results)
  const row = (label: string, x: string, y: string) => console.log(`  ${label.padEnd(18)} ${x.padStart(14)} ${y.padStart(14)}`)
  console.log(`\n${''.padEnd(20)}${a.padStart(14)} ${b.padStart(14)}`)
  for (const f of [...KEY_FIELDS, 'invoiceNumber', 'invoiceDate']) {
    const star = (MUST_NOT_REGRESS as readonly string[]).includes(f) ? ' *' : ''
    row(f + star, pct(sa.fields[f]), pct(sb.fields[f]))
  }
  row('missed lines', String(sa.missed), String(sb.missed))
  row('extra lines', String(sa.extra), String(sb.extra))
  row('maths (lines)', pct(sa.mathLine), pct(sb.mathLine))
  row('maths (subtotal)', pct(sa.mathSubtotal), pct(sb.mathSubtotal))
  row('cost avg', usd(sa.costAvg), usd(sb.costAvg))
  row('cost max', usd(sa.costMax), usd(sb.costMax))
  row('time avg', `${(sa.msAvg / 1000).toFixed(1)}s`, `${(sb.msAvg / 1000).toFixed(1)}s`)
  row('failures', String(sa.failed), String(sb.failed))
  row('JSON retries', String(sa.retries), String(sb.retries))

  row('cache read tokens', String(sa.tokens.cacheRead), String(sb.tokens.cacheRead))

  // Highlight boxes: for every approved line both runs found, does B's box sit
  // where A's does on the photo? (bbox is 0–1 fractions, so resizing must not move it.)
  const dys: number[] = []
  let samePage = 0, boxPairs = 0
  const outA = new Map(A.results.map(r => [r.id, r]))
  for (const rb of B.results) {
    const ra = outA.get(rb.id)
    if (!ra?.score || !rb.score) continue
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const itemsA = (ra.output as any)?.lineItems ?? [], itemsB = (rb.output as any)?.lineItems ?? []
    const byKeyA = new Map(ra.score.lines.filter(l => l.keyIndex != null && l.ocrIndex != null).map(l => [l.keyIndex, l.ocrIndex!]))
    for (const l of rb.score.lines) {
      if (l.keyIndex == null || l.ocrIndex == null) continue
      const ia = byKeyA.get(l.keyIndex)
      const ba = ia != null ? itemsA[ia]?.bbox : null, bb = itemsB[l.ocrIndex]?.bbox
      if (!ba || !bb) continue
      boxPairs++
      if (ba.page === bb.page) { samePage++; dys.push(Math.abs((ba.y + ba.h / 2) - (bb.y + bb.h / 2))) }
    }
  }
  if (boxPairs) {
    dys.sort((x, y) => x - y)
    const med = dys.length ? dys[Math.floor(dys.length / 2)] : NaN
    const near = dys.filter(d => d <= 0.03).length
    console.log(`  highlight boxes: ${boxPairs} pairs, same page ${samePage}, centre within 3% of page height ${near}/${dys.length}, median shift ${(med * 100).toFixed(1)}%`)
  }

  // Invoices where B did worse than A on a must-not-regress field (or lost lines).
  const byId = new Map(A.results.map(r => [r.id, r]))
  console.log(`\nInvoices where ${b} did WORSE than ${a}:`)
  let any = false
  for (const rb of B.results) {
    const ra = byId.get(rb.id)
    if (!ra?.score) continue
    if (!rb.score) { any = true; console.log(`  ✗ ${rb.label}: failed (${rb.error})`); continue }
    const worse: string[] = []
    for (const f of MUST_NOT_REGRESS) {
      const x = ra.score.fields[f]?.right ?? 0, y = rb.score.fields[f]?.right ?? 0
      if (y < x) worse.push(`${f} ${x}→${y}`)
    }
    if (rb.score.missed > ra.score.missed) worse.push(`missed ${ra.score.missed}→${rb.score.missed}`)
    if (rb.score.extra > ra.score.extra) worse.push(`extra ${ra.score.extra}→${rb.score.extra}`)
    if (!worse.length) continue
    any = true
    console.log(`  ✗ ${rb.label} (${rb.id.slice(0, 8)}): ${worse.join(', ')}`)
    const la = new Map(ra.score.lines.filter(l => l.keyIndex != null).map(l => [l.keyIndex, l]))
    for (const l of rb.score.lines) {
      if (l.keyIndex == null) { console.log(`      + extra line in ${b}: "${l.description}"`); continue }
      const old = la.get(l.keyIndex)
      if (l.ocrIndex == null && old?.ocrIndex != null) { console.log(`      − missed in ${b}: "${l.description}"`); continue }
      for (const f of MUST_NOT_REGRESS) {
        const nb = l.fields[f], na = old?.fields[f]
        if (nb && !nb.ok && na?.ok) console.log(`      ${f.padEnd(11)} "${l.description.slice(0, 40)}": approved ${JSON.stringify(nb.key)} | ${a} ${JSON.stringify(na.got)} | ${b} ${JSON.stringify(nb.got)}`)
      }
    }
  }
  if (!any) console.log('  none')
}

// ── quick peek only ──────────────────────────────────────────────────────────
//   peek                          score the peek results the live app saved (free)
//   peek --model <m> --yes        run the peek on every page with that model (costs a little)
//        [--resize legacy|native]  photo sizing for the run (default native)
async function cmdPeek() {
  const { scorePeek, storedPeeks, printPeek } = await import('./peek')
  const sessions = await loadEvalSessions(selectedSessions())
  const pagesTotal = sessions.reduce((a, s) => a + s.files.length, 0)
  const stored = storedPeeks(sessions)
  // Only score the pages the live app peeked, so both sides cover the same pages.
  const storedKeys = new Set(stored.map(p => `${p.sessionId}:${p.page}`))
  console.log(`Quick peek — ${sessions.length} invoices, ${pagesTotal} pages (${stored.length} with a saved live peek)`)
  printPeek('live (saved, Sonnet 4.6)', scorePeek(sessions, stored))

  const model = flag('model')
  if (!model || model === 'true') return
  const resize = flag('resize') ?? 'native'
  const p = PRICES[model]
  if (!p) throw new Error(`no price for ${model}`)
  const est = pagesTotal * (6500 * p.input + 120 * p.output) / 1e6
  if (flag('yes') !== 'true') {
    console.log(`Running ${model} on ${pagesTotal} pages costs about ${usd(est)}. Add --yes to spend it.`)
    return
  }
  process.env.OCR_QUICK_MODEL = model
  process.env.OCR_IMAGE_RESIZE = resize
  const ocr = await import('@/lib/invoice-ocr')
  const { loadBuffer } = await import('@/lib/invoice-files')
  const calls: OcrCallUsage[] = []
  ocr.setOcrUsageListener(u => { calls.push(u) })
  const results: Array<import('./peek').PeekPageResult> = []
  for (const s of sessions) {
    for (const [page, f] of s.files.entries()) {
      try {
        const meta = await ocr.quickExtractMeta(await loadBuffer(f), f.fileType, f.fileName)
        results.push({ sessionId: s.id, label: s.label, page, meta })
      } catch (e) {
        results.push({ sessionId: s.id, label: s.label, page, meta: null, error: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  ocr.setOcrUsageListener(null)
  const cost = sumCost(calls)
  const same = results.filter(r => storedKeys.has(`${r.sessionId}:${r.page}`))
  printPeek(`${model} (${resize}) same pages`, scorePeek(sessions, same))
  printPeek(`${model} (${resize}) all pages`, scorePeek(sessions, results))
  console.log(`  cost ${usd(cost.usd)} for ${calls.length} pages (${usd(cost.usd / Math.max(1, calls.length))} each), errors ${results.filter(r => r.error).length}`)
  const name = flag('name') ?? `peek-${model}`
  fs.mkdirSync(path.join(RESULTS, name), { recursive: true })
  fs.writeFileSync(path.join(RESULTS, name, 'peek.json'), JSON.stringify({ model, resize, cost, results, stored }, null, 2))
  console.log(`Saved to ${path.join(RESULTS, name)}`)
}

async function main() {
  if (cmd === 'peek') return cmdPeek()
  if (cmd === 'live') return cmdLive()
  if (cmd === 'estimate') return cmdEstimate()
  if (cmd === 'run') return cmdRun()
  if (cmd === 'compare') return cmdCompare()
  console.log('commands: live | peek [--model m --yes] | estimate [--variant v] | run --variant v --yes [--name n] [--only ids] | compare <runA> <runB>')
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
