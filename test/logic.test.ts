import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { reminderFile } from '../src/lib/calendar'
import { claimNeeds, draftClaim, mailtoLink, rupees, whatsappLink } from '../src/lib/claim'
import { addMonths, daysBetween, today } from '../src/lib/dates'
import { openVault } from '../src/lib/store'
import { emptyDraft, type Item } from '../src/lib/types'
import { byUrgency, lastCoveredDay, timeLeft, warrantyOf } from '../src/lib/warranty'

const item = (over: Partial<Item> = {}): Item => ({
  ...emptyDraft,
  id: 'a1',
  product: 'Trail Mixer Grinder',
  shop: 'Sample Electronics',
  boughtOn: '2026-01-10',
  price: 3499,
  invoiceNo: 'SE/26/0042',
  serialNo: 'TMG-778812',
  warrantyMonths: 12,
  billId: 'b1',
  claims: [],
  createdAt: 1,
  ...over,
})

describe('warranty dates', () => {
  it('covers one year up to the day before', () => {
    expect(lastCoveredDay(item())).toBe('2027-01-09')
  })
  it('clamps month ends', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2024-02-29', 12)).toBe('2025-02-28')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
  })
  it('moves through soon, last day and ended', () => {
    expect(warrantyOf(item(), '2026-12-09').state).toBe('active')
    expect(warrantyOf(item(), '2026-12-10').state).toBe('soon')
    expect(timeLeft(warrantyOf(item(), '2027-01-09'))).toBe('Last day today')
    expect(warrantyOf(item(), '2027-01-10').state).toBe('ended')
    expect(timeLeft(warrantyOf(item(), '2027-01-10'))).toBe('Ended yesterday')
  })
  it('says so when it can’t know', () => {
    expect(warrantyOf(item({ boughtOn: '' }), '2026-12-01').state).toBe('unknown')
    expect(warrantyOf(item({ warrantyMonths: 0 }), '2026-12-01').state).toBe('unknown')
  })
  it('uses the local day, not UTC', () => {
    expect(today(new Date(2026, 11, 22, 0, 30))).toBe('2026-12-22')
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1)
  })
  it('puts the soonest first and ended ones last', () => {
    const ids = byUrgency(
      [
        item({ id: 'ended', boughtOn: '2024-01-01' }),
        item({ id: 'later', warrantyMonths: 36 }),
        item({ id: 'unknown', warrantyMonths: 0 }),
        item({ id: 'soon' }),
      ],
      '2026-12-22',
    ).map((i) => i.id)
    expect(ids).toEqual(['soon', 'later', 'unknown', 'ended'])
  })
})

describe('claim draft', () => {
  const input = { kind: 'service' as const, problem: 'the motor stops after a minute', yourName: 'Asha' }
  it('uses saved details', () => {
    const d = draftClaim(item(), input, '2026-12-22')
    expect(d.subject).toBe('Warranty claim: Trail Mixer Grinder')
    expect(d.body).toContain('the motor stops after a minute.')
    expect(d.body).toContain('Serial number: TMG-778812')
    expect(d.body).toContain('Bought on: 10 Jan 2026')
    expect(d.body).toContain('under warranty until 9 Jan 2027')
    expect(d.body).toContain('I have attached the bill')
    expect(d.body.endsWith('Thank you,\nAsha')).toBe(true)
  })
  it('never claims cover or a bill that isn’t there', () => {
    const d = draftClaim(item({ billId: null, boughtOn: '2024-01-10', serialNo: '' }), input, '2026-12-22')
    expect(d.subject).toBe('Repair request: Trail Mixer Grinder')
    expect(d.body).toContain('warranty ended on 9 Jan 2025')
    expect(d.body).toContain('I do not have the bill')
    expect(d.body).not.toContain('Serial number:')
    const unknown = draftClaim(item({ warrantyMonths: 0 }), input, '2026-12-22')
    expect(unknown.body).toContain('confirm the warranty status')
    expect(unknown.body).not.toContain('under warranty until')
  })
  it('asks the shop for a copy of the bill', () => {
    const d = draftClaim(item({ billId: null }), { ...input, kind: 'bill-copy' }, '2026-12-22')
    expect(d.subject).toContain('Copy of invoice')
    expect(d.body).toContain('Bought from: Sample Electronics')
  })
  it('lists what is missing', () => {
    const missing = claimNeeds(item({ billId: null, serialNo: '' })).filter((n) => !n.ready)
    expect(missing.map((n) => n.label)).toEqual(['Bill or invoice', 'Serial number', 'Service contact'])
  })
  it('makes working links', () => {
    const d = { subject: 'A & B', body: 'one\ntwo' }
    expect(mailtoLink('care@example.com', d)).toBe('mailto:care@example.com?subject=A%20%26%20B&body=one%0D%0Atwo')
    expect(whatsappLink('098765 43210', d)).toBe('https://wa.me/919876543210?text=one%0Atwo')
    expect(whatsappLink('1800 123 4567', d)).toBe('https://wa.me/?text=one%0Atwo')
  })
  it('writes rupees the Indian way', () => {
    expect(rupees(123456)).toBe('₹1,23,456')
    expect(rupees(999.5)).toBe('₹999.50')
  })
})

describe('calendar reminder', () => {
  it('holds the last day and two alerts, in short lines', () => {
    const ics = reminderFile(item({ product: 'Mixer, 750W; blue '.repeat(6) }), new Date('2026-12-22T01:02:03.456Z'))!
    expect(ics).toContain('DTSTART;VALUE=DATE:20270109')
    expect(ics).toContain('DTEND;VALUE=DATE:20270110')
    expect(ics).toContain('DTSTAMP:20261222T010203Z')
    expect(ics).toContain('TRIGGER:-P30D')
    expect(ics).toContain('Mixer\\, 750W\\; blue')
    for (const l of ics.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
  })
  it('needs a date', () => expect(reminderFile(item({ boughtOn: '' }))).toBeNull())
})

describe('storage', () => {
  const bill = (id: string) => ({ id, name: 'bill.jpg', image: new Blob(['picture'], { type: 'image/jpeg' }) })

  it('saves, replaces and removes a bill with its item', async () => {
    const s = await openVault('t1')
    expect(s.lasting).toBe(true)
    await s.create('mango tiger ladder')
    await s.save(item(), bill('b1'))
    await s.save(item({ billId: 'b2' }), bill('b2'))
    expect(await s.bill('b1')).toBeUndefined()
    expect((await s.bill('b2'))?.name).toBe('bill.jpg')
    await s.remove(item({ billId: 'b2' }))
    expect(await s.items()).toEqual([])
    expect(await s.bill('b2')).toBeUndefined()
  })
})
