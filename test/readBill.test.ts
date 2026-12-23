import { describe, expect, it } from 'vitest'
import { datesIn, readBill, rupeesFromWords, warrantyIn } from '../src/lib/readBill'

const TODAY = '2026-12-22'

describe('dates on bills', () => {
  it.each([
    ['Date: 05/03/2026', '2026-03-05'],
    ['Dt 5-3-26', '2026-03-05'],
    ['12.11.2025', '2025-11-12'],
    ['14-Aug-2026', '2026-08-14'],
    ['14 August 2026', '2026-08-14'],
    ['Sept 3, 2026', '2026-09-03'],
    ['2026-07-09', '2026-07-09'],
    ['03/25/2026', '2026-03-25'],
  ])('%s', (line, day) => expect(datesIn(line)).toContain(day))
  it('ignores impossible ones', () => {
    expect(datesIn('31/02/2026')).toEqual([])
    expect(datesIn('GST 33/45/2026')).toEqual([])
  })
  it('prefers the invoice date and skips due and future dates', () => {
    const text = 'Order Date: 01/11/2026\nDue date 30/11/2026\nInvoice Date: 03/11/2026\nWarranty valid till 02/11/2027'
    expect(readBill(text, TODAY).boughtOn).toBe('2026-11-03')
  })
})

describe('two columns on one line', () => {
  it('goes by the words just before each date', () => {
    expect(readBill('Order Date: 09.10.2026 Invoice Date : 10.10.2026', TODAY).boughtOn).toBe('2026-10-10')
    expect(readBill('Invoice Date: 10.10.2026 Due Date: 20.10.2026', TODAY).boughtOn).toBe('2026-10-10')
  })
})

describe('price', () => {
  it('takes the grand total, not tax or subtotal', () => {
    const text = 'Sub Total 1,270.34\nCGST 9% 114.33\nTotal Tax 228.66\nGrand Total Rs. 1,499.00'
    expect(readBill(text, TODAY).price).toBe(1499)
  })
  it('trusts the amount in words over a misread rupee sign', () => {
    const text = 'Grand Total 21,499.00\nRupees One Thousand Four Hundred Ninety Nine Only'
    expect(readBill(text, TODAY).price).toBe(1499)
  })
  it('reads Indian words', () => {
    expect(rupeesFromWords('One Lakh Twenty-Three Thousand Four Hundred and Fifty Six')).toBe(123456)
    expect(rupeesFromWords('banana')).toBeNull()
  })
  it('leaves the price out when no line names a total', () => {
    expect(readBill('Pin 600001\nPhone 04412345', TODAY).price).toBeUndefined()
  })
})

describe('other details', () => {
  it('reads warranty lengths', () => {
    expect(warrantyIn('1 Year Manufacturer Warranty')).toBe(12)
    expect(warrantyIn('Warranty: 18 months')).toBe(18)
    expect(warrantyIn('Two years guarantee')).toBe(24)
    expect(warrantyIn('No warranty on 1 year old goods')).toBeNull()
    expect(warrantyIn('Delivery in 2 months')).toBeNull()
  })
  it('does not take a table heading for a serial number', () => {
    expect(readBill('Sr No Item Qty\n1 Kettle 1', TODAY).serialNo).toBeUndefined()
  })
  it('reads a whole shop bill', () => {
    const text = `TAX INVOICE
Sample Electronics
12 Example Street, Chennai 600001
GSTIN: 33ABCDE1234F1Z5
Invoice No: SE/2026/0187   Date: 14/08/2026
S.No Description HSN Qty Rate Amount
1 Boltline 20W Fast Charger 8504 1 1,270.34 1,270.34
Serial No: BL20-0045871
CGST 9% 114.33
SGST 9% 114.33
Grand Total 1,499.00
Rupees One Thousand Four Hundred Ninety Nine Only
1 year warranty from date of purchase`
    expect(readBill(text, TODAY)).toEqual({
      shop: 'Sample Electronics',
      invoiceNo: 'SE/2026/0187',
      boughtOn: '2026-08-14',
      product: 'Boltline 20W Fast Charger',
      serialNo: 'BL20-0045871',
      price: 1499,
      warrantyMonths: 12,
    })
  })
  it('keeps a model number and drops the quantity', () => {
    expect(readBill('Item Qty Amount\nNova Phone 15 1 79,900.00', TODAY).product).toBe('Nova Phone 15')
    expect(readBill('Item   Qty   Amount\nNova Phone 15   1   79,900.00', TODAY).product).toBe('Nova Phone 15')
  })
  it('skips stray letters read from a printed line', () => {
    expect(readBill('Description  Qty  Amount\nLm eT TN\n1   Demo Kettle   1   999.00', TODAY).product).toBe('Demo Kettle')
  })
  it('returns nothing for a photo with no bill in it', () => {
    expect(readBill('', TODAY)).toEqual({})
    expect(readBill('~~ | . -', TODAY)).toEqual({})
  })
})
