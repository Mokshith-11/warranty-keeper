import { useMemo, useState } from 'react'
import { showDay } from '../lib/dates'
import { drawSampleBill, sampleBills } from '../lib/samples'
import { isTrialCopy } from '../lib/saveFile'
import { newId, type Store } from '../lib/store'
import type { Day, Item } from '../lib/types'
import { byUrgency, timeLeft, warrantyOf } from '../lib/warranty'
import { PunchRow } from './parts'

type Filter = 'all' | 'soon' | 'covered' | 'ended' | 'nobill'

export function HomeScreen(p: {
  items: Item[]
  store: Store
  today: Day
  onOpen: (id: string) => void
  onAdd: () => void
  onSecurity: () => void
  onSamples: () => Promise<void>
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)

  const tests: Record<Filter, (i: Item) => boolean> = {
    all: () => true,
    soon: (i) => warrantyOf(i, p.today).state === 'soon',
    covered: (i) => ['active', 'soon'].includes(warrantyOf(i, p.today).state),
    ended: (i) => warrantyOf(i, p.today).state === 'ended',
    nobill: (i) => !i.billId,
  }
  const names: [Filter, string][] = [
    ['all', 'All'],
    ['soon', 'Ending soon'],
    ['covered', 'Covered'],
    ['ended', 'Ended'],
    ['nobill', 'No bill'],
  ]
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const hits = p.items.filter(
      (i) => tests[filter](i) && [i.product, i.shop, i.serialNo, i.invoiceNo, i.notes].some((t) => t.toLowerCase().includes(q)),
    )
    return byUrgency(hits, p.today)
  }, [p.items, p.today, filter, search])

  const addSamples = async () => {
    setBusy(true)
    for (const { bill, item } of sampleBills(p.today)) {
      const billId = newId()
      const { product, shop, boughtOn, price, invoiceNo, serialNo, warrantyMonths, supportEmail } = item as Item
      await p.store.save(
        {
          product, shop, boughtOn, price, invoiceNo, serialNo, warrantyMonths, supportEmail,
          supportPhone: '', notes: 'Sample item', id: newId(), billId, claims: [], createdAt: Date.now(),
        },
        { id: billId, name: 'sample-bill.jpg', image: await drawSampleBill(bill) },
      )
    }
    await p.onSamples()
    setBusy(false)
  }

  const covered = p.items.filter(tests.covered).length
  const soon = p.items.filter(tests.soon).length

  return (
    <main className="home">
      <header className="home-head">
        <div>
          <h1 tabIndex={-1}>Warranty keeper</h1>
          <p>
            {p.items.length === 0
              ? 'Your bills, warranties and claims in one place'
              : `${covered} of ${p.items.length} still covered${soon ? `, ${soon} ending soon` : ''}`}
          </p>
        </div>
        <button type="button" className="button on-field" onClick={p.onSecurity}>
          Security
        </button>
      </header>

      {!p.store.lasting && (
        <p className="warn">This browser won’t let the app store anything, so items disappear when you close it. Try outside private mode.</p>
      )}

      {p.items.length === 0 ? (
        <section className="empty slip">
          <h2>Add your first bill</h2>
          <p>
            Take a photo of a bill or pick a PDF. The app reads the date, price and serial number, counts down the warranty, and writes
            the claim when something breaks.
          </p>
          <p>Bills stay on this phone, encrypted. Nothing is uploaded.</p>
          <button type="button" className="button quiet" onClick={addSamples} disabled={busy}>
            {busy ? 'Adding samples' : 'Show me with 3 sample bills'}
          </button>
        </section>
      ) : (
        <>
          <div className="finder">
            {p.items.length > 4 && (
              <input
                type="search"
                aria-label="Search your items"
                placeholder="Search product, shop or serial number"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            <div className="chips" role="group" aria-label="Show">
              {names.map(([key, name]) => {
                const n = p.items.filter(tests[key]).length
                if (key !== 'all' && !n && filter !== key) return null
                return (
                  <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                    {name} {n}
                  </button>
                )
              })}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="none">Nothing matches. Clear the search or choose All.</p>
          ) : (
            <ul className="slips">
              {shown.map((item) => {
                const w = warrantyOf(item, p.today)
                return (
                  <li key={item.id}>
                    <button type="button" className="slip" data-state={w.state} onClick={() => p.onOpen(item.id)}>
                      <span className="slip-top">
                        <span className="slip-name">{item.product}</span>
                        <span className="slip-left">{timeLeft(w)}</span>
                      </span>
                      <span className="slip-meta">
                        {w.lastDay ? `${w.state === 'ended' ? 'Was covered' : 'Covered'} until ${showDay(w.lastDay)}` : 'Add the date and length to track it'}
                        {!item.billId && <b>No bill saved</b>}
                      </span>
                      <PunchRow warranty={w} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
      {isTrialCopy && (
        <p className="trial">Trial copy: items stay in this browser and can disappear. Keep real bills in your own installed copy.</p>
      )}
      <div className="dock">
        <button type="button" className="button add" onClick={p.onAdd}>
          Add a bill
        </button>
      </div>
    </main>
  )
}
