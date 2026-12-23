// Tries to get at the data the way a thief or a tampered file would.
import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeBackup, restoreBackup } from '../src/lib/backup'
import { newRecoveryCode, passcodeProblem } from '../src/lib/crypto'
import { Locked, memoryShelf, openVault, TooManyTries, Vault, WrongSecret } from '../src/lib/store'
import { emptyDraft, type BillFile, type Item } from '../src/lib/types'

const PASS = 'mango tiger ladder'
const item = (over: Partial<Item> = {}): Item => ({
  ...emptyDraft, id: 'a1', product: 'SECRETPRODUCT', shop: 'SECRETSHOP', boughtOn: '2026-01-10', price: 3499,
  serialNo: 'SECRETSERIAL', warrantyMonths: 12, billId: 'b1', claims: [], createdAt: 1, ...over,
})
const bill = (id = 'b1', text = 'SECRETPICTURE'): BillFile => ({ id, name: 'SECRETNAME.jpg', image: new Blob([text], { type: 'image/jpeg' }) })

let n = 0
const fresh = async () => {
  const name = `sec-${n++}`
  const vault = await openVault(name)
  const code = await vault.create(PASS)
  return { name, vault, code }
}
const raw = async (name: string) => openDB(name, 2)
/** Everything the browser wrote for this app, as one readable string. */
const dump = async (name: string) => {
  const db = await raw(name)
  let all = ''
  for (const s of db.objectStoreNames)
    for (const r of await db.getAll(s)) all += JSON.stringify(r, (_, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v))
  db.close()
  return all
}
afterEach(() => vi.useRealTimers())

describe('what is on the phone', () => {
  it('holds nothing readable: no names, no pictures, no passcode', async () => {
    const { name, vault, code } = await fresh()
    await vault.save(item(), bill())
    await vault.setSetting('yourName', 'SECRETPERSON')
    const all = await dump(name)
    expect(all.length).toBeGreaterThan(500)
    for (const word of ['SECRET', '2026-01-10', '3499', 'image/jpeg', PASS, 'mango', code, code.replace(/-/g, '')]) expect(all).not.toContain(word)
    expect((await vault.items())[0]).toEqual(item())
    expect(await (await vault.bill('b1'))!.image.text()).toBe('SECRETPICTURE')
    expect(await vault.setting('yourName')).toBe('SECRETPERSON')
  })
  it('opens again with the passcode after a restart, and not before', async () => {
    const { name, vault } = await fresh()
    await vault.save(item(), bill())
    const again = await openVault(name)
    expect(await again.exists()).toBe(true)
    await expect(again.items()).rejects.toThrow(Locked)
    await expect(again.save(item())).rejects.toThrow(Locked)
    await expect(again.remove(item())).rejects.toThrow(Locked)
    await again.unlock(PASS)
    expect(await again.items()).toHaveLength(1)
    again.lock()
    await expect(again.bill('b1')).rejects.toThrow(Locked)
  })
  it('encrypts what the first version saved, then removes the readable copies', async () => {
    const name = `old-${n++}`
    const db = await openDB(name, 1, { upgrade: (d) => (d.createObjectStore('items', { keyPath: 'id' }), void d.createObjectStore('bills', { keyPath: 'id' })) })
    await db.put('items', item())
    await db.put('bills', bill())
    db.close()
    const vault = await openVault(name)
    expect(await vault.exists()).toBe(false)
    await vault.create(PASS)
    expect(await vault.items()).toEqual([item()])
    expect(await (await vault.bill('b1'))!.image.text()).toBe('SECRETPICTURE')
    expect(await dump(name)).not.toContain('SECRET')
  })
})

describe('tampering', () => {
  it('refuses a changed record and a record moved to another place', async () => {
    const { name, vault } = await fresh()
    await vault.save(item(), bill())
    await vault.save(item({ id: 'a2', billId: 'b2' }), bill('b2', 'OTHER'))
    const db = await raw(name)
    const one = await db.get('sealed', 'bills/b1')
    const two = await db.get('sealed', 'bills/b2')
    await db.put('sealed', { ...two, id: 'bills/b1' })
    await expect(vault.bill('b1')).rejects.toThrow()
    one.data[5] ^= 1
    await db.put('sealed', one)
    await expect(vault.bill('b1')).rejects.toThrow()
    db.close()
  })
  it('never seals the same thing the same way twice', async () => {
    const { name, vault } = await fresh()
    const db = await raw(name)
    await vault.save(item({ billId: null }))
    const a = await db.get('sealed', 'items/a1')
    await vault.save(item({ billId: null }))
    const b = await db.get('sealed', 'items/a1')
    expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false)
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(false)
    db.close()
  })
})

describe('guessing', () => {
  it('slows down after 5 wrong tries, even across a restart, and even for the right passcode', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:00:00') })
    const { name, vault } = await fresh()
    vault.lock()
    for (let i = 0; i < 4; i++) await expect(vault.unlock('wrong guess here')).rejects.toThrow(WrongSecret)
    await expect(vault.unlock('wrong guess here')).rejects.toThrow('30 seconds')
    const again = await openVault(name)
    await expect(again.unlock(PASS)).rejects.toThrow(TooManyTries)
    await expect(again.recover('00000', PASS)).rejects.toThrow(TooManyTries)
    vi.setSystemTime(new Date('2026-12-22T10:00:31'))
    await expect(again.unlock('wrong guess here')).rejects.toThrow('60 seconds')
    vi.setSystemTime(new Date('2026-12-22T10:01:32'))
    await again.unlock(PASS)
    again.lock()
    await expect(again.unlock('wrong guess here')).rejects.toThrow(WrongSecret) // the count started over
  }, 30_000)
  it('turns down weak passcodes', () => {
    for (const weak of ['short1', '1234567890', '20261222101', 'aaaaaaaaaaab', 'password2026', 'qwerty-qwerty']) expect(passcodeProblem(weak)).toBeTruthy()
    expect(passcodeProblem(PASS)).toBeNull()
  })
})

describe('passcode and recovery code', () => {
  it('changes the passcode only with the current one', async () => {
    const { vault } = await fresh()
    await vault.save(item(), bill())
    await expect(vault.changePasscode('not the one', 'copper river stone')).rejects.toThrow(WrongSecret)
    await vault.changePasscode(PASS, 'copper river stone')
    vault.lock()
    await expect(vault.unlock(PASS)).rejects.toThrow(WrongSecret)
    await vault.unlock('copper river stone')
    expect(await vault.items()).toEqual([item()])
  })
  it('gets back in with the recovery code, typed loosely', async () => {
    const { vault, code } = await fresh()
    await vault.save(item(), bill())
    vault.lock()
    await expect(vault.recover(newRecoveryCode(), 'copper river stone')).rejects.toThrow('recovery code')
    await vault.recover(` ${code.toLowerCase().replace(/-/g, ' ')} `, 'copper river stone')
    expect(await vault.items()).toEqual([item()])
    vault.lock()
    await vault.unlock('copper river stone')
  })
  it('makes long, different recovery codes', () => {
    const codes = new Set(Array.from({ length: 200 }, newRecoveryCode))
    expect(codes.size).toBe(200)
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{1,5}){5}$/)
  })
  it('erases everything', async () => {
    const { name, vault } = await fresh()
    await vault.save(item(), bill())
    await vault.erase()
    expect(await dump(name)).toBe('')
    expect(await vault.exists()).toBe(false)
  })
})

describe('backup file', () => {
  const two = async () => {
    const a = new Vault(memoryShelf())
    await a.create(PASS)
    await a.save(item(), bill())
    const b = new Vault(memoryShelf())
    await b.create('copper river stone')
    return { a, b, text: await makeBackup(a, PASS) }
  }
  it('shows nothing, and opens on another phone with its own passcode', async () => {
    const { b, text } = await two()
    expect(text).not.toContain('SECRET')
    expect(Buffer.from(JSON.parse(text).data, 'base64').toString('latin1')).not.toContain('SECRET')
    await expect(restoreBackup(b, text, 'copper river stone')).rejects.toThrow('doesn’t open this backup')
    expect(await b.items()).toEqual([])
    expect(await restoreBackup(b, text, PASS)).toBe(1)
    expect(await b.items()).toEqual([item()])
    expect(await (await b.bill('b1'))!.image.text()).toBe('SECRETPICTURE')
  })
  it('refuses wrong, changed and hostile files, and changes nothing', async () => {
    const { b, text } = await two()
    const file = JSON.parse(text)
    const flipped = { ...file, data: (file.data[0] === 'A' ? 'B' : 'A') + file.data.slice(1) }
    await expect(restoreBackup(b, 'hello', PASS)).rejects.toThrow('isn’t a Warranty keeper backup')
    await expect(restoreBackup(b, '{"app":"other"}', PASS)).rejects.toThrow('isn’t')
    await expect(restoreBackup(b, JSON.stringify(flipped), PASS)).rejects.toThrow('doesn’t open')
    await expect(restoreBackup(b, JSON.stringify({ ...file, rounds: 9e12 }), PASS)).rejects.toThrow('damaged')
    await expect(restoreBackup(b, JSON.stringify({ ...file, rounds: 1 }), PASS)).rejects.toThrow('damaged')
    await expect(restoreBackup(b, JSON.stringify({ ...file, version: 9 }), PASS)).rejects.toThrow('newer version')
    const page = { app: 'warranty-keeper', version: 1, items: [item()], bills: [{ id: 'b1', name: 'x', image: { type: 'text/html', base64: 'PGI+' } }] }
    await expect(restoreBackup(b, JSON.stringify(page), PASS)).rejects.toThrow('damaged')
    expect(await b.items()).toEqual([])
  })
  it('still opens a backup from the first version', async () => {
    const { b } = await two()
    const old = { app: 'warranty-keeper', version: 1, items: [item()], bills: [{ id: 'b1', name: 'x.jpg', image: { type: 'image/jpeg', base64: btoa('SECRETPICTURE') } }] }
    expect(await restoreBackup(b, JSON.stringify(old), '')).toBe(1)
    expect(await (await b.bill('b1'))!.image.text()).toBe('SECRETPICTURE')
  })
})
