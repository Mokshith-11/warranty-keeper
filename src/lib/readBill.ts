import { isRealDay, toDay } from './dates'
import type { Day, ItemDraft } from './types'

/**
 * Turns the raw text of a bill into form values. It only fills what it finds a
 * reason for. Everything it returns is a suggestion that the person checks.
 */
export type BillReading = Partial<
  Pick<
    ItemDraft,
    'product' | 'shop' | 'boughtOn' | 'price' | 'invoiceNo' | 'serialNo' | 'warrantyMonths' | 'supportEmail'
  >
>

const MONTH_NAMES = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

export function readBill(text: string, today: Day): BillReading {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const out: BillReading = {}
  const set = <K extends keyof BillReading>(key: K, value: BillReading[K] | null) => {
    if (value !== null && value !== undefined && value !== '') out[key] = value
  }
  set('boughtOn', findDate(lines, today))
  set('price', findPrice(lines))
  set('invoiceNo', findCode(lines, INVOICE_LABEL))
  set('serialNo', findCode(lines, SERIAL_LABEL))
  set('shop', findShop(columns(text), lines))
  set('product', findProduct(columns(text)))
  set('warrantyMonths', findWarranty(lines))
  set('supportEmail', findSupportEmail(lines))
  return out
}

/* Dates */

export const datesIn = (line: string): Day[] => datesAt(line).map((d) => d.day)

function datesAt(line: string): { day: Day; at: number }[] {
  const found: { day: Day; at: number }[] = []
  let at = 0
  const add = (y: number, m: number, d: number) => {
    if (y < 100) y += 2000
    if (isRealDay(y, m, d)) found.push({ day: toDay(y, m, d), at })
  }
  for (const m of line.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    at = m.index
    add(+m[1]!, +m[2]!, +m[3]!)
  }
  for (const m of line.matchAll(/(?<![\d/.-])(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4}|\d{2})(?![\d/-])/g)) {
    // Indian bills put the day first. Only 03/25/2026, which can't be day first, is read the other way.
    at = m.index
    const [a, b, y] = [+m[1]!, +m[2]!, +m[3]!]
    if (b > 12 && a <= 12) add(y, a, b)
    else add(y, b, a)
  }
  for (const m of line.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\-./]*([a-z]{3,9})[\s\-.,/']*(\d{4}|\d{2})\b/gi)) {
    at = m.index
    const month = monthNumber(m[2]!)
    if (month) add(+m[3]!, month, +m[1]!)
  }
  for (const m of line.matchAll(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi)) {
    at = m.index
    const month = monthNumber(m[1]!)
    if (month) add(+m[3]!, month, +m[2]!)
  }
  return found.sort((a, b) => a.at - b.at)
}

function monthNumber(word: string): number {
  const w = word.toLowerCase()
  const full = 'january february march april may june july august september october november december sept'.split(' ')
  const i = full.findIndex((name) => name === w || (w.length === 3 && name.startsWith(w)))
  return i === 12 ? 9 : i >= 0 ? i + 1 : MONTH_NAMES.indexOf(w) + 1
}

function findDate(lines: string[], today: Day): Day | null {
  let best: { day: Day; score: number } | null = null
  lines.forEach((line, i) => {
    let from = 0
    for (const { day, at } of datesAt(line)) {
      // Two columns can put two dates on one line, so each date goes by the words just before it.
      const before = line.slice(from, at)
      from = at + 1
      if (day > today || day < '2000-01-01') continue
      const above = datesIn(lines[i - 1] ?? '').length ? '' : (lines[i - 1] ?? '')
      const label = /[a-z]{2}/i.test(before) ? before : above
      let score = 1
      if (/\b(invoice|bill)\s*(date|dt)\b/i.test(label)) score = 6
      else if (/\b(due|expiry|exp|valid|mfg|manufactur|print|delivery|warranty)/i.test(label)) score = 0
      else if (/\b(order|purchase)\s*(date|dt)\b/i.test(label)) score = 4
      else if (/\b(date|dated|dt)\b/i.test(label)) score = 3
      if (!best || score > best.score) best = { day, score }
    }
  })
  const found = best as { day: Day; score: number } | null
  return found && found.score > 0 ? found.day : null
}

/* Price */

const AMOUNT = /(?<![\d.,A-Za-z])(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+\.\d{2}|\d{2,7})(?![\d,]|\.\d|[A-Za-z%])/g

function amountsIn(line: string): number[] {
  const cleaned = line.replace(/(?:₹|\bRs\.?|\bINR)\s*/gi, ' ')
  return [...cleaned.matchAll(AMOUNT)].map((m) => Number(m[1]!.replace(/,/g, ''))).filter((n) => n > 0)
}

const TOTAL_LABELS: [RegExp, number][] = [
  [/\bgrand\s*total\b/i, 6],
  [/\b(net|total)\s*(amount\s*)?(payable|due)\b/i, 5],
  [/\b(invoice|bill)\s*(value|amount|total)\b/i, 5],
  [/\b(amount|total)\s*paid\b/i, 4],
  [/\btotal\s*(amount|value)?\b/i, 3],
  [/\bamount\b/i, 1],
]

function findPrice(lines: string[]): number | null {
  const inWords = findAmountInWords(lines)
  if (inWords) return inWords
  let best: { value: number; score: number } | null = null
  lines.forEach((line, i) => {
    if (/\b(sub\s*-?\s*total|taxable|total\s*(tax|qty|items|discount|savings?|gst))\b/i.test(line)) return
    const score = TOTAL_LABELS.find(([label]) => label.test(line))?.[1]
    if (!score) return
    let amounts = amountsIn(line)
    // A bare label with its figure on the next line.
    if (!amounts.length && !/\d/.test(line)) amounts = amountsIn(lines[i + 1] ?? '')
    if (!amounts.length) return
    // The last figure on a total line is the total. The ones before it are tax.
    const value = amounts[amounts.length - 1]!
    if (!best || score > best.score || (score === best.score && value > best.value)) best = { value, score }
  })
  return (best as { value: number } | null)?.value ?? null
}

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}

/** "One Lakh Twenty Three Thousand Four Hundred" to 123400, or null if any word is unknown. */
export function rupeesFromWords(phrase: string): number | null {
  const words = phrase.toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ')
  let total = 0
  let group = 0
  let seen = false
  for (const word of words) {
    if (word === 'and') continue
    if (word in WORDS) group += WORDS[word]!
    else if (word === 'hundred') group = (group || 1) * 100
    else if (word === 'thousand' || word === 'lakh' || word === 'lakhs' || word === 'crore' || word === 'crores') {
      total += (group || 1) * (word === 'thousand' ? 1e3 : word.startsWith('lakh') ? 1e5 : 1e7)
      group = 0
    } else return null
    seen = true
  }
  return seen ? total + group : null
}

/**
 * Many Indian bills spell the total out. That line is the safest source, because
 * text readers often take the ₹ sign for a digit and turn ₹1,499 into 21,499.
 */
function findAmountInWords(lines: string[]): number | null {
  for (let i = 0; i < lines.length; i++) {
    const joined = `${lines[i]} ${lines[i + 1] ?? ''}`
    const m =
      joined.match(/(?:rupees|\binr|\brs\.?)\s+([a-z][a-z\s-]+?)\s*(?:\band\s+([a-z\s-]+?)\s+paise\s*)?\bonly\b/i) ??
      joined.match(/\bin\s+words\s*:?\s*(?:rupees\s+)?([a-z][a-z\s-]+?)\s*(?:rupees\s*)?(?:\band\s+([a-z\s-]+?)\s+paise\s*)?\bonly\b/i)
    if (!m) continue
    const rupees = rupeesFromWords(m[1]!)
    if (!rupees) continue
    const paise = m[2] ? rupeesFromWords(m[2]) : 0
    return rupees + (paise ?? 0) / 100
  }
  return null
}

/* Invoice and serial numbers */

const INVOICE_LABEL =
  /\b(?:(?:tax\s+)?invoice|bill|receipt|cash\s*memo)\s*(?:number\b|num\b|no\b|#)\s*[.:#-]*\s*/i
const SERIAL_LABEL = /\b(?:serial\s*(?:number|num|no)?|s\/n|sr\.?\s*no|imei(?:\s*(?:no|number|1))?)\b\s*[.:#-]*\s*/i

function findCode(lines: string[], label: RegExp): string | null {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(label)
    if (!m) continue
    const rest = lines[i]!.slice(m.index! + m[0].length)
    // "Sr No  Item  Qty" is a table heading, so the value has to come straight after the label.
    for (const source of rest ? [rest] : [lines[i + 1] ?? '']) {
      const code = source.match(/^[A-Z0-9][A-Z0-9/_-]{2,}/i)?.[0].replace(/[-/_]+$/, '')
      if (code && /\d/.test(code) && !datesIn(code).length) return code
    }
  }
  return null
}

/* Shop */

const NOT_A_SHOP =
  /\b(tax|invoice|bill|receipt|memo|original|duplicate|triplicate|recipient|gstin|gst|phone|mobile|mob|ph|date|order|page|customer|www|email|e-mail|copy|cash|welcome|address)\b|@|https?:/i

const columns = (text: string): string[][] =>
  text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => l.trim().split(/\s{3,}/))

function findShop(rows: string[][], lines: string[]): string | null {
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r]!.length; c++) {
      const m = rows[r]![c]!.match(/\b(?:sold\s*by|seller(?:\s*name)?)\b\s*[:.-]*\s*(.*)$/i)
      if (!m) continue
      // The name follows the label, or sits under it in the same column.
      const under = rows[r + 1] ?? []
      const name = tidyName(m[1] || (under[c] ?? under[0] ?? ''))
      if (name) return name
    }
  }
  for (const line of lines.slice(0, 5)) {
    if (NOT_A_SHOP.test(line) || /\d{3,}/.test(line)) continue
    const name = tidyName(line)
    if (name) return name
  }
  return null
}

function tidyName(raw: string): string {
  const name = raw
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/[\s,;:|*_-]+$/, '')
    .split(/\s*[,|]\s*/)[0]!
    .trim()
  const letters = name.replace(/[^A-Za-z]/g, '').length
  return letters >= 4 && letters / name.length > 0.6 ? name.slice(0, 60) : ''
}

/* Product */

const TABLE_HEAD = /\b(description|particulars|item\s*name|product(?:\s*name)?|items?)\b/i
const OTHER_HEADS = /\b(qty|quantity|rate|price|amount|amt|total|hsn|mrp)\b/i
const NOT_A_PRODUCT = /\b(total|cgst|sgst|igst|discount|round\s*off|shipping|delivery|serial|s\/n|imei|warranty|hsn|qty)\b/i

function findProduct(rows: string[][]): string | null {
  const joined = rows.map((r) => r.join(' '))
  for (const line of joined) {
    const direct = line.match(/^(?:product|item|model)(?:\s*name)?\s*:\s*(.+)$/i)
    if (direct) return productIn([direct[1]!])
  }
  for (let i = 0; i < rows.length; i++) {
    // A heading can break over two lines when the bill is a little tilted.
    if (!TABLE_HEAD.test(joined[i]!) || !OTHER_HEADS.test(`${joined[i]} ${joined[i + 1] ?? ''}`)) continue
    const below = rows.slice(i + 1, i + 6).filter((r) => !NOT_A_PRODUCT.test(r.join(' ')))
    // The real row carries a price. A printed line read as stray letters doesn't.
    const priced = below.filter((r) => /\d[\d,]*\.\d{2}\b|\d,\d{3}\b/.test(r.join(' ')))
    for (const row of [...priced, ...below]) {
      const name = productIn(row)
      if (name) return name
    }
  }
  return null
}

function productIn(row: string[]): string | null {
  for (const cell of row) {
    let name = cell
      .replace(/[|\]\[{}]/g, ' ')
      .replace(/^\s*\d{1,2}[.)\s]+(?=\S)/, '') // row number
      .trim()
    const priced = name.search(/\s(?:₹|Rs\.?|INR)?\s*\d[\d,]*\.\d{2}\b/i)
    if (priced > 0) {
      // The columns ran together, so take off the price, then the quantity and tax code before it.
      name = name.slice(0, priced).replace(/\s+\d{4,8}(\s+\d{1,3})?$|\s+\d{1,3}$/, '')
    }
    name = name.replace(/\s+/g, ' ').replace(/[\s,;:|-]+$/, '')
    if (name.replace(/[^A-Za-z]/g, '').length >= 4) return name.slice(0, 90)
  }
  return null
}

/* Warranty */

export function warrantyIn(line: string): number | null {
  if (!/warrant|guarant/i.test(line)) return null
  if (/\b(no|without)\s+(warrant|guarant)/i.test(line)) return null
  const m = line.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|ten)\s*(?:\(\w+\)\s*)?-?\s*(years?|yrs?|months?|mths?)\b/i)
  if (!m) return null
  const n = /\d/.test(m[1]!) ? Number(m[1]) : WORDS[m[1]!.toLowerCase()]!
  const months = /^y/i.test(m[2]!) ? n * 12 : n
  return months > 0 && months <= 300 ? months : null
}

function findWarranty(lines: string[]): number | null {
  for (const line of lines) {
    const months = warrantyIn(line)
    if (months) return months
  }
  return null
}

/* Support contact */

function findSupportEmail(lines: string[]): string | null {
  for (const line of lines) {
    if (!/support|service|care|warranty/i.test(line)) continue
    const m = line.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)
    if (m) return m[0].toLowerCase()
  }
  return null
}
