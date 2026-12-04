'use client'
import { useState, useRef } from 'react'
import {
  Upload, ScanLine, X, Loader2,
  Image, FileText, FileSpreadsheet,
} from 'lucide-react'
import { uploadFiles } from '@/lib/uploadthing-client'
import { compressImageFile } from '@/lib/image-compress'
import {
  CLOUD_MAX_FILES, chunkInOrder, cloudTimeoutMs, localTimeoutMs, oversizePages,
  sendingGroupText, sendingPageText, UPLOAD_MESSAGES,
} from '@/lib/invoice-upload-plan'

interface Props {
  onClose: () => void
  onComplete: (newSessionId: string) => void
  /** One file uploaded — the parent starts reading it (onComplete gets the session id). */
  /** Called instead of onComplete when >1 file was uploaded — parent opens the grouping screen. */
  onGrouping: (sessionId: string) => void
  activeRcId: string | null
}

const fileIcon = (fileType: string) => {
  if (fileType.includes('pdf')) return <FileText size={16} className="text-red" />
  if (fileType.includes('csv') || fileType.includes('text')) return <FileSpreadsheet size={16} className="text-green" />
  return <Image size={16} className="text-blue" />
}

export function InvoiceUploadModal({ onClose, onComplete, onGrouping, activeRcId }: Props) {
  const [files, setFiles] = useState<File[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [noApiKey, setNoApiKey] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [uploadStep, setUploadStep] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const dropped = Array.from(e.dataTransfer.files).filter(f =>
      f.type.startsWith('image/') || f.type === 'application/pdf' ||
      f.type === 'text/csv' || f.name.endsWith('.csv')
    )
    setFiles(prev => [...prev, ...dropped])
  }

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files
    if (!picked || picked.length === 0) {
      console.warn('[upload] file input fired with no files')
      return
    }
    const arr = Array.from(picked)
    console.log('[upload] received', arr.length, 'file(s):', arr.map(f => `${f.name} (${f.type}, ${f.size}b)`).join(', '))
    setFiles(prev => [...prev, ...arr])
    e.target.value = ''
  }

  const handleStartScan = async () => {
    if (files.length === 0) return
    setIsCreating(true)
    setScanError(null)
    setUploadStep(null)
    setNoApiKey(false)

    // The session row exists before any photo is sent. If we bail out after
    // creating it (upload failed, too large, a crash), throw it away again —
    // otherwise it sits in the inbox as "Uploading" forever with nothing in it.
    let createdId: string | null = null
    let handedOff = false

    try {
      // 0. Compress images client-side so large photos become ~0.5-1 MB.
      //    PDFs and CSVs are passed through unchanged. One at a time, in order.
      setUploadStep('Getting the pages ready…')
      const pages: File[] = []
      for (const f of files) pages.push(await compressImageFile(f))
      const total = pages.length

      // 1. Create session
      setUploadStep('Starting the invoice…')
      let sessRes: Response
      try {
        sessRes = await fetch('/api/invoices/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Invoice RC is decided in review (defaults to the main RC server-side).
          // The sidebar RC is a view filter only and must not set the invoice's RC.
          body: JSON.stringify({}),
        })
      } catch {
        setScanError(UPLOAD_MESSAGES.couldNotStart)
        return
      }
      if (!sessRes.ok) {
        setScanError(UPLOAD_MESSAGES.couldNotStart)
        return
      }
      const sess = await sessRes.json()
      createdId = sess.id as string
      const sid = sess.id as string

      // 2a. The cloud, in groups of ≤10 (the uploader's per-request limit),
      //     each with a size-scaled timeout that really cancels the transfer.
      //     Each group is registered before the next starts, so page order holds.
      //     On the first failed group, the rest go by 2b — nothing is re-sent.
      let sent = 0
      for (const group of chunkInOrder(pages, CLOUD_MAX_FILES)) {
        const first = sent + 1
        const last = sent + group.length
        setUploadStep(sendingGroupText(first, last, total))
        const bytes = group.reduce((n, f) => n + f.size, 0)
        const uploaded = await cloudUploadGroup(group, cloudTimeoutMs(bytes))
        if (!uploaded) break
        try {
          const regRes = await fetch(`/api/invoices/sessions/${sid}/upload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: uploaded, more: last < total }),
          })
          if (!regRes.ok) break
        } catch { break }
        sent = last
      }

      // 2b. Our own server, ONE page per request — each comfortably under the
      //     ~4.5 MB request limit however many pages there are.
      if (sent < total) {
        const rest = pages.slice(sent)
        const tooBig = oversizePages(rest.map(f => f.size)).map(p => p + sent)
        if (tooBig.length) {
          setScanError(UPLOAD_MESSAGES.tooLarge(tooBig))
          return
        }
        for (const f of rest) {
          const page = sent + 1
          setUploadStep(sendingPageText(page, total))
          const fd = new FormData()
          fd.append('files', f)
          if (page < total) fd.append('more', '1')
          let localRes: Response
          try {
            localRes = await fetchWithTimeout(
              `/api/invoices/sessions/${sid}/upload-local`,
              { method: 'POST', body: fd },
              localTimeoutMs(f.size),
            )
          } catch {
            setScanError(UPLOAD_MESSAGES.pageNetwork(page, total))
            return
          }
          if (!localRes.ok) {
            const errBody = await localRes.json().catch(() => ({}))
            setScanError(UPLOAD_MESSAGES.pageRefused(page, total, typeof errBody.error === 'string' ? errBody.error : null))
            return
          }
          sent = page
        }
      }

      // 3. One file → the page starts reading it (its queue). Multiple files →
      //    hand off to the grouping screen; reading starts only after sorting.
      handedOff = true
      if (total > 1) onGrouping(sid)
      else onComplete(sid)
    } catch {
      setScanError(UPLOAD_MESSAGES.unexpected)
    } finally {
      if (createdId && !handedOff) discardAbandonedSession(createdId)
      setIsCreating(false)
      setUploadStep(null)
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />

      {/* Modal */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg flex flex-col" style={{ maxHeight: 'calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 2rem)' }}>
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-line shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gold/15 flex items-center justify-center">
                <ScanLine size={16} className="text-gold" />
              </div>
              <h2 className="text-base font-bold text-ink">Upload Invoice</h2>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg text-ink-4 hover:bg-bg-2">
              <X size={16} />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {scanError && (
              <div className="bg-red-soft border border-red-soft rounded-xl p-4 text-sm text-red-text">
                {scanError}
              </div>
            )}

            {noApiKey && (
              <div className="bg-gold-soft border border-gold-soft rounded-xl p-4 text-sm text-gold-2">
                <strong>ANTHROPIC_API_KEY not set.</strong> Add your key to <code className="bg-gold-soft px-1 rounded">.env</code> and restart the server to enable OCR scanning.
              </div>
            )}

            {/* File upload */}
            {(
              <>
                {/* Dropzone is a <label> so the OS file picker is opened by HTML
                    semantics, not a JS click chain. Wrapping the input in an
                    onClick div caused iOS Safari (and some Chromium builds) to
                    re-fire the wrapper's click after the picker closed, silently
                    discarding the selection. */}
                <label
                  htmlFor="invoice-file-input"
                  onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  className={`border-2 border-dashed rounded-2xl p-10 flex flex-col items-center gap-3 cursor-pointer transition-colors ${
                    isDragging ? 'border-blue bg-gold/10' : 'border-line hover:border-blue hover:bg-bg'
                  }`}
                >
                  <Upload size={32} className="text-ink-4" />
                  <div className="text-center">
                    <p className="font-medium text-ink-2">Drop files here or click to browse</p>
                    <p className="text-xs text-ink-4 mt-1">JPEG, PNG, PDF, CSV supported</p>
                  </div>
                  <input
                    id="invoice-file-input"
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,.pdf,.csv,text/csv"
                    className="sr-only"
                    onChange={handleFileInput}
                    onClick={e => e.stopPropagation()}
                  />
                </label>

                {files.length > 0 && (
                  <div className="bg-white rounded-xl border border-line divide-y divide-line">
                    {files.map((f, i) => (
                      <div key={i} className="flex items-center gap-3 px-4 py-3">
                        {fileIcon(f.type)}
                        <span className="flex-1 text-sm text-ink-2 truncate">{f.name}</span>
                        <span className="text-xs text-ink-4">{(f.size / 1024).toFixed(0)} KB</span>
                        <button onClick={() => setFiles(prev => prev.filter((_, idx) => idx !== i))}>
                          <X size={14} className="text-ink-4 hover:text-red" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer with Scan button */}
          <div className="px-5 py-4 border-t border-line shrink-0">
            <button
              onClick={handleStartScan}
              disabled={files.length === 0 || isCreating}
              className="w-full bg-ink text-paper [&_svg]:text-gold rounded-xl py-3 font-semibold flex items-center justify-center gap-2 hover:bg-ink-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {isCreating ? <Loader2 size={18} className="animate-spin" /> : <ScanLine size={18} />}
              {uploadStep ?? (isCreating ? 'Starting…' : scanError ? 'Retry' : `Upload${files.length > 0 ? ` ${files.length} ${files.length > 1 ? 'files' : 'file'}` : ' Invoice'}`)}
            </button>
          </div>
        </div>
      </div>

    </>
  )
}

/**
 * One cloud group with a real deadline: on timeout the transfer is aborted
 * (not just ignored), so no half-sent copies keep streaming in the background.
 * Resolves to the uploaded files in the order given, or null on any failure.
 */
async function cloudUploadGroup(group: File[], timeoutMs: number): Promise<{ url: string; fileName: string; fileType: string }[] | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await uploadFiles('invoiceUploader', { files: group, signal: ctrl.signal })
    if (!res || res.length !== group.length) return null
    // Results are matched back to the picked files by name+size, never trusting
    // completion order, so page order is the order the files were picked.
    const left = [...res]
    const out: { url: string; fileName: string; fileType: string }[] = []
    for (const f of group) {
      const i = left.findIndex(r => r.name === f.name && r.size === f.size)
      const r = i >= 0 ? left.splice(i, 1)[0] : left.shift()
      if (!r) return null
      out.push({ url: r.ufsUrl ?? r.url, fileName: f.name, fileType: f.type || r.type })
    }
    return out
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** fetch() that gives up after `ms` (a stalled request rejects like a dropped one). */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try { return await fetch(url, { ...init, signal: ctrl.signal }) }
  finally { clearTimeout(t) }
}

/** Best-effort delete of a session whose upload never completed. Nothing was
 *  scanned, so the server lets the uploader delete it; if this fails too, the
 *  sessions-list sweeper flags it after 10 min and the inbox offers Delete. */
function discardAbandonedSession(id: string) {
  fetch(`/api/invoices/sessions/${id}`, { method: 'DELETE' }).catch(() => {})
}
