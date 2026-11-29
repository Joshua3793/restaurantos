/**
 * Approved invoices whose date looks wrong — and a safe way to correct them.
 *
 * An invoice's spend lands in the food-cost period of its own date (purchaseDate,
 * see src/lib/purchase-date.ts), so a misread year or month moves money between
 * periods. "Looks wrong" = more than 45 days from the upload day, or in the future
 * (rule: src/lib/invoice-date-check.ts — the same one the review drawer warns with).
 *
 * DRY-RUN BY DEFAULT. Nothing is written without --apply.
 *
 *   List suspects:
 *     npx tsx scripts/audit-invoice-dates.ts
 *
 *   Preview a correction (id or invoice number, repeatable):
 *     npx tsx scripts/audit-invoice-dates.ts --set 444480510=2026-11-19 --set <sessionId>=2026-10-11
 *
 *   Preview every "only the year is wrong" suggestion:
 *     npx tsx scripts/audit-invoice-dates.ts --use-suggestions
 *
 *   Write it (adds a backup JSON in the repo root first):
 *     ... --apply
 *
 * A correction does NOT re-approve. It changes invoiceDate + purchaseDate on the
 * session and on its split clones, in one transaction (src/lib/invoice-redate.ts).
 * Prices, offers, alerts and recipe costs are untouched — they never depended on
 * the date.
 */
import { writeFileSync } from 'fs'
import { prisma } from '../src/lib/prisma'
import { checkInvoiceDate, FAR_DAYS } from '../src/lib/invoice-date-check'
import { planRedate, redateSession } from '../src/lib/invoice-redate'

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const USE_SUGGESTIONS = args.includes('--use-suggestions')
const sets: Array<[string, string]> = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--set' && args[i + 1]) {
    const [k, v] = args[++i].split('=')
    if (!k || !/^\d{4}-\d{2}-\d{2}$/.test(v ?? '')) { console.error(`Bad --set "${args[i]}" (want ID=YYYY-MM-DD)`); process.exit(1) }
    sets.push([k.trim(), v])
  }
}

const money = (d: unknown) => (d == null ? '—' : `$${Number(d).toFixed(2)}`)

async function main() {
  const approved = await prisma.invoiceSession.findMany({
    where:  { status: 'APPROVED', parentSessionId: null },
    select: { id: true, supplierName: true, invoiceNumber: true, invoiceDate: true, createdAt: true, purchaseDate: true, total: true, _count: { select: { clones: true } } },
    orderBy: { createdAt: 'asc' },
  })

  const suspects = approved
    .map(s => ({ s, issue: checkInvoiceDate(s.invoiceDate, s.createdAt) }))
    .filter(x => x.issue)

  console.log(`Approved invoices: ${approved.length}. Date more than ${FAR_DAYS} days from upload, or in the future: ${suspects.length}\n`)
  for (const { s, issue } of suspects) {
    console.log(
      [
        (s.supplierName ?? '?').slice(0, 22).padEnd(22),
        `#${s.invoiceNumber ?? '—'}`.padEnd(16),
        `dated ${s.invoiceDate}`,
        `uploaded ${issue!.uploadDay}`,
        `${issue!.daysFromUpload > 0 ? '+' : ''}${issue!.daysFromUpload}d${issue!.kind === 'future' ? ' FUTURE' : ''}`.padEnd(12),
        money(s.total).padStart(10),
        issue!.suggestion ? `→ try ${issue!.suggestion}` : '→ check the paper',
        s._count.clones ? `(+${s._count.clones} split)` : '',
        s.id,
      ].join('  '),
    )
  }

  // ── Corrections ──────────────────────────────────────────────────────────────
  const wanted: Array<{ id: string; date: string; label: string }> = []
  for (const [key, date] of sets) {
    const hits = approved.filter(s => s.id === key || s.invoiceNumber === key)
    if (hits.length !== 1) { console.error(`\n✗ "${key}" matches ${hits.length} approved invoices — use the session id`); process.exit(1) }
    wanted.push({ id: hits[0].id, date, label: `${hits[0].supplierName} #${hits[0].invoiceNumber}` })
  }
  if (USE_SUGGESTIONS) {
    for (const { s, issue } of suspects) {
      if (issue!.suggestion && !wanted.some(w => w.id === s.id)) wanted.push({ id: s.id, date: issue!.suggestion, label: `${s.supplierName} #${s.invoiceNumber}` })
    }
  }
  if (wanted.length === 0) { await prisma.$disconnect(); return }

  console.log(`\n${APPLY ? 'APPLYING' : 'DRY RUN — add --apply to write'}: ${wanted.length} correction(s)\n`)
  const plans = []
  for (const w of wanted) {
    const plan = await planRedate(prisma, w.id, w.date)
    if (!plan) continue
    plans.push({ ...w, plan })
    const r = plan.result
    const still = checkInvoiceDate(w.date, plan.session.createdAt)
    console.log(`  ${w.label}`)
    console.log(`    invoice date  ${r.before.invoiceDate} → ${r.after.invoiceDate}`)
    console.log(`    purchase date ${r.before.purchaseDate?.slice(0, 10)} → ${r.after.purchaseDate?.slice(0, 10)}${r.clones ? `   (+ ${r.clones} split copy)` : ''}`)
    if (still) console.log(`    ⚠ new date is still ${Math.abs(still.daysFromUpload)} days from upload`)
  }

  if (APPLY) {
    const backup = `invoice-date-fix-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    writeFileSync(backup, JSON.stringify(plans.map(p => ({
      id: p.id, label: p.label,
      session: { invoiceDate: p.plan.session.invoiceDate, purchaseDate: p.plan.session.purchaseDate },
      clones: p.plan.session.clones.map(c => ({ id: c.id, invoiceDate: c.invoiceDate, purchaseDate: c.purchaseDate })),
    })), null, 2))
    console.log(`\nBackup: ${backup}`)
    for (const p of plans) await redateSession(prisma, p.id, p.date)
    console.log(`✓ ${plans.length} corrected`)
  }
  await prisma.$disconnect()
}

main().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1) })
