import { openDB, type IDBPDatabase } from 'idb'
import {
  cleanRecoveryCode, fromBytes, importDataKey, keyFromSecret, newRecoveryCode, passcodeForms, randomBytes, ROUNDS, seal,
  tidyPasscode, toBytes, unseal, type Sealed,
} from './crypto'
import type { BillFile, Item, Unfinished } from './types'

/** What the screens use. They never see a key, a passcode or a sealed record. */
export interface Store {
  /** False when nothing is written to the phone and items vanish on closing the page. */
  lasting: boolean
  /** How many items the last items() call found but couldn't open. */
  damaged: number
  items(): Promise<Item[]>
  bill(id: string): Promise<BillFile | undefined>
  save(item: Item, bill?: BillFile): Promise<void>
  remove(item: Item): Promise<void>
  setting(name: string): Promise<string>
  setSetting(name: string, value: string): Promise<void>
  unfinished(): Promise<Unfinished | undefined>
  setUnfinished(form: Unfinished | null): Promise<void>
}

/** `rounds` sits with each seal, so raising ROUNDS later can't lock out a seal made earlier. */
type KeySeal = Sealed & { salt: Uint8Array; rounds?: number }

/**
 * One random key seals all data. That key is itself sealed twice: once by the passcode
 * and once by the recovery code. Changing the passcode reseals only the key.
 */
interface VaultRecord {
  id: 'vault'
  version: 1
  /** For seals that don't carry their own number (vaults made before version 1.0). */
  rounds: number
  byPasscode: KeySeal
  byRecovery: KeySeal
  wrongTries: number
  /** No try is accepted before this time (milliseconds). */
  waitUntil: number
}

type Kind = 'items' | 'bills' | 'settings'
interface SealedRecord extends Sealed {
  /** "items/…", "bills/…" or "settings/…". Only random ids and setting names show here. */
  id: string
}

type Write = { put: SealedRecord } | { remove: string }

/** The plain storage underneath: a browser database, or memory in the trial copy. */
interface Shelf {
  lasting: boolean
  get(id: string): Promise<unknown>
  all(kind: Kind): Promise<SealedRecord[]>
  /** All of it happens, or none of it. */
  write(changes: Write[]): Promise<void>
  /** Writes the vault record and its first contents, and refuses when a vault is already there. */
  found(vault: VaultRecord, first: SealedRecord[]): Promise<void>
  /** Reads and rewrites the vault record in one step, so two open windows can't undo each other. */
  updateVault(change: (now: VaultRecord) => VaultRecord): Promise<void>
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
export class AlreadyThere extends Error {}

const FREE_TRIES = 5
const waitAfter = (tries: number) => (tries < FREE_TRIES ? 0 : Math.min(30 * 2 ** (tries - FREE_TRIES), 3600))

/** What another open window of the app just did. */
export type Outside = 'changed' | 'erased'

export class Vault implements Store {
  #key: CryptoKey | null = null
  #channel?: BroadcastChannel
  damaged = 0

  constructor(private shelf: Shelf, channel?: string) {
    if (channel && 'BroadcastChannel' in globalThis) this.#channel = new BroadcastChannel(channel)
  }

  /** Calls back when another window saves, deletes or erases. Returns a function that stops it. */
  listen(heard: (what: Outside) => void): () => void {
    const on = (e: MessageEvent) => heard(e.data as Outside)
    this.#channel?.addEventListener('message', on as EventListener)
    return () => this.#channel?.removeEventListener('message', on as EventListener)
  }
  #tell(what: Outside) {
    try {
      this.#channel?.postMessage(what)
    } catch {
      /* the other window catches up when it next opens */
    }
  }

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
    if (await this.exists()) throw new AlreadyThere('A vault already exists.')
    const raw = randomBytes(32)
    const code = newRecoveryCode()
    try {
      const key = await importDataKey(raw)
      const old = await this.shelf.oldItems()
      const first: SealedRecord[] = [await sealed(key, 'settings', 'codeKept', 'no')]
      for (const item of old.items) first.push(await sealed(key, 'items', item.id, item))
      for (const bill of old.bills) first.push(await sealed(key, 'bills', bill.id, bill))
      await this.shelf.found(
        {
          id: 'vault', version: 1, rounds: ROUNDS,
          byPasscode: await sealKey(raw, tidyPasscode(passcode), 'passcode'),
          byRecovery: await sealKey(raw, cleanRecoveryCode(code), 'recovery'),
          wrongTries: 0, waitUntil: 0,
        },
        first,
      )
      // Only now that the sealed copies are safely written do the readable ones go.
      await this.shelf.forgetOld()
      this.#key = key
      return code
    } finally {
      raw.fill(0)
    }
  }

  /**
   * Opens the vault. If the person never confirmed keeping the recovery code, say because the
   * page closed on that screen, the old code is replaced and the new one is returned to show.
   */
  async unlock(passcode: string): Promise<string | undefined> {
    const raw = await this.#rawKey('byPasscode', passcode)
    try {
      this.#key = await importDataKey(raw)
      if ((await this.setting('codeKept').catch(() => '')) === 'no') return await this.#replaceCode(raw).catch(() => undefined)
      return undefined
    } finally {
      raw.fill(0)
    }
  }

  /** Checks the passcode without changing anything. Used before a backup leaves the app. */
  async check(passcode: string): Promise<void> {
    ;(await this.#rawKey('byPasscode', passcode)).fill(0)
  }

  async changePasscode(current: string, next: string): Promise<void> {
    await this.#reseal(await this.#rawKey('byPasscode', current), next)
  }

  /** Makes a new recovery code. The old one stops working. */
  async changeRecoveryCode(passcode: string): Promise<string> {
    const raw = await this.#rawKey('byPasscode', passcode)
    try {
      await this.setSetting('codeKept', 'no')
      return await this.#replaceCode(raw)
    } finally {
      raw.fill(0)
    }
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
    this.#tell('erased')
  }

  /** Every item that opens. One damaged record is counted and skipped, so it can't hide the rest. */
  async items() {
    const key = this.#need()
    const records = await this.shelf.all('items')
    const opened = await Promise.all(records.map((r) => unseal(key, r, r.id).then((b) => fromBytes<Item>(b)).catch(() => null)))
    const good = opened.filter((i) => i !== null)
    this.damaged = opened.length - good.length
    return good
  }
  async bill(id: string) {
    return this.#read<BillFile>('bills', id)
  }
  async save(item: Item, bill?: BillFile) {
    const key = this.#need()
    const before = await this.#read<Item>('items', item.id).catch(() => undefined)
    const writes: Write[] = [{ put: await sealed(key, 'items', item.id, item) }]
    if (bill) writes.push({ put: await sealed(key, 'bills', bill.id, bill) })
    if (before?.billId && before.billId !== item.billId) writes.push({ remove: `bills/${before.billId}` })
    await this.shelf.write(writes)
    this.#tell('changed')
  }
  async remove(item: Item) {
    this.#need()
    await this.shelf.write([{ remove: `items/${item.id}` }, ...(item.billId ? [{ remove: `bills/${item.billId}` }] : [])])
    this.#tell('changed')
  }
  async setting(name: string) {
    return (await this.#read<string>('settings', name)) ?? ''
  }
  async setSetting(name: string, value: string) {
    await this.shelf.write([{ put: await sealed(this.#need(), 'settings', name, value) }])
  }
  async unfinished() {
    return this.#read<Unfinished>('settings', 'unfinished')
  }
  async setUnfinished(form: Unfinished | null) {
    const key = this.#need()
    await this.shelf.write([form ? { put: await sealed(key, 'settings', 'unfinished', form) } : { remove: 'settings/unfinished' }])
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

  /** Counts tries that couldn't be written down, so a full phone doesn't give free guesses. */
  #unwritten = 0

  async #rawKey(by: 'byPasscode' | 'byRecovery', secret: string): Promise<Uint8Array> {
    const vault = await this.#record()
    if (!vault) throw new Error('There is no vault yet.')
    let pause = 0
    // Counted before the check, so closing the app mid-try doesn't give a free one.
    try {
      await this.shelf.updateVault((now) => {
        const wait = Math.ceil((now.waitUntil - Date.now()) / 1000)
        // The cap covers a phone whose clock was moved back.
        if (wait > 0 && wait <= 3600) throw new TooManyTries(wait)
        const wrongTries = now.wrongTries + 1
        pause = waitAfter(wrongTries)
        return { ...now, wrongTries, waitUntil: pause ? Date.now() + pause * 1000 : 0 }
      })
    } catch (e) {
      if (e instanceof TooManyTries) throw e
      // The phone is full. Keeping the owner out would be worse than a count kept only in memory.
      if (++this.#unwritten > FREE_TRIES) throw new Error('The phone is out of space. Free some up, close the app and open it again.')
    }
    const seal = vault[by]
    const raw = await openKey(seal, seal.rounds ?? vault.rounds, secret, by === 'byPasscode' ? 'passcode' : 'recovery')
    if (!raw) {
      if (pause) throw new TooManyTries(pause)
      throw new WrongSecret(by === 'byPasscode' ? 'That passcode isn’t right.' : 'That recovery code isn’t right.')
    }
    this.#unwritten = 0
    await this.shelf.updateVault((now) => ({ ...now, wrongTries: 0, waitUntil: 0 })).catch(() => {})
    return raw
  }

  async #reseal(raw: Uint8Array, next: string) {
    try {
      const byPasscode = await sealKey(raw, tidyPasscode(next), 'passcode')
      await this.shelf.updateVault((now) => ({ ...now, byPasscode }))
    } finally {
      raw.fill(0)
    }
  }
  async #replaceCode(raw: Uint8Array): Promise<string> {
    const code = newRecoveryCode()
    const byRecovery = await sealKey(raw, cleanRecoveryCode(code), 'recovery')
    await this.shelf.updateVault((now) => ({ ...now, byRecovery }))
    return code
  }
}

async function sealKey(raw: Uint8Array, secret: string, label: string): Promise<KeySeal> {
  const salt = randomBytes(16)
  return { salt, rounds: ROUNDS, ...(await seal(await keyFromSecret(secret, salt), raw, `vault/${label}`)) }
}

/** The raw key, or null when the secret is wrong. Any other trouble is thrown, never called a wrong passcode. */
async function openKey(kept: KeySeal, rounds: number, secret: string, label: string): Promise<Uint8Array | null> {
  for (const form of passcodeForms(secret)) {
    const key = await keyFromSecret(form, kept.salt, rounds)
    try {
      return await unseal(key, kept, `vault/${label}`)
    } catch (e) {
      if ((e as Error).name !== 'OperationError') throw e
    }
  }
  return null
}

async function sealed(key: CryptoKey, kind: Kind, id: string, value: unknown): Promise<SealedRecord> {
  const place = `${kind}/${id}`
  return { id: place, ...(await seal(key, await toBytes(value), place)) }
}

/**
 * Opens the phone's storage. It throws when the browser refuses, instead of starting an empty
 * vault, because an empty app would look as if every bill were gone.
 */
export async function openVault(name = 'warranty-keeper'): Promise<Vault> {
  return new Vault(await deviceShelf(name), name)
}

async function deviceShelf(name: string): Promise<Shelf> {
  let db: IDBPDatabase | null = null
  const connect = async () =>
    (db ??= await inTime(
      openDB(name, 2, {
        upgrade(d) {
          if (!d.objectStoreNames.contains('sealed')) d.createObjectStore('sealed', { keyPath: 'id' })
        },
        // A newer version of the app in another window needs this one to let go.
        blocking: (_now, _next, e) => ((e.target as IDBDatabase).close(), (db = null)),
        terminated: () => void (db = null),
      }),
    ))
  /** Phones sometimes drop the connection while the app sleeps. One fresh connection fixes that. */
  const use = async <T>(step: (d: IDBPDatabase) => Promise<T>): Promise<T> => {
    try {
      return await step(await connect())
    } catch (e) {
      if (!['InvalidStateError', 'UnknownError'].includes((e as Error).name)) throw e
      db = null
      return step(await connect())
    }
  }
  /** "strict" waits until the phone has really written it, so a dead battery can't lose a saved bill. */
  const change = (stores: string | string[], step: (store: (name: string) => ReturnType<IDBTransactionStore>) => Promise<unknown>[]) =>
    use(async (d) => {
      const tx = d.transaction(stores, 'readwrite', { durability: 'strict' })
      const work = step((s) => tx.objectStore(s))
      await Promise.all([...work, tx.done])
    })
  const hasOld = (d: IDBPDatabase) => ['items', 'bills'].every((s) => d.objectStoreNames.contains(s))

  await connect()
  return {
    lasting: true,
    get: (id) => use((d) => d.get('sealed', id)),
    all: (kind) => use((d) => d.getAll('sealed', IDBKeyRange.bound(`${kind}/`, `${kind}/\uffff`))),
    write: (changes) =>
      change('sealed', (store) => changes.map((c) => ('put' in c ? store('sealed').put(c.put) : store('sealed').delete(c.remove)))),
    found: (vault, first) =>
      change('sealed', (store) => [store('sealed').add(vault), ...first.map((r) => store('sealed').put(r))]).catch((e) => {
        throw (e as Error).name === 'ConstraintError' ? new AlreadyThere('A vault already exists.') : e
      }),
    updateVault: (next) =>
      use(async (d) => {
        const tx = d.transaction('sealed', 'readwrite', { durability: 'strict' })
        const done = tx.done.catch((e) => e as Error) // read below, after any error from `next`
        try {
          const now = (await tx.store.get('vault')) as VaultRecord | undefined
          if (!now) throw new Error('There is no vault yet.')
          await tx.store.put(next(now))
        } catch (e) {
          try {
            tx.abort()
          } catch {
            /* already over */
          }
          throw e
        }
        const failed = await done
        if (failed) throw failed
      }),
    oldItems: () => use(async (d) => (hasOld(d) ? { items: await d.getAll('items'), bills: await d.getAll('bills') } : { items: [], bills: [] })),
    forgetOld: () =>
      use(async (d) => {
        if (hasOld(d)) await change(['items', 'bills'], (store) => [store('items').clear(), store('bills').clear()])
      }),
    erase: () => use((d) => change([...d.objectStoreNames], (store) => [...d.objectStoreNames].map((s) => store(s).clear()))),
  }
}
type IDBTransactionStore = () => {
  put(value: unknown): Promise<unknown>
  add(value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
  clear(): Promise<unknown>
}

const inTime = <T>(work: Promise<T>): Promise<T> =>
  new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('The browser’s storage didn’t answer.')), 10_000)
    work.then(ok, fail).finally(() => clearTimeout(timer))
  })

export function memoryShelf(): Shelf {
  const kept = new Map<string, SealedRecord | VaultRecord>()
  return {
    lasting: false,
    get: async (id) => kept.get(id),
    all: async (kind) => [...kept].filter(([id]) => id.startsWith(`${kind}/`)).map(([, r]) => r as SealedRecord),
    async write(changes) {
      for (const c of changes) 'put' in c ? kept.set(c.put.id, c.put) : kept.delete(c.remove)
    },
    async found(vault, first) {
      if (kept.has('vault')) throw new AlreadyThere('A vault already exists.')
      for (const r of [vault, ...first]) kept.set(r.id, r)
    },
    async updateVault(change) {
      kept.set('vault', change(kept.get('vault') as VaultRecord))
    },
    oldItems: async () => ({ items: [], bills: [] }),
    forgetOld: async () => {},
    erase: async () => kept.clear(),
  }
}

export const newId = (): string => Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, '0')).join('')
