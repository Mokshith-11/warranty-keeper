import { fromBase64, fromBytes, keyFromSecret, passcodeForms, randomBytes, ROUNDS, seal, tidyPasscode, toBase64, toBytes, unseal } from './crypto'
import type { Store } from './store'
import { emptyDraft, stampOf, type BillFile, type ClaimRecord, type Item } from './types'

/*
 * A backup is a text file. Line 1 says what it is and holds the salt. Line 2 is the sealed list of
 * items, and each line after it is one sealed bill. One bill at a time is all that has to fit in
 * memory, and a file that arrives cut short still gives back every bill it holds.
 */
interface Header {
  app: 'warranty-keeper'
  version: 3
  about: string
  rounds: number
  salt: string
  /** How many sealed lines follow. */
  parts: number
}

const LABEL_2 = 'warranty-keeper backup 2'
/** Ties each line to its place, so lines can't be swapped, repeated or dropped unnoticed. */
const label = (n: number, parts: number) => `warranty-keeper backup 3/${n}/${parts}`
const NOT_OURS = 'That file isn’t a Warranty keeper backup.'
const DAMAGED = 'That backup is damaged, so nothing was restored.'
const WRONG = 'That passcode doesn’t open this backup. Use the one you had when you saved it.'

export interface Backup {
  file: Blob
  items: number
  /** Bill pictures that couldn't be opened here, so they aren't in the file. */
  lostBills: number
}

export async function makeBackup(store: Store, passcode: string): Promise<Backup> {
  const items = await store.items()
  const billIds = items.flatMap((i) => (i.billId ? [i.billId] : []))
  const parts = 1 + billIds.length
  const salt = randomBytes(16)
  const key = await keyFromSecret(tidyPasscode(passcode), salt)
  const line = async (n: number, value: unknown) => {
    const { iv, data } = await seal(key, await toBytes(value), label(n, parts))
    return `${toBase64(iv)}.${toBase64(data)}\n`
  }
  const header: Header = {
    app: 'warranty-keeper', version: 3, about: 'Encrypted backup. Open it in Warranty keeper, under Security and backup.',
    rounds: ROUNDS, salt: toBase64(salt), parts,
  }
  const lines: Blob[] = [new Blob([`${JSON.stringify(header)}\n`, await line(0, items)])]
  let lostBills = 0
  for (const [n, id] of billIds.entries()) {
    const bill = await store.bill(id).catch(() => undefined)
    if (!bill) lostBills++
    // Each line becomes its own Blob, which the browser may keep on disk instead of in memory.
    lines.push(new Blob([await line(n + 1, bill ?? null)]))
  }
  const file = new Blob(lines, { type: 'text/plain' })
  await proveItOpens(file, passcode, items.length, billIds.length - lostBills)
  return { file, items: items.length, lostBills }
}

/** Reads the finished file back with the passcode, so a backup that wouldn't open is never handed over. */
async function proveItOpens(file: Blob, passcode: string, items: number, bills: number) {
  const back = await openLines(file, passcode)
  let found = 0
  for await (const bill of back.bills) if (bill) found++
  if (back.items.length !== items || found !== bills) throw new Error('The backup didn’t pass its check, so it wasn’t saved. Try again.')
}

export interface Restored {
  added: number
  /** Items left alone because the copy here is the same or newer. */
  kept: number
  /** Items whose bill picture was missing or damaged in the file. */
  lostBills: number
}

/** Adds what the file holds. When an item is in both places, the one changed last wins. */
export async function restoreBackup(store: Store, file: Blob, passcode: string): Promise<Restored> {
  const start = await file.slice(0, 4096).text()
  const firstLine = start.slice(0, start.indexOf('\n') + 1)
  const contents = firstLine.includes('"version":3') ? await openLines(file, passcode) : await openOlder(await file.text(), passcode)

  const here = new Map((await store.items()).map((i) => [i.id, i]))
  const items = contents.items.map(cleanItem)
  const total = items.length
  const wanted: Item[] = []
  for (const item of items) {
    const mine = here.get(item.id)
    if (!mine || stampOf(item) > stampOf(mine)) wanted.push(item)
    // Same item, but its picture no longer opens here: take the picture back from the file.
    else if (mine.billId && mine.billId === item.billId && !(await store.bill(mine.billId).catch(() => null))) wanted.push(mine)
  }
  const waiting = new Map(wanted.flatMap((i) => (i.billId ? [[i.billId, i] as const] : [])))
  const done: Restored = { added: 0, kept: total - wanted.length, lostBills: 0 }
  const save = async (item: Item, bill?: BillFile) => {
    try {
      await store.save(item, bill)
      done.added++
    } catch (e) {
      if ((e as Error).name !== 'QuotaExceededError') throw e
      throw new Error(`The phone is out of space. ${done.added} of ${total} items were restored. Free some up, then restore the same file again.`)
    }
  }
  for (const item of wanted) if (!item.billId) await save(item)
  for await (const bill of contents.bills) {
    const item = bill && waiting.get(bill.id)
    if (!item) continue
    waiting.delete(bill.id)
    await save(item, bill)
  }
  for (const item of waiting.values()) {
    done.lostBills++
    await save({ ...item, billId: here.get(item.id)?.billId ?? null })
  }
  return done
}

interface Contents {
  items: Item[]
  /** A null is a bill that didn't open. */
  bills: Iterable<BillFile | null> | AsyncIterable<BillFile | null>
}

const goodBill = (b: unknown): BillFile | null =>
  !!b && typeof (b as BillFile).id === 'string' && (b as BillFile).image instanceof Blob ? (b as BillFile) : null

/** A made-up file could ask for billions of rounds and freeze the phone. */
const saneRounds = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= ROUNDS && (n as number) <= 5_000_000

async function openLines(file: Blob, passcode: string): Promise<Contents> {
  const lines = linesOf(file)
  const next = async () => (await lines.next()).value ?? ''
  let header: Header
  try {
    header = JSON.parse(await next()) as Header
  } catch {
    throw new Error(DAMAGED)
  }
  if (header.app !== 'warranty-keeper') throw new Error(NOT_OURS)
  if (!saneRounds(header.rounds) || !Number.isInteger(header.parts) || header.parts < 1 || header.parts > 100_000) throw new Error(DAMAGED)

  const open = async <T>(key: CryptoKey, text: string, n: number): Promise<T> => {
    const [iv, data] = text.split('.')
    return fromBytes<T>(await unseal(key, { iv: fromBase64(iv!), data: fromBase64(data!) }, label(n, header.parts)))
  }
  const list = await next()
  if (!list) throw new Error(DAMAGED)
  let key: CryptoKey | undefined
  let items: Item[] | undefined
  for (const form of passcodeForms(passcode)) {
    try {
      key = await keyFromSecret(form, fromBase64(header.salt), header.rounds)
      items = await open<Item[]>(key, list, 0)
      break
    } catch {
      /* the next form, or the message below */
    }
  }
  if (!items) throw new Error(WRONG)
  if (!Array.isArray(items)) throw new Error(DAMAGED)
  return {
    items,
    bills: (async function* () {
      for (let n = 1; n < header.parts; n++) {
        const text = await next()
        yield text ? await open(key!, text, n).then(goodBill, () => null) : null
      }
    })(),
  }
}

/** The file's lines, one at a time. Mail apps may change line endings, so both kinds work. */
async function* linesOf(file: Blob): AsyncGenerator<string, void> {
  const STEP = 1 << 20
  let rest = ''
  for (let at = 0; at < file.size; at += STEP) {
    // The file is plain ASCII, so a slice never splits a letter.
    const found = (rest + (await file.slice(at, at + STEP).text())).split('\n')
    rest = found.pop()!
    for (const line of found) yield line.trim()
  }
  if (rest.trim()) yield rest.trim()
}

/* Backups from before version 1.0: one JSON object. They still open. */

async function openOlder(text: string, passcode: string): Promise<Contents> {
  let file: Record<string, unknown>
  try {
    file = JSON.parse(text)
  } catch {
    throw new Error(NOT_OURS)
  }
  if (file?.app !== 'warranty-keeper') throw new Error(NOT_OURS)
  if (file.version !== 1 && file.version !== 2) throw new Error('That backup is from a newer version of the app.')
  const { items, bills } = file.version === 1 ? openOld(file) : await openSealed(file, passcode)
  // The whole file is here already, so a damaged one is refused before anything changes.
  if (bills.some((b) => !goodBill(b))) throw new Error(DAMAGED)
  items.map(cleanItem)
  return { items, bills }
}

async function openSealed(file: Record<string, unknown>, passcode: string): Promise<{ items: Item[]; bills: BillFile[] }> {
  if (!saneRounds(file.rounds)) throw new Error(DAMAGED)
  let salt, sealed
  try {
    salt = fromBase64(file.salt as string)
    sealed = { iv: fromBase64(file.iv as string), data: fromBase64(file.data as string) }
  } catch {
    throw new Error(DAMAGED)
  }
  let bytes: Uint8Array | undefined
  for (const form of passcodeForms(passcode)) bytes ??= await unseal(await keyFromSecret(form, salt, file.rounds), sealed, LABEL_2).catch(() => undefined)
  if (!bytes) throw new Error(WRONG)
  try {
    const contents = fromBytes<{ items: Item[]; bills: BillFile[] }>(bytes)
    if (Array.isArray(contents.items) && Array.isArray(contents.bills)) return contents
  } catch {
    /* falls through to the same message */
  }
  throw new Error(DAMAGED)
}

/** The first version of the app did not encrypt them. */
function openOld(file: Record<string, unknown>): { items: Item[]; bills: BillFile[] } {
  const { items, bills } = file as { items?: Item[]; bills?: OldBill[] }
  if (!Array.isArray(items) || !Array.isArray(bills)) throw new Error(NOT_OURS)
  return {
    items,
    bills: bills.map((b) => ({
      id: b.id,
      name: String(b.name ?? 'bill'),
      image: unpack(b.image),
      ...(b.original ? { original: unpack(b.original) } : {}),
    })),
  }
}
interface OldBlob { type: string; base64: string }
interface OldBill { id: string; name: string; image: OldBlob; original?: OldBlob }

function unpack(p: OldBlob): Blob {
  if (!p || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(p.type)) throw new Error(DAMAGED)
  try {
    return new Blob([fromBase64(p.base64) as BlobPart], { type: p.type })
  } catch {
    throw new Error(DAMAGED)
  }
}

/** Takes only the fields this app knows, each checked for its type. */
function cleanItem(raw: Item): Item {
  if (!raw || typeof raw.id !== 'string' || typeof raw.product !== 'string') throw new Error(DAMAGED)
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    ...emptyDraft,
    id: raw.id,
    product: raw.product,
    shop: text(raw.shop),
    boughtOn: /^\d{4}-\d{2}-\d{2}$/.test(text(raw.boughtOn)) ? raw.boughtOn : '',
    price: typeof raw.price === 'number' ? raw.price : null,
    invoiceNo: text(raw.invoiceNo),
    serialNo: text(raw.serialNo),
    warrantyMonths: Number.isInteger(raw.warrantyMonths) && raw.warrantyMonths > 0 ? raw.warrantyMonths : 0,
    supportEmail: text(raw.supportEmail),
    supportPhone: text(raw.supportPhone),
    notes: text(raw.notes),
    billId: typeof raw.billId === 'string' && raw.billId ? raw.billId : null,
    claims: Array.isArray(raw.claims) ? raw.claims.filter((c: ClaimRecord) => c && typeof c.text === 'string') : [],
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    ...(typeof raw.changedAt === 'number' ? { changedAt: raw.changedAt } : {}),
  }
}
