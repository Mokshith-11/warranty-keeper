// Tries to get at the data the way a thief or a tampered file would.
import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeBackup, restoreBackup } from '../src/lib/backup'
import { keyFromSecret, newRecoveryCode, passcodeProblem, randomBytes, ROUNDS, seal, toBase64, toBytes } from '../src/lib/crypto'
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
  const file = (text: string) => new Blob([text])
  const two = async () => {
    const a = new Vault(memoryShelf())
    await a.create(PASS)
    await a.save(item(), bill())
    const b = new Vault(memoryShelf())
    await b.create('copper river stone')
    const backup = await makeBackup(a, PASS)
    return { a, b, backup, text: await backup.file.text() }
  }
  it('shows nothing, and opens on another phone with its own passcode', async () => {
    const { b, backup, text } = await two()
    expect(backup).toMatchObject({ items: 1, lostBills: 0 })
    expect(text).not.toContain('SECRET')
    const lines = text.trim().split('\n')
    expect(lines).toHaveLength(3)
    for (const l of lines.slice(1)) expect(Buffer.from(l.split('.')[1]!, 'base64').toString('latin1')).not.toContain('SECRET')
    await expect(restoreBackup(b, file(text), 'copper river stone')).rejects.toThrow('doesn’t open this backup')
    expect(await b.items()).toEqual([])
    expect(await restoreBackup(b, file(text), PASS)).toEqual({ added: 1, kept: 0, lostBills: 0 })
    expect(await b.items()).toEqual([item()])
    expect(await (await b.bill('b1'))!.image.text()).toBe('SECRETPICTURE')
  })
  it('refuses wrong, changed and hostile files, and changes nothing', async () => {
    const { b, text } = await two()
    const [first, list, picture] = text.trim().split('\n') as [string, string, string]
    const head = (over: object) => [JSON.stringify({ ...JSON.parse(first), ...over }), list, picture, ''].join('\n')
    const flip = (l: string) => l.replace(/\.(.)/, (_, c) => `.${c === 'A' ? 'B' : 'A'}`)
    const no = (t: string, why: string) => expect(restoreBackup(b, file(t), PASS)).rejects.toThrow(why)
    await no('hello', 'isn’t a Warranty keeper backup')
    await no('', 'isn’t')
    await no('{"app":"other"}', 'isn’t')
    await no('{"app":"warranty-keeper","version":9}', 'newer version')
    await no([first, flip(list), picture].join('\n'), 'doesn’t open')
    await no([first, picture, list].join('\n'), 'doesn’t open')
    await no(`${first}\n`, 'damaged')
    await no(head({ rounds: 9e12 }), 'damaged')
    await no(head({ rounds: 1 }), 'damaged')
    await no(head({ parts: 9e12 }), 'damaged')
    await no(head({ parts: 2.5 }), 'damaged')
    const page = { app: 'warranty-keeper', version: 1, items: [item()], bills: [{ id: 'b1', name: 'x', image: { type: 'text/html', base64: 'PGI+' } }] }
    await no(JSON.stringify(page), 'damaged')
    expect(await b.items()).toEqual([])
  })
  it('gives back what a cut-short or partly damaged file still holds', async () => {
    const { a, b } = await two()
    await a.save(item({ id: 'a2', billId: 'b2' }), bill('b2', 'OTHER'))
    const lines = (await (await makeBackup(a, PASS)).file.text()).split('\n')
    expect(await restoreBackup(b, file(lines.slice(0, 3).join('\n')), PASS)).toEqual({ added: 2, kept: 0, lostBills: 1 })
    const got = await b.items()
    expect(got).toHaveLength(2)
    expect(got.filter((i) => i.billId)).toHaveLength(1)
  })
  it('survives a mail app changing its line endings', async () => {
    const { b, text } = await two()
    expect(await restoreBackup(b, file(text.replaceAll('\n', '\r\n')), PASS)).toMatchObject({ added: 1, lostBills: 0 })
  })
  it('still opens backups from the first two versions', async () => {
    const { b } = await two()
    const old = { app: 'warranty-keeper', version: 1, items: [item()], bills: [{ id: 'b1', name: 'x.jpg', image: { type: 'image/jpeg', base64: btoa('SECRETPICTURE') } }] }
    expect(await restoreBackup(b, file(JSON.stringify(old)), '')).toMatchObject({ added: 1 })
    expect(await (await b.bill('b1'))!.image.text()).toBe('SECRETPICTURE')

    // Version 0.1 wrote this shape: everything in one sealed block.
    const salt = randomBytes(16)
    const { iv, data } = await seal(await keyFromSecret(PASS, salt), await toBytes({ items: [item({ id: 'a7', billId: 'b7' })], bills: [bill('b7')] }), 'warranty-keeper backup 2')
    const second = { app: 'warranty-keeper', version: 2, rounds: ROUNDS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data) }
    await expect(restoreBackup(b, file(JSON.stringify(second)), 'copper river stone')).rejects.toThrow('doesn’t open')
    expect(await restoreBackup(b, file(JSON.stringify(second)), PASS)).toMatchObject({ added: 1, lostBills: 0 })
    expect(await (await b.bill('b7'))!.image.text()).toBe('SECRETPICTURE')
  })
})
