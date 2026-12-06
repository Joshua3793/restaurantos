'use client'
// PaperStrip — the photo of ONE invoice line, cut from the page and laid right
// above that line's numbers, so checking a line is one glance down instead of a
// look across the screen. The cut is the scanner's box for the line plus part
// of the rows either side (boxes can sit half a row off). On a narrow screen
// the strip is drawn big enough to read and scrolls sideways.
// Geometry: stripGeometry (src/lib/invoice/check-row.ts).

import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { stripGeometry, stripMinRowPx, uprightSize, type StripBox, type StripGeometry } from '@/lib/invoice/check-row'

export interface StripFile { id: string; fileName: string; fileType: string; fileUrl: string; displayRotation?: number }

const isPdf = (f: { fileType?: string; fileName?: string }) =>
  f.fileType === 'application/pdf' || !!f.fileName?.toLowerCase().endsWith('.pdf')

// One decode per photo, shared by every strip on the invoice.
const imageCache = new Map<string, Promise<HTMLImageElement>>()
function loadImage(url: string): Promise<HTMLImageElement> {
  let p = imageCache.get(url)
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => { imageCache.delete(url); reject(new Error('image failed')) }
      img.src = url
    })
    imageCache.set(url, p)
    if (imageCache.size > 12) imageCache.delete(imageCache.keys().next().value as string)
  }
  return p
}

export function PaperStrip({ file, box, active = false, onOpen, lineNo }: {
  file: StripFile | undefined
  box: StripBox | null
  /** The line being worked on: its row on the paper is outlined. */
  active?: boolean
  /** Open the whole page at this line. */
  onOpen?: () => void
  lineNo: number
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)
  const usable = !!file && !!box && !isPdf(file) && !!file.fileUrl

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const obs = new ResizeObserver(measure)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    if (!usable || !file) return
    let live = true
    setFailed(false)
    loadImage(file.fileUrl).then(i => { if (live) setImg(i) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [usable, file?.fileUrl]) // eslint-disable-line react-hooks/exhaustive-deps

  const rot = (((file?.displayRotation ?? 0) % 360) + 360) % 360
  let geo: StripGeometry | null = null
  if (usable && img && box && width > 0) {
    const up = uprightSize(img.naturalWidth, img.naturalHeight, rot)
    geo = stripGeometry({ uprightW: up.w, uprightH: up.h, box, containerW: width, minRowPx: stripMinRowPx(width) })
  }

  useEffect(() => {
    const c = canvasRef.current
    if (!c || !geo || !img) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    c.width = Math.round(geo.width * dpr)
    c.height = Math.round(geo.height * dpr)
    const ctx = c.getContext('2d')
    if (!ctx) return
    const k = geo.scale * dpr
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    // Upright page coordinates → canvas: scale, then slide the line's band to the top.
    ctx.setTransform(k, 0, 0, k, -geo.sx * k, -geo.sy * k)
    if (rot === 90) { ctx.translate(img.naturalHeight, 0); ctx.rotate(Math.PI / 2) }
    else if (rot === 270) { ctx.translate(0, img.naturalWidth); ctx.rotate(-Math.PI / 2) }
    else if (rot === 180) { ctx.translate(img.naturalWidth, img.naturalHeight); ctx.rotate(Math.PI) }
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0)
  }, [geo?.width, geo?.height, geo?.sy, geo?.scale, img, rot]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!usable || failed) {
    return (
      <div ref={wrapRef} className="flex items-center gap-2 rounded-md border border-dashed border-line bg-bg px-2.5 py-1.5 text-[11.5px] text-ink-3">
        <Camera size={12} className="shrink-0" />
        <span>No photo strip for line {lineNo}.</span>
        {onOpen && <button type="button" onClick={onOpen} className="underline underline-offset-2 text-ink-2">Open the page</button>}
      </div>
    )
  }

  return (
    <div
      ref={wrapRef}
      className={`relative rounded-md border bg-bg overflow-x-auto overflow-y-hidden overscroll-x-contain ${active ? 'border-gold' : 'border-line'}`}
      style={{ height: geo ? Math.round(geo.height) : 34 }}
    >
      {geo && (
        <button
          type="button"
          onClick={() => {
            // A strip wider than the screen: a tap flips between the start of the
            // line (how many, case size) and its end (price, total).
            const el = wrapRef.current
            if (el && geo && geo.width > el.clientWidth + 1) {
              const max = el.scrollWidth - el.clientWidth
              el.scrollTo({ left: el.scrollLeft < max / 2 ? max : 0, behavior: 'smooth' })
              return
            }
            onOpen?.()
          }}
          aria-label={geo.width > width + 1 ? `Paper, line ${lineNo}. Tap to jump between the start and the end of the line.` : `Paper, line ${lineNo}. Open the whole page.`}
          title={geo.width > width + 1 ? 'Tap to jump between the start and the end of the line' : 'Open the whole page at this line'}
          className="relative block p-0 border-0 bg-transparent cursor-pointer"
          style={{ width: Math.round(geo.width), height: Math.round(geo.height) }}
        >
          <canvas ref={canvasRef} style={{ width: Math.round(geo.width), height: Math.round(geo.height), display: 'block' }} />
          {/* The rows either side are washed out, so the eye lands on this line. */}
          <span aria-hidden className="absolute left-0 right-0 top-0 bg-paper/40" style={{ height: Math.max(0, geo.lineTop - geo.lineHeight * 0.25) }} />
          <span aria-hidden className="absolute left-0 right-0 bottom-0 bg-paper/40" style={{ top: geo.lineTop + geo.lineHeight * 1.25 }} />
        </button>
      )}
    </div>
  )
}
