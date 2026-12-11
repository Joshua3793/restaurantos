// Server-only: the Geist font files the records PDF is set in (the boards'
// fonts; they carry ▲ ≤ ≥ → − ° and the footnote numbers). Read from the
// geist package; next.config.mjs traces them into the records routes.
import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { PdfFonts } from './records-pdf'

const DIR = path.join(process.cwd(), 'node_modules', 'geist', 'dist', 'fonts')
let cached: Promise<PdfFonts> | null = null

export function pdfFonts(): Promise<PdfFonts> {
  cached ??= (async () => {
    const [regular, semibold, bold, mono] = await Promise.all([
      readFile(path.join(DIR, 'geist-sans', 'Geist-Regular.ttf')),
      readFile(path.join(DIR, 'geist-sans', 'Geist-SemiBold.ttf')),
      readFile(path.join(DIR, 'geist-sans', 'Geist-Bold.ttf')),
      readFile(path.join(DIR, 'geist-mono', 'GeistMono-Regular.ttf')),
    ])
    return { regular, semibold, bold, mono }
  })()
  cached.catch(() => { cached = null })
  return cached
}
