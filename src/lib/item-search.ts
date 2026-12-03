/**
 * ONE item-name search (inventory audit tidy-up, 2026-12-03).
 *
 * The invoice item picker, the recipe ingredient search, Wastage's picker and the
 * search-everything box each carried their own copy of the matcher, and the
 * copies had drifted (only one knew "bf" → Beef Flank), so the same word ranked
 * items differently on different pages. They all use these now.
 */

/** How well `query` matches `target`, 0–100. Case-blind; partial words; initials. */
export function fuzzyScore(query: string, target: string): number {
  const q = query.toLowerCase().trim()
  const t = target.toLowerCase().trim()
  if (!q) return 100
  if (t === q) return 100
  if (t.includes(q)) return 90
  const qWords = q.split(/\s+/).filter(Boolean)
  const tWords = t.split(/[\s\-/]+/).filter(Boolean)
  const hit = (qw: string) => tWords.some(tw => tw.includes(qw))
  if (qWords.every(hit)) return 80
  const ratio = qWords.filter(hit).length / qWords.length
  if (ratio >= 0.5) return Math.round(40 + ratio * 40)
  // First-letter abbreviation ("bf" → "beef flank").
  if (tWords.map(w => w[0]).join('').includes(q)) return 50
  return 0
}

/** Best `limit` matches, highest score first (ties keep their order); the first
 *  `limit` rows when the query is blank. */
export function rankByName<T>(rows: T[], query: string, nameOf: (row: T) => string, limit = rows.length): T[] {
  const q = query.trim()
  if (!q) return rows.slice(0, limit)
  return rows
    .map((row, i) => ({ row, i, score: fuzzyScore(q, nameOf(row)) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map(r => r.row)
}

/** The database's broad first pass for a name search: the whole query, or any
 *  word of 2+ letters, anywhere in `field`. `rankByName` then orders the rows. */
export function nameMatchOr<F extends string>(field: F, query: string): Array<Record<F, { contains: string; mode: 'insensitive' }>> {
  const q = query.trim()
  if (!q) return []
  const terms = [q, ...q.split(/\s+/).filter(w => w.length > 1 && w !== q)]
  return terms.map(term => ({ [field]: { contains: term, mode: 'insensitive' as const } }) as Record<F, { contains: string; mode: 'insensitive' }>)
}
