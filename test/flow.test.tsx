// @vitest-environment jsdom
// The whole app, from choosing a bill to a finished claim, with the real reading engine.
import './setup-dom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { openVault, type Vault } from '../src/lib/store'
import { today } from '../src/lib/dates'
import { emptyDraft } from '../src/lib/types'

// The app's own reading engine and English data, run in Node instead of a browser worker.
vi.mock('tesseract.js', async () => {
  const { execFile } = await import('node:child_process')
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  return {
    OEM: { LSTM_ONLY: 1 },
    PSM: { AUTO: '3' },
    createWorker: async () => {
      let params = {}
      return {
        setParameters: async (p: object) => void (params = p),
        terminate: async () => {},
        recognize: async (canvas: { toBuffer(type: string): Buffer }) => {
          const png = join(mkdtempSync(join(tmpdir(), 'bill-')), 'page.png')
          writeFileSync(png, canvas.toBuffer('image/png'))
          const text = await new Promise<string>((ok, fail) =>
            execFile('node', ['test/ocr-in-node.mjs', png, JSON.stringify(params)], (e, out) => (e ? fail(e) : ok(out))),
          )
          if (process.env.SHOW_TEXT) console.log(text)
          return { data: { text } }
        },
      }
    },
  }
})
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', async () => {
  const { pathToFileURL } = await import('node:url')
  return { default: pathToFileURL(resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')).href }
})

let store: Vault
let code = ''
const PASS = 'mango tiger ladder'
let n = 0
const user = userEvent.setup({ applyAccept: false })
const file = (name: string, type: string) => new File([new Uint8Array(readFileSync(`test/bills/${name}`))], name, { type })
const box = (name: RegExp | string) => screen.getByLabelText(name) as HTMLInputElement
const press = (name: RegExp | string) => user.click(screen.getByRole('button', { name }))
const pickFile = async (f: File) => user.upload(await screen.findByLabelText('Choose a photo or PDF'), f)
const readDone = () => waitFor(() => expect(screen.getByText(/Filled \d+ detail|Couldn’t/)).toBeTruthy(), { timeout: 60_000 })

beforeEach(async () => {
  history.replaceState(null, '')
  store = await openVault(`flow-${n++}`)
  render(<App vault={store} />)
  await user.type(await screen.findByLabelText('New passcode'), PASS)
  await user.type(screen.getByLabelText('Type it again'), PASS)
  await press('Set passcode')
  await screen.findByRole('heading', { name: 'Keep this recovery code' })
  code = document.querySelector('.code')!.textContent!
  await user.click(screen.getByRole('checkbox'))
  await press('Open my bills')
  await screen.findByRole('heading', { name: 'Warranty keeper' })
})
afterEach(cleanup)

describe('from a bill to a claim', () => {
  it('reads a photo of a GST invoice, saves it, and drafts the claim', async () => {
    await press('Add a bill')
    await pickFile(file('photo-gst-invoice.jpg', 'image/jpeg'))
    await readDone()
    expect(box(/What did you buy/).value).toBe('Tarang 32 inch LED Television')
    expect(box(/Bought on/).value).toBe('2026-03-05')
    expect(box(/Price paid/).value).toBe('12999')
    expect(box(/Serial number/).value).toBe('TRG32-5589104')
    expect(box(/Invoice number/).value).toBe('LSE/26-27/0418')
    expect(box(/Shop/).value).toBe('Lakshmi Sample Electronics')
    expect(box(/Service email/).value).toBe('care@tarang.example')
    expect(screen.getByRole('button', { name: '2 years' }).getAttribute('aria-pressed')).toBe('true')

    await press('Save')
    await screen.findByText('Covered until 4 Mar 2028')
    const [saved] = await store.items()
    expect(saved!.price).toBe(12999)
    expect((await store.bill(saved!.billId!))!.image.size).toBeGreaterThan(50_000)

    await press('Draft a claim')
    await user.type(box('What went wrong?'), 'Lines across the screen')
    await user.type(box('Your name'), 'Asha')
    const letter = box(/^Warranty claim: Tarang/).value
    expect(letter).toContain('Lines across the screen.')
    expect(letter).toContain('Serial number: TRG32-5589104')
    expect(letter).toContain('under warranty until 4 Mar 2028')
    expect(screen.getByRole('link', { name: 'Email' }).getAttribute('href')).toMatch(/^mailto:care@tarang\.example\?subject=/)

    await press('I sent it, keep a record')
    await screen.findByText(/^Claim, /)
    expect((await store.items())[0]!.claims[0]!.text).toBe(letter)
  }, 120_000)

  it('reads a thermal receipt', async () => {
    await press('Add a bill')
    await pickFile(file('photo-thermal-receipt.jpg', 'image/jpeg'))
    await readDone()
    expect(box(/What did you buy/).value).toBe('Boltline Earbuds Neo')
    expect(box(/Bought on/).value).toBe('2026-08-14')
    expect(box(/Price paid/).value).toBe('1799')
    expect(box(/Serial number/).value).toBe('BLN-4471902')
    expect(screen.getByRole('button', { name: '6 months' }).getAttribute('aria-pressed')).toBe('true')
  }, 120_000)

  it('reads the built-in sample bill', async () => {
    await press('Add a bill')
    await press('Try it with a sample bill')
    await readDone()
    expect(box(/What did you buy/).value).toBe('Boltline 65W Laptop Charger')
    expect(box(/Price paid/).value).toBe('2499')
    expect(box(/Serial number/).value).toBe('BL65-0045871')
    expect(screen.getByRole('button', { name: '1 year' }).getAttribute('aria-pressed')).toBe('true')
  }, 120_000)

  it('reads a PDF invoice and keeps the original', async () => {
    await press('Add a bill')
    await pickFile(file('online-invoice.pdf', 'application/pdf'))
    await readDone()
    expect(box(/What did you buy/).value).toBe('Kaveri 750W Mixer Grinder, Blue')
    expect(box(/Bought on/).value).toBe('2026-10-10')
    expect(box(/Price paid/).value).toBe('3890')
    expect(box(/Shop/).value).toBe('Placeholder Retail Pvt Ltd')
    expect(box(/Invoice number/).value).toBe('BLR7-448812')
    await press('Save')
    await screen.findByRole('button', { name: 'Save the original PDF' })
    const [saved] = await store.items()
    expect((await store.bill(saved!.billId!))!.original!.type).toBe('application/pdf')
  }, 60_000)

  it('never replaces what was typed while it was reading', async () => {
    await press('Add a bill')
    await pickFile(file('photo-thermal-receipt.jpg', 'image/jpeg'))
    await user.type(await screen.findByLabelText(/What did you buy/), 'My earbuds')
    await readDone()
    expect(box(/What did you buy/).value).toBe('My earbuds')
    expect(box(/Price paid/).value).toBe('1799')
  }, 120_000)

  it('keeps a picture it can’t read, and refuses a broken file', async () => {
    await press('Add a bill')
    await pickFile(new File(['%PDF-1.7 not really'], 'broken.pdf', { type: 'application/pdf' }))
    await screen.findByText(/PDF can’t be opened/)
    await pickFile(new File(['not a bill'], 'notes.txt', { type: 'text/plain' }))
    await screen.findByText(/can’t be opened as a picture/)
    await pickFile(file('photo-not-a-bill.jpg', 'image/jpeg'))
    await readDone()
    expect(screen.getByText(/type (them|the details) in below/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open the bill full screen' })).toBeTruthy()
  }, 120_000)
})

describe('without a bill', () => {
  const addByHand = async () => {
    await press('Add a bill')
    await press(/I don’t have the bill/)
    await user.type(box(/What did you buy/), 'Test mouse')
    await user.type(box(/Bought on/), '2026-10-01')
    await press('1 year')
    await user.type(box(/Shop/), 'Sample Shop')
    await press('Save')
    await screen.findByText('Covered until 30 Sep 2027')
  }
  it('asks the shop for a copy', async () => {
    await addByHand()
    await press('Draft a claim')
    await press('Shop, for a bill copy')
    const letter = box(/^Copy of invoice needed/).value
    expect(letter).toContain('Please send me a copy of the invoice for my Test mouse.')
    expect(letter).toContain('Bought on: 1 Oct 2026')
  })
  it('edits, warns before losing changes, and deletes', async () => {
    await addByHand()
    await press('Edit details')
    await user.clear(box(/What did you buy/))
    await press('Save')
    expect(screen.getByText(/Enter what you bought/)).toBeTruthy()
    await user.type(box(/What did you buy/), 'Office mouse')
    await press('Back')
    await screen.findByText('Leave without saving?')
    await press('Keep editing')
    await press('Save')
    await screen.findByRole('heading', { name: 'Office mouse' })
    await press('Delete this item')
    await press('Delete')
    await screen.findByText('Add your first bill')
    expect(await store.items()).toEqual([])
  })
  it('refuses a future date', async () => {
    await press('Add a bill')
    await press(/I don’t have the bill/)
    await user.type(box(/What did you buy/), 'X')
    await user.type(box(/Bought on/), '2099-01-01')
    await press('Save')
    expect(screen.getByText(/date is in the future/)).toBeTruthy()
  })
})

describe('the list', () => {
  it('shows samples in every state and filters them', async () => {
    await press(/3 sample bills/)
    await screen.findByText('2 of 3 still covered, 1 ending soon')
    const slips = within(screen.getByRole('list')).getAllByRole('button')
    expect(slips.map((s) => s.dataset.state)).toEqual(['soon', 'active', 'ended'])
    await press('Ended 1')
    expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(1)
    expect((await store.items()).every((i) => i.boughtOn < today())).toBe(true)
  })
})

describe('the lock', () => {
  const unlock = async (passcode = PASS) => {
    await user.type(screen.getByLabelText('Passcode'), passcode)
    await press('Unlock')
  }
  const goAway = (ms: number) => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    const later = Date.now() + ms
    vi.spyOn(Date, 'now').mockReturnValue(later)
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    vi.mocked(Date.now).mockRestore()
  }
  const text = () => document.body.textContent!

  it('hides everything, says no to a wrong passcode, and opens with the right one', async () => {
    await press(/3 sample bills/)
    await screen.findByText(/2 of 3 still covered/)
    await press('Security')
    await press('Lock now')
    await screen.findByRole('heading', { name: 'Warranty keeper is locked' })
    expect(text()).not.toContain('Boltline')
    expect(document.querySelector('.slips, .sheet')).toBeNull()
    await unlock('not my passcode')
    await screen.findByText('That passcode isn’t right.')
    await unlock()
    await screen.findByText(/2 of 3 still covered/)
  })

  it('locks after a minute away, but not after a short look at another app', async () => {
    goAway(20_000)
    expect(screen.queryByText('Warranty keeper is locked')).toBeNull()
    goAway(61_000)
    await screen.findByText('Warranty keeper is locked')
  })

  it('keeps a half-filled bill behind the lock, out of sight', async () => {
    await press('Add a bill')
    await press(/I don’t have the bill/)
    await user.type(box(/What did you buy/), 'Half typed kettle')
    goAway(120_000)
    await screen.findByText(/bill you were adding is still here/)
    expect(document.querySelector('.sheet')!.closest('[hidden]')).toBeTruthy()
    await expect(store.items()).rejects.toThrow()
    await unlock()
    await waitFor(() => expect(document.querySelector('.sheet')!.closest('[hidden]')).toBeNull())
    expect(box(/What did you buy/).value).toBe('Half typed kettle')
    await press('Save')
    await screen.findByRole('heading', { name: 'Half typed kettle' })
  })

  it('gets back in with the recovery code, or erases after a warning', async () => {
    await press(/3 sample bills/)
    await screen.findByText(/2 of 3 still covered/)
    goAway(61_000)
    await press(/forgot my passcode/)
    await user.type(screen.getByLabelText('Recovery code'), code)
    await user.type(screen.getByLabelText('New passcode'), 'copper river stone')
    await user.type(screen.getByLabelText('Type it again'), 'copper river stone')
    await press('Set new passcode')
    await screen.findByText(/2 of 3 still covered/)
    goAway(61_000)
    await press(/forgot my passcode/)
    await press(/erase and start again/)
    await press('Erase')
    await screen.findByRole('heading', { name: 'Protect your bills' })
    expect(await store.exists()).toBe(false)
  })

  it('asks for the passcode before a backup, and the file restores', async () => {
    let saved: Blob | undefined
    URL.createObjectURL = (b) => ((saved = b as Blob), 'blob:test')
    HTMLAnchorElement.prototype.click = () => {}
    await press(/3 sample bills/)
    await screen.findByText(/2 of 3 still covered/)
    await press('Security')
    saved = undefined
    await user.type(screen.getByLabelText('Your passcode'), 'not my passcode')
    await press('Make a backup')
    await screen.findByText('That passcode isn’t right.')
    expect(saved).toBeUndefined()
    await user.clear(screen.getByLabelText('Your passcode'))
    await user.type(screen.getByLabelText('Your passcode'), PASS)
    await press('Make a backup')
    await screen.findByText(/backup is ready, with 3 items/, {}, { timeout: 5000 })
    await press('Save to this phone')
    await screen.findByText('Encrypted backup saved to your downloads')
    const words = await saved!.text()
    expect(words).not.toContain('Boltline')
    for (const i of await store.items()) await store.remove(i)
    await user.upload(screen.getByLabelText('Choose the backup file'), new File([words], 'b.txt', { type: 'text/plain' }))
    await user.type(screen.getByLabelText('Passcode of that backup'), PASS)
    await press('Restore')
    await screen.findByText('3 items restored')
    expect(await store.items()).toHaveLength(3)
  })

  it('brings back a half-filled bill after the phone closed the app', async () => {
    await press('Add a bill')
    await press(/I don’t have the bill/)
    await user.type(box(/What did you buy/), 'Half typed kettle')
    await user.type(box(/Price paid/), '1499')
    await waitFor(async () => expect((await store.unfinished())?.priceText).toBe('1499'), { timeout: 4000 })
    cleanup()
    history.replaceState(null, '')
    store = await openVault(`flow-${n - 1}`)
    render(<App vault={store} />)
    await screen.findByLabelText('Passcode')
    await unlock()
    await screen.findByText(/You were adding a bill when the app closed/)
    await press('Finish it')
    expect(box(/What did you buy/).value).toBe('Half typed kettle')
    expect(box(/Price paid/).value).toBe('1499')
    await press('Save')
    await screen.findByRole('heading', { name: 'Half typed kettle' })
    await waitFor(async () => expect(await store.unfinished()).toBeUndefined())
  })

  it('shows a new recovery code when the first one was never kept', async () => {
    cleanup()
    const name = `flow-${n++}`
    await (await openVault(name)).create(PASS)
    render(<App vault={await openVault(name)} />)
    await screen.findByLabelText('Passcode')
    await unlock()
    await screen.findByRole('heading', { name: 'Keep this recovery code' })
    expect(document.querySelector('.code')!.textContent).toMatch(/^[0-9A-Z-]{31}$/)
  })

  it('reminds about a backup only when enough would be lost', async () => {
    for (const id of ['x1', 'x2', 'x3']) {
      expect(screen.queryByText(/in a backup yet/)).toBeNull()
      await act(() => store.save({ ...emptyDraft, id, product: id, billId: null, claims: [], createdAt: Date.now() }))
      await press('Security')
      await press('Back')
      await screen.findByRole('button', { name: 'Security' })
      await press('Security')
      await press('Lock now')
      await screen.findByLabelText('Passcode')
      await unlock()
      await screen.findByRole('button', { name: 'Security' })
    }
    await screen.findByText('3 items aren’t in a backup yet.')
    await press('Later')
    await waitFor(() => expect(screen.queryByText(/in a backup yet/)).toBeNull())
  })
})
