import { describe, expect, it } from 'vitest'

import { parseFigure } from '../src/lib/figure'

describe('parseFigure', () => {
  it('parses plain numbers', () => {
    expect(parseFigure(8)).toEqual({ to: 8, prefix: '', suffix: '', separator: '', decimals: 0 })
    expect(parseFigure(2.5)).toMatchObject({ to: 2.5, decimals: 1 })
    expect(parseFigure('0')).toMatchObject({ to: 0 })
  })

  it('keeps thousands separators, prefixes and suffixes', () => {
    expect(parseFigure('1,600')).toEqual({ to: 1600, prefix: '', suffix: '', separator: ',', decimals: 0 })
    expect(parseFigure('94%')).toMatchObject({ to: 94, suffix: '%' })
    expect(parseFigure('£8,400')).toMatchObject({ to: 8400, prefix: '£', separator: ',' })
    expect(parseFigure('72.5%')).toMatchObject({ to: 72.5, decimals: 1, suffix: '%' })
  })

  it('leaves anything that is not a simple figure alone', () => {
    for (const v of ['1:9', '—', 'Not tracked', '12.4 MB', '', '-3', Number.NaN, '1,60']) expect(parseFigure(v)).toBeNull()
  })
})
