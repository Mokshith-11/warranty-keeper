import { openDB } from 'idb'
import {
  cleanRecoveryCode, fromBytes, importDataKey, keyFromSecret, newRecoveryCode, randomBytes, ROUNDS, seal, toBytes, unseal,
  type Sealed,
} from './crypto'
import type { BillFile, Item } from './types'

/** What the screens use. They never see a key, a passcode or a sealed record. */
export interface Store {
  /** False when the browser refused storage and items vanish on closing the page. */
  lasting: boolean
  items(): Promise<Item[]>
  bill(id: string): Promise<BillFile | undefined>
  save(item: Item, bill?: BillFile): Promise<void>
  remove(item: Item): Promise<void>
  setting(name: string): Promise<string>
  setSetting(name: string, value: string): Promise<void>
}

/**
 * One random key seals all data. That key is itself sealed twice: once by the passcode
 * and once by the recovery code. Changing the passcode reseals only the key.
 */
interface VaultRecord {
  id: 'vault'
  version: 1
  rounds: number
  byPasscode: Sealed & { salt: Uint8Array }
  byRecovery: Sealed & { salt: Uint8Array }
  wrongTries: number
  /** No try is accepted before this time (milliseconds). */
  waitUntil: number
}

type Kind = 'items' | 'bills' | 'settings'
interface SealedRecord extends Sealed {
  /** "items/…", "bills/…" or "settings/…". Only random ids and setting names show here. */
  id: string
}

type Write = { put: SealedRecord | VaultRecord } | { remove: string }

/** The plain storage underneath: a browser database, or memory when that is refused. */
interface Shelf {
  lasting: boolean
  get(id: string): Promise<unknown>
  all(kind: Kind): Promise<SealedRecord[]>
  /** All of it happens, or none of it. */
  write(changes: Write[]): Promise<void>
  /** Items saved by the first version of the app, before it had a lock. */
  oldItems(): Promise<{ items: Item[]; bills: BillFile[] }>
  forgetOld(): Promise<void>
  erase(): Promise<void>
}

export class WrongSecret extends Error {}
export class TooManyTries extends Error {
  constructor(readonly seconds: number) {
    super(`Too many wrong tries. Try again in ${seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`}.`)
  }
}
export class Locked extends Error {}

const FREE_TRIES = 5
const waitAfter = (tries: number) => (tries < FREE_TRIES ? 0 : Math.min(30 * 2 ** (tries - FREE_TRIES), 3600))

export class Vault implements Store {
  #key: CryptoKey | null = null
  constructor(private shelf: Shelf) {}

  get lasting() {
    return this.shelf.lasting
  }
  get open() {
    return !!this.#key
  }
  async exists() {
    return !!(await this.#record())
  }
  lock() {
    this.#key = null
  }

  /** First use. Returns the recovery code, which is shown once and stored nowhere. */
  async create(passcode: string): Promise<string> {
    if (await this.exists()) throw new Error('A vault already exists.')
    const raw = randomBytes(32)
    const code = newRecoveryCode()
    try {
      const key = await importDataKey(raw)
      const old = await this.shelf.oldItems()
      const writes: Write[] = [
        {
          put: {
            id: 'vault', version: 1, rounds: ROUNDS,
            byPasscode: await sealKey(raw, passcode, 'passcode'),
            byRecovery: await sealKey(raw, cleanRecoveryCode(code), 'recovery'),
            wrongTries: 0, waitUntil: 0,
          },
        },
      ]
      for (const item of old.items) writes.push({ put: await sealed(key, 'items', item.id, item) })
      for (const bill of old.bills) writes.push({ put: await sealed(key, 'bills', bill.id, bill) })
      await this.shelf.write(writes)
      // Only now that the sealed copies are safely written do the readable ones go.
      await this.shelf.forgetOld()
      this.#key = key
      return code
    } finally {
      raw.fill(0)
    }
  }

  async unlock(passcode: string): Promise<void> {
    const raw = await this.#rawKey('byPasscode', passcode)
    this.#key = await importDataKey(raw)
    raw.fill(0)
  }

  /** Checks the passcode without changing anything. Used before a backup leaves the app. */
  async check(passcode: string): Promise<void> {
    ;(await this.#rawKey('byPasscode', passcode)).fill(0)
  }

  async changePasscode(current: string, next: string): Promise<void> {
    await this.#reseal(await this.#rawKey('byPasscode', current), next)
  }

  async recover(code: string, next: string): Promise<void> {
    const raw = await this.#rawKey('byRecovery', cleanRecoveryCode(code))
    const key = await importDataKey(raw)
    await this.#reseal(raw, next)
    this.#key = key
  }

  /** Deletes every item, bill and key. Nothing can bring them back except a backup. */
  async erase(): Promise<void> {
    this.lock()
    await this.shelf.erase()
  }

  async items() {
    const key = this.#need()
    const records = await this.shelf.all('items')
    return Promise.all(records.map(async (r) => fromBytes<Item>(await unseal(key, r, r.id))))
  }
  async bill(id: string) {
    return this.#read<BillFile>('bills', id)
  }
  async save(item: Item, bill?: BillFile) {
    const key = this.#need()
    const before = await this.#read<Item>('items', item.id)
    const writes: Write[] = [{ put: await sealed(key, 'items', item.id, item) }]
    if (bill) writes.push({ put: await sealed(key, 'bills', bill.id, bill) })
    if (before?.billId && before.billId !== item.billId) writes.push({ remove: `bills/${before.billId}` })
    await this.shelf.write(writes)
  }
  async remove(item: Item) {
    this.#need()
    await this.shelf.write([{ remove: `items/${item.id}` }, ...(item.billId ? [{ remove: `bills/${item.billId}` }] : [])])
  }
  async setting(name: string) {
    return (await this.#read<string>('settings', name)) ?? ''
  }
  async setSetting(name: string, value: string) {
    await this.shelf.write([{ put: await sealed(this.#need(), 'settings', name, value) }])
  }

  async #read<T>(kind: Kind, id: string): Promise<T | undefined> {
    const key = this.#need()
    const record = (await this.shelf.get(`${kind}/${id}`)) as SealedRecord | undefined
    return record && fromBytes<T>(await unseal(key, record, `${kind}/${id}`))
  }
  #need(): CryptoKey {
    if (!this.#key) throw new Locked('The app is locked.')
    return this.#key
  }
  async #record() {
    return (await this.shelf.get('vault')) as VaultRecord | undefined
  }

  async #rawKey(by: 'byPasscode' | 'byRecovery', secret: string): Promise<Uint8Array> {
    const vault = await this.#record()
    if (!vault) throw new Error('There is no vault yet.')
    const wait = Math.ceil((vault.waitUntil - Date.now()) / 1000)
    // The cap covers a phone whose clock was moved back.
    if (wait > 0 && wait <= 3600) throw new TooManyTries(wait)
    // Counted before the check, so closing the app mid-try doesn't give a free one.
    const wrongTries = vault.wrongTries + 1
    const pause = waitAfter(wrongTries)
    await this.shelf.write([{ put: { ...vault, wrongTries, waitUntil: pause ? Date.now() + pause * 1000 : 0 } }])
    let raw: Uint8Array
    try {
      const key = await keyFromSecret(secret, vault[by].salt, vault.rounds)
      raw = await unseal(key, vault[by], `vault/${by === 'byPasscode' ? 'passcode' : 'recovery'}`)
    } catch {
      if (pause) throw new TooManyTries(pause)
      throw new WrongSecret(by === 'byPasscode' ? 'That passcode isn’t right.' : 'That recovery code isn’t right.')
    }
    await this.shelf.write([{ put: { ...vault, wrongTries: 0, waitUntil: 0 } }])
    return raw
  }

  async #reseal(raw: Uint8Array, next: string) {
    try {
      const byPasscode = await sealKey(raw, next, 'passcode')
      const vault = (await this.#record())!
      await this.shelf.write([{ put: { ...vault, rounds: ROUNDS, byPasscode } }])
    } finally {
      raw.fill(0)
    }
  }
}

async function sealKey(raw: Uint8Array, secret: string, label: string) {
  const salt = randomBytes(16)
  return { salt, ...(await seal(await keyFromSecret(secret, salt), raw, `vault/${label}`)) }
}

async function sealed(key: CryptoKey, kind: Kind, id: string, value: unknown): Promise<SealedRecord> {
  const place = `${kind}/${id}`
  return { id: place, ...(await seal(key, await toBytes(value), place)) }
}

export async function openVault(name = 'warranty-keeper'): Promise<Vault> {
  try {
    return new Vault(await deviceShelf(name))
  } catch {
    return new Vault(memoryShelf())
  }
}

async function deviceShelf(name: string): Promise<Shelf> {
  const db = await openDB(name, 2, {
    upgrade(d) {
      if (!d.objectStoreNames.contains('sealed')) d.createObjectStore('sealed', { keyPath: 'id' })
    },
  })
  const hasOld = () => ['items', 'bills'].every((s) => db.objectStoreNames.contains(s))
  return {
    lasting: true,
    get: (id) => db.get('sealed', id),
    all: (kind) => db.getAll('sealed', IDBKeyRange.bound(`${kind}/`, `${kind}/\uffff`)),
    async write(changes) {
      const tx = db.transaction('sealed', 'readwrite')
      for (const c of changes) void ('put' in c ? tx.store.put(c.put) : tx.store.delete(c.remove))
      await tx.done
    },
    oldItems: async () => (hasOld() ? { items: await db.getAll('items'), bills: await db.getAll('bills') } : { items: [], bills: [] }),
    async forgetOld() {
      if (!hasOld()) return
      const tx = db.transaction(['items', 'bills'], 'readwrite')
      void tx.objectStore('items').clear()
      void tx.objectStore('bills').clear()
      await tx.done
    },
    async erase() {
      const stores = [...db.objectStoreNames]
      const tx = db.transaction(stores, 'readwrite')
      for (const s of stores) void tx.objectStore(s).clear()
      await tx.done
    },
  }
}

export function memoryShelf(): Shelf {
  const kept = new Map<string, SealedRecord | VaultRecord>()
  return {
    lasting: false,
    get: async (id) => kept.get(id),
    all: async (kind) => [...kept].filter(([id]) => id.startsWith(`${kind}/`)).map(([, r]) => r as SealedRecord),
    async write(changes) {
      for (const c of changes) 'put' in c ? kept.set(c.put.id, c.put) : kept.delete(c.remove)
    },
    oldItems: async () => ({ items: [], bills: [] }),
    forgetOld: async () => {},
    erase: async () => kept.clear(),
  }
}

export const newId = (): string => Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, '0')).join('')
