import { fromBase64, fromBytes, keyFromSecret, randomBytes, ROUNDS, seal, toBase64, toBytes, unseal } from './crypto'
import type { Store } from './store'
import { emptyDraft, type BillFile, type ClaimRecord, type Item } from './types'

/** The whole file: only the format, the salt and the round count are readable without the passcode. */
interface BackupFile {
  app: 'warranty-keeper'
  version: 2
  rounds: number
  salt: string
  iv: string
  data: string
}
interface Contents {
  items: Item[]
  bills: BillFile[]
}

const LABEL = 'warranty-keeper backup 2'
const NOT_OURS = 'That file isn’t a Warranty keeper backup.'
const DAMAGED = 'That backup is damaged, so nothing was restored.'

export async function makeBackup(store: Store, passcode: string): Promise<string> {
  const items = await store.items()
  const bills: BillFile[] = []
  for (const { billId } of items) {
    const bill = billId ? await store.bill(billId) : undefined
    if (bill) bills.push(bill)
  }
  const salt = randomBytes(16)
  const key = await keyFromSecret(passcode, salt)
  const { iv, data } = await seal(key, await toBytes({ items, bills } satisfies Contents), LABEL)
  const file: BackupFile = {
    app: 'warranty-keeper', version: 2, rounds: ROUNDS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data),
  }
  return JSON.stringify(file)
}

/** Adds what the file holds. An item that is already here is replaced by the file's copy. */
export async function restoreBackup(store: Store, text: string, passcode: string): Promise<number> {
  const file = readFile(text)
  const contents = file.version === 1 ? openOld(file) : await openSealed(file as unknown as BackupFile, passcode)
  const bills = new Map<string, BillFile>()
  for (const b of contents.bills) {
    if (!b || typeof b.id !== 'string' || !(b.image instanceof Blob)) throw new Error(DAMAGED)
    bills.set(b.id, b)
  }
  // Check the whole file first, so a damaged one changes nothing.
  const items = contents.items.map((raw) => cleanItem(raw, bills))
  for (const item of items) await store.save(item, item.billId ? bills.get(item.billId) : undefined)
  return items.length
}

function readFile(text: string): Record<string, unknown> {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(NOT_OURS)
  }
  if (data?.app !== 'warranty-keeper') throw new Error(NOT_OURS)
  if (data.version !== 1 && data.version !== 2) throw new Error('That backup is from a newer version of the app.')
  return data
}

async function openSealed(file: BackupFile, passcode: string): Promise<Contents> {
  // A made-up file could ask for billions of rounds and freeze the phone.
  if (!Number.isInteger(file.rounds) || file.rounds < ROUNDS || file.rounds > 5_000_000) throw new Error(DAMAGED)
  let key: CryptoKey
  let sealed
  try {
    key = await keyFromSecret(passcode, fromBase64(file.salt), file.rounds)
    sealed = { iv: fromBase64(file.iv), data: fromBase64(file.data) }
  } catch {
    throw new Error(DAMAGED)
  }
  let bytes: Uint8Array
  try {
    bytes = await unseal(key, sealed, LABEL)
  } catch {
    throw new Error('That passcode doesn’t open this backup. Use the one you had when you saved it.')
  }
  try {
    const contents = fromBytes<Contents>(bytes)
    if (Array.isArray(contents.items) && Array.isArray(contents.bills)) return contents
  } catch {
    /* falls through to the same message */
  }
  throw new Error(DAMAGED)
}

/** Backups from the first version of the app were not encrypted. They still open. */
function openOld(file: Record<string, unknown>): Contents {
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

function cleanItem(raw: Item, bills: Map<string, BillFile>): Item {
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
    billId: raw.billId && bills.has(raw.billId) ? raw.billId : null,
    claims: Array.isArray(raw.claims) ? raw.claims.filter((c: ClaimRecord) => c && typeof c.text === 'string') : [],
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
  }
}
