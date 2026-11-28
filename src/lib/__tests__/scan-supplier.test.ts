import { describe, it, expect } from 'vitest'
import { peekPatch, approvedFromSupplierWhere } from '@/lib/invoice/scan-supplier'

const blank = { supplierName: null, invoiceDate: null, invoiceNumber: null }

describe('peekPatch', () => {
  it('fills a blank supplier with the name the peek read', () => {
    expect(peekPatch(blank, { supplierName: 'SYSCO', invoiceDate: '2026-11-20' }))
      .toEqual({ supplierName: 'SYSCO', invoiceDate: '2026-11-20' })
  })

  it('never replaces a supplier the person picked', () => {
    const picked = { ...blank, supplierName: 'Snow Cap' }
    expect(peekPatch(picked, { supplierName: 'Sysco' })).toEqual({})
  })

  it('ignores empty peek fields', () => {
    expect(peekPatch(blank, { supplierName: null, invoiceNumber: '' })).toEqual({})
  })
})

describe('approvedFromSupplierWhere', () => {
  it('nothing known → nothing to count (learning mode)', () => {
    expect(approvedFromSupplierWhere('s1', { supplierId: null, supplierName: null })).toBeNull()
    expect(approvedFromSupplierWhere('s1', { supplierId: null, supplierName: '  ' })).toBeNull()
  })

  it('name only → that name, any case, other approved sessions', () => {
    expect(approvedFromSupplierWhere('s1', { supplierId: null, supplierName: 'SYSCO' })).toEqual({
      supplierName: { equals: 'SYSCO', mode: 'insensitive' },
      status: 'APPROVED',
      id: { not: 's1' },
    })
  })

  it('id known → every invoice linked to the supplier, whatever its spelling, plus the name', () => {
    expect(approvedFromSupplierWhere('s1', { supplierId: 'sup-sysco', supplierName: 'Sysco Canada' })).toEqual({
      OR: [
        { supplierId: 'sup-sysco' },
        { supplierName: { equals: 'Sysco Canada', mode: 'insensitive' } },
      ],
      status: 'APPROVED',
      id: { not: 's1' },
    })
  })

  it('id with no name → the id alone', () => {
    expect(approvedFromSupplierWhere('s1', { supplierId: 'sup-1', supplierName: null })).toEqual({
      supplierId: 'sup-1', status: 'APPROVED', id: { not: 's1' },
    })
  })
})
