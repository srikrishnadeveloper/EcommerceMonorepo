import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// Structural pin for the 2026-12-24 contrast class: the degradation banner
// must never regress to white-on-amber-500 (2.14:1, serious WCAG failure).
// The canonical warning pattern — dark amber text on light amber — is 8.15:1.
describe('degradation banner contrast pin', () => {
  const src = readFileSync(join(__dirname, '../ApiDegradationBanner.tsx'), 'utf8')

  it('never uses the failing white-on-amber-500 combination', () => {
    expect(src).not.toMatch(/bg-amber-500 text-white/)
  })

  it('uses the AA-passing dark-on-light warning pattern', () => {
    expect(src).toMatch(/bg-amber-100/)
    expect(src).toMatch(/text-amber-900/)
  })
})
