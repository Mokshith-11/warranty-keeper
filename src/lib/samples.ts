import { addDays, addMonths, showDay } from './dates'
import type { Day, Item } from './types'
import { emptyDraft } from './types'

interface SampleBill {
  shop: string
  place: string
  invoiceNo: string
  boughtOn: Day
  product: string
  serialNo: string
  price: number
  words: string
  warranty: string
}

/** Invented shops, products and numbers. Dates follow today, so each state always shows. */
export function sampleBills(today: Day): { bill: SampleBill; item: Partial<Item> }[] {
  const make = (bill: SampleBill, warrantyMonths: number, extra: Partial<Item> = {}) => ({
    bill,
    item: { ...emptyDraft, ...bill, warrantyMonths, ...extra } as Partial<Item>,
  })
  return [
    make(
      {
        shop: 'Sample Electronics', place: '12 Example Street, Chennai', invoiceNo: 'SE/0187',
        boughtOn: addDays(addMonths(today, -12), 19), product: 'Boltline 65W Laptop Charger',
        serialNo: 'BL65-0045871', price: 2499, words: 'Two Thousand Four Hundred Ninety Nine', warranty: '1 year warranty',
      },
      12,
      { supportEmail: 'care@boltline.example' },
    ),
    make(
      {
        shop: 'Demo Home Store', place: '4 Test Road, Nellore', invoiceNo: 'DHS-2291',
        boughtOn: addMonths(today, -5), product: 'Kaveri 750W Mixer Grinder',
        serialNo: 'KVR750-22018', price: 3890, words: 'Three Thousand Eight Hundred Ninety', warranty: '2 years warranty',
      },
      24,
    ),
    make(
      {
        shop: 'Placeholder Mobiles', place: '88 Sample Nagar, Chennai', invoiceNo: 'PM/5520',
        boughtOn: addMonths(today, -15), product: 'Tarang Bluetooth Speaker',
        serialNo: 'TRG-991204', price: 1799, words: 'One Thousand Seven Hundred Ninety Nine', warranty: '1 year warranty',
      },
      12,
    ),
  ]
}

/** Marks an item as a sample, so the app never asks to back it up. */
export const SAMPLE_NOTE = 'Sample item'

export function drawSampleBill(b: SampleBill): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = 1000
  c.height = 1180
  const x = c.getContext('2d')!
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.fillStyle = '#1b1b1b'
  const put = (text: string, left: number, y: number, size = 28, bold = false, align: CanvasTextAlign = 'left') => {
    x.font = `${bold ? '700' : '400'} ${size}px Arial, Helvetica, sans-serif`
    x.textAlign = align
    x.fillText(text, left, y)
  }
  const rule = (y: number) => x.fillRect(60, y, 880, 2)
  const amount = b.price.toLocaleString('en-IN', { minimumFractionDigits: 2 })
  put(b.shop, 60, 100, 46, true)
  put(b.place, 60, 145)
  put('SAMPLE BILL', 940, 100, 28, true, 'right')
  rule(180)
  put(`Invoice No: ${b.invoiceNo}`, 60, 235)
  put(`Invoice Date: ${showDay(b.boughtOn)}`, 60, 280)
  rule(320)
  put('Description', 60, 370, 28, true)
  put('Qty', 700, 370, 28, true)
  put('Amount', 940, 370, 28, true, 'right')
  rule(395)
  put(b.product, 60, 450)
  put('1', 700, 450)
  put(amount, 940, 450, 28, false, 'right')
  put(`Serial No: ${b.serialNo}`, 60, 500)
  rule(560)
  put('Grand Total', 60, 620, 34, true)
  put(amount, 940, 620, 34, true, 'right')
  put(`Rupees ${b.words} Only`, 60, 680)
  rule(720)
  put(`${b.warranty} from the date of purchase.`, 60, 780)
  put('Keep this bill for warranty service.', 60, 825)
  return new Promise((ok, fail) => c.toBlob((o) => (o ? ok(o) : fail(new Error('The sample couldn’t be drawn.'))), 'image/jpeg', 0.85))
}
