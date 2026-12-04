import { describe, it, expect } from 'vitest'
import { uploadRefusal, isTrustedUploadUrl, statusAfterUpload, type UploadTarget } from '@/lib/invoice-upload-guard'

const t = (over: Partial<UploadTarget> = {}): UploadTarget =>
  ({ status: 'UPLOADING', parentSessionId: null, scanItemCount: 0, files: [], ...over })

describe('uploadRefusal', () => {
  it('lets files into a session still being filled or sorted', () => {
    expect(uploadRefusal(t())).toBeNull()
    expect(uploadRefusal(t({ status: 'UPLOADING', files: [{ ocrStatus: 'PENDING' }] }))).toBeNull()
    expect(uploadRefusal(t({ status: 'GROUPING', files: [{ ocrStatus: 'PENDING' }, { ocrStatus: 'PENDING' }] }))).toBeNull()
  })
  it("keeps the phone scanner's page-at-a-time fallback working (page 2 into PROCESSING after page 1)", () => {
    expect(uploadRefusal(t({ status: 'PROCESSING', files: [{ ocrStatus: 'PENDING' }] }))).toBeNull()
  })
  it('refuses once the invoice is being read, reviewed, approved or failed', () => {
    for (const status of ['REVIEW', 'APPROVED', 'ERROR', 'REJECTED']) {
      expect(uploadRefusal(t({ status, files: [{ ocrStatus: 'COMPLETE' }] }))).toMatch(/new invoice/)
    }
    expect(uploadRefusal(t({ status: 'PROCESSING', files: [{ ocrStatus: 'PROCESSING' }] }))).not.toBeNull()
    expect(uploadRefusal(t({ status: 'PROCESSING', files: [{ ocrStatus: 'PENDING' }], scanItemCount: 3 }))).not.toBeNull()
    expect(uploadRefusal(t({ status: 'PROCESSING', files: [{ ocrStatus: 'PENDING' }, { ocrStatus: 'PENDING' }] }))).not.toBeNull()
  })
  it('refuses a copied session', () => {
    expect(uploadRefusal(t({ parentSessionId: 'abc' }))).not.toBeNull()
  })
})

describe('isTrustedUploadUrl', () => {
  it('accepts UploadThing CDN links only', () => {
    expect(isTrustedUploadUrl('https://utfs.io/f/abc123')).toBe(true)
    expect(isTrustedUploadUrl('https://uq5g86ss41.ufs.sh/f/k-9_x')).toBe(true)
  })
  it('refuses anything else', () => {
    for (const u of [
      'https://evil.example.com/f/abc', 'http://utfs.io/f/abc', 'https://utfs.io.evil.com/f/abc',
      'http://169.254.169.254/latest/meta-data', 'data:image/jpeg;base64,AAAA',
      '/uploads/invoices/x.jpg', '', 'nonsense',
    ]) expect(isTrustedUploadUrl(u)).toBe(false)
    expect(isTrustedUploadUrl(undefined)).toBe(false)
    expect(isTrustedUploadUrl(42)).toBe(false)
  })
})

describe('statusAfterUpload', () => {
  it('stays UPLOADING while more pages follow, then settles by file count', () => {
    expect(statusAfterUpload(10, true)).toBe('UPLOADING')
    expect(statusAfterUpload(15, false)).toBe('GROUPING')
    expect(statusAfterUpload(1, false)).toBe('PROCESSING')
  })
})
