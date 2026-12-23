// The ways a bill could get lost or locked away, each one tried on purpose.
import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeBackup, restoreBackup } from '../src/lib/backup'
import { keyFromSecret, randomBytes, seal } from '../src/lib/crypto'
import { needsBackup } from '../src/lib/nudge'
import { SAMPLE_NOTE } from '../src/lib/samples'
import { AlreadyThere, memoryShelf, openVault, Vault, WrongSecret } from '../src/lib/store'
import { emptyDraft, type BillFile, type Item } from '../src/lib/types'

const PASS = 'mango tiger ladder'
const NEXT = 'copper river stone'
const item = (id: string, over: Partial<Item> = {}): Item => ({ ...emptyDraft, id, product: `Thing ${id}`, billId: `b-${id}`, claims: [], createdAt: 1, ...over })
const bill = (id: string, text = 'PICTURE'): BillFile => ({ id: `b-${id}`, name: 'x.jpg', image: new Blob([text], { type: 'image/jpeg' }) })
const text = async (v: Vault, id: string) => (await v.bill(`b-${id}`))!.image.text()

let n = 0
const fresh = async () => {
  const name = `safe-${n++}`
  const vault = await openVault(name)
  const code = await vault.create(PASS)
  await vault.setSetting('codeKept', 'yes')
  return { name, vault, code }
}
const edit = async (name: string, id: string, change: (r: any) => any) => {
  const db = await openDB(name, 2)
  await db.put('sealed', change(await db.get('sealed', id)))
  db.close()
}
const spoil = (r: any) => ((r.data[r.data.length - 1] ^= 1), r)
afterEach(() => vi.restoreAllMocks())

describe('storage trouble', () => {
  it('says so instead of starting empty when the browser refuses storage', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError')
    })
    await expect(openVault('refused')).rejects.toThrow()
  })
  it('connects again when the phone drops the connection', async () => {
    const { vault } = await fresh()
    await vault.save(item('1'), bill('1'))
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => {
      throw new DOMException('The database connection is closing.', 'InvalidStateError')
    })
    expect(await vault.items()).toHaveLength(1)
  })
  it('still opens when the phone is full, but allows few guesses', async () => {
    const { name } = await fresh()
    const vault = await openVault(name)
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await expect(vault.unlock('wrong guess here')).rejects.toThrow(WrongSecret)
    await vault.unlock(PASS)
    vault.lock()
    for (let i = 0; i < 5; i++) await expect(vault.unlock('wrong guess here')).rejects.toThrow(WrongSecret)
    await expect(vault.unlock(PASS)).rejects.toThrow('out of space')
  })
  it('shows the other items when one is damaged, and the backup brings it back', async () => {
    const { name, vault } = await fresh()
    for (const id of ['1', '2', '3']) await vault.save(item(id), bill(id))
    const { file } = await makeBackup(vault, PASS)
    await edit(name, 'items/2', spoil)
    await edit(name, 'bills/b-3', spoil)
    expect((await vault.items()).map((i) => i.id)).toEqual(['1', '3'])
    expect(vault.damaged).toBe(1)
    expect(await makeBackup(vault, PASS)).toMatchObject({ items: 2, lostBills: 1 })
    expect(await restoreBackup(vault, file, PASS)).toEqual({ added: 2, kept: 1, lostBills: 0 })
    expect(await vault.items()).toHaveLength(3)
    expect(vault.damaged).toBe(0)
    expect(await text(vault, '3')).toBe('PICTURE')
  })
})

describe('two windows at once', () => {
  it('makes one vault, never two that lock each other out', async () => {
    const name = `safe-${n++}`
    const [a, b] = [await openVault(name), await openVault(name)]
    const made = await Promise.allSettled([a.create(PASS), b.create(NEXT)])
    expect(made.map((m) => m.status).sort()).toEqual(['fulfilled', 'rejected'])
    const lost = made.find((m) => m.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toBeInstanceOf(AlreadyThere)
    await (await openVault(name)).unlock(made[0]!.status === 'fulfilled' ? PASS : NEXT)
  })
  it('an unlock in one window never undoes a passcode change in the other', async () => {
    const { name, vault } = await fresh()
    const other = await openVault(name)
    const slow = other.unlock(PASS) // read the old record, still working on it
    await Promise.all([slow, vault.changePasscode(PASS, NEXT)])
    await (await openVault(name)).unlock(NEXT)
    await expect((await openVault(name)).unlock(PASS)).rejects.toThrow(WrongSecret)
  })
  it('tells the other window what changed', async () => {
    const { name, vault } = await fresh()
    const heard: string[] = []
    const stop = (await openVault(name)).listen((what) => heard.push(what))
    await vault.save(item('1'), bill('1'))
    await vault.erase()
    await vi.waitFor(() => expect(heard).toEqual(['changed', 'erased']))
    stop()
  })
})

describe('getting back in', () => {
  it('replaces a recovery code that was never kept, and only then', async () => {
    const name = `safe-${n++}`
    const old = await (await openVault(name)).create(PASS)
    // The page closed on the recovery code screen.
    const vault = await openVault(name)
    const code = await vault.unlock(PASS)
    expect(code).toMatch(/^[0-9A-Z-]{31}$/)
    await vault.setSetting('codeKept', 'yes')
    await expect((await openVault(name)).recover(old, NEXT)).rejects.toThrow(WrongSecret)
    await (await openVault(name)).recover(code!, NEXT)
    expect(await (await openVault(name)).unlock(NEXT)).toBeUndefined()
  })
  it('makes a new recovery code with the passcode', async () => {
    const { vault, code } = await fresh()
    await expect(vault.changeRecoveryCode('not the one')).rejects.toThrow(WrongSecret)
    const next = await vault.changeRecoveryCode(PASS)
    vault.lock()
    await expect(vault.recover(code, NEXT)).rejects.toThrow(WrongSecret)
    await vault.recover(next, NEXT)
  })
  it('forgives the spaces that phone keyboards add', async () => {
    const vault = new Vault(memoryShelf())
    await vault.create(`${PASS} `)
    await vault.unlock(PASS)
    await vault.unlock(` mango  tiger ladder  `)
    await vault.save(item('1'), bill('1'))
    const { file } = await makeBackup(vault, `${PASS} `)
    expect(await restoreBackup(vault, file, PASS)).toMatchObject({ kept: 1 })
  })
  it('opens a vault from version 0.1, spaces and all, and keeps its recovery code through a passcode change', async () => {
    const { name, vault, code } = await fresh()
    await vault.save(item('1'), bill('1'))
    // Version 0.1 kept one round count for both seals. Pretend the count was raised since.
    const spaced = `${PASS} `
    const db = await openDB(name, 2)
    const record = await db.get('sealed', 'vault')
    const raw = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.byPasscode.iv, additionalData: new TextEncoder().encode('vault/passcode') },
        await keyFromSecret(PASS, record.byPasscode.salt),
        record.byPasscode.data,
      ),
    )
    const again = async (secret: string, label: string) => {
      const salt = randomBytes(16)
      return { salt, ...(await seal(await keyFromSecret(secret, salt, 700_000), raw, `vault/${label}`)) }
    }
    await db.put('sealed', { ...record, rounds: 700_000, byPasscode: await again(spaced, 'passcode'), byRecovery: await again(code.replace(/-/g, ''), 'recovery') })
    db.close()
    const now = await openVault(name)
    await now.unlock(spaced)
    expect(await now.items()).toHaveLength(1)
    await now.changePasscode(spaced, NEXT)
    now.lock()
    await now.recover(code, PASS)
    expect(await text(now, '1')).toBe('PICTURE')
  }, 30_000)
})

describe('restoring over newer work', () => {
  it('keeps what was changed later, on either side', async () => {
    const { vault } = await fresh()
    await vault.save(item('1', { changedAt: 100 }), bill('1'))
    await vault.save(item('2', { changedAt: 100 }), bill('2'))
    await vault.save(item('3', { changedAt: 100 }), bill('3'))
    const { file } = await makeBackup(vault, PASS)
    await vault.save(item('1', { changedAt: 200, product: 'Newer here' }))
    await vault.save(item('2', { changedAt: 50, product: 'Older here' }))
    await vault.remove(item('3'))
    expect(await restoreBackup(vault, file, PASS)).toEqual({ added: 2, kept: 1, lostBills: 0 })
    const by = Object.fromEntries((await vault.items()).map((i) => [i.id, i.product]))
    expect(by).toEqual({ '1': 'Newer here', '2': 'Thing 2', '3': 'Thing 3' })
    expect(await text(vault, '1')).toBe('PICTURE')
  })
  it('stops with a clear count when the phone fills up, and can be run again', async () => {
    const { vault } = await fresh()
    for (const id of ['1', '2']) await vault.save(item(id), bill(id))
    const { file } = await makeBackup(vault, PASS)
    for (const id of ['1', '2']) await vault.remove(item(id))
    const save = vi.spyOn(vault, 'save')
    save.mockImplementationOnce((...a) => Vault.prototype.save.apply(vault, a)).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    await expect(restoreBackup(vault, file, PASS)).rejects.toThrow('1 of 2 items were restored')
    save.mockRestore()
    expect(await restoreBackup(vault, file, PASS)).toEqual({ added: 1, kept: 1, lostBills: 0 })
  })
})

describe('the backup reminder', () => {
  const DAY = 86_400_000
  const at = (id: string, day: number, over: Partial<Item> = {}) => item(id, { createdAt: day * DAY, ...over })
  it('waits for three items, or for one that is over three days old', () => {
    expect(needsBackup([], 0, 9 * DAY)).toBe(0)
    expect(needsBackup([at('1', 8), at('2', 8)], 0, 9 * DAY)).toBe(0)
    expect(needsBackup([at('1', 8), at('2', 8), at('3', 9)], 0, 9 * DAY)).toBe(3)
    expect(needsBackup([at('1', 1)], 0, 9 * DAY)).toBe(1)
  })
  it('counts only what changed since the last backup, and never samples', () => {
    expect(needsBackup([at('1', 1), at('2', 2)], 3 * DAY, 9 * DAY)).toBe(0)
    expect(needsBackup([at('1', 1, { changedAt: 4 * DAY }), at('2', 2)], 3 * DAY, 9 * DAY)).toBe(1)
    expect(needsBackup([at('1', 1, { notes: SAMPLE_NOTE })], 0, 9 * DAY)).toBe(0)
  })
})

describe('a half-filled bill', () => {
  it('is sealed like everything else and comes back after a restart', async () => {
    const { name, vault } = await fresh()
    await vault.setUnfinished({ draft: { ...emptyDraft, product: 'SECRETKETTLE' }, priceText: '99', bill: bill('9', 'SECRETPICTURE') })
    const db = await openDB(name, 2)
    const all = JSON.stringify(await db.getAll('sealed'), (_, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v))
    db.close()
    expect(all).not.toContain('SECRET')
    const again = await openVault(name)
    await again.unlock(PASS)
    const form = await again.unfinished()
    expect(form!.draft.product).toBe('SECRETKETTLE')
    expect(await form!.bill!.image.text()).toBe('SECRETPICTURE')
    await again.setUnfinished(null)
    expect(await again.unfinished()).toBeUndefined()
  })
})
