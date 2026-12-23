import { useMemo, useState, useSyncExternalStore } from 'react'
import { showDay } from '../lib/dates'
import { offline } from '../lib/offline'
import { drawSampleBill, SAMPLE_NOTE, sampleBills } from '../lib/samples'
import { isTrialCopy } from '../lib/saveFile'
import { newId, type Store } from '../lib/store'
import type { Day, Item } from '../lib/types'
import { byUrgency, timeLeft, warrantyOf } from '../lib/warranty'
import { KeepIt, PunchRow } from './parts'

type Filter = 'all' | 'soon' | 'covered' | 'ended' | 'nobill'

export function HomeScreen(p: {
  items: Item[]
  store: Store
  today: Day
  onOpen: (id: string) => void
  onAdd: () => void
  onSecurity: () => void
  onSamples: () => Promise<void>
  /** Items on the phone that no longer open. */
  damaged: number
  /** Items to mention in the backup reminder, or 0 for none. */
  loose: number
  onLater: () => void
  /** A half-filled bill waits from last time. */
  unfinished: boolean
  onDiscard: () => void
}) {
  const updateReady = useSyncExternalStore(offline.watch, offline.updateReady)
  const [problem, setProblem] = useState('')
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
    setProblem('')
    try {
      await saveSamples()
    } catch {
      setProblem('The samples didn’t save. The phone may be out of space.')
    }
    await p.onSamples()
    setBusy(false)
  }
  const saveSamples = async () => {
    for (const { bill, item } of sampleBills(p.today)) {
      const billId = newId()
      const { product, shop, boughtOn, price, invoiceNo, serialNo, warrantyMonths, supportEmail } = item as Item
      await p.store.save(
        {
          product, shop, boughtOn, price, invoiceNo, serialNo, warrantyMonths, supportEmail,
          supportPhone: '', notes: SAMPLE_NOTE, id: newId(), billId, claims: [], createdAt: Date.now(),
        },
        { id: billId, name: 'sample-bill.jpg', image: await drawSampleBill(bill) },
      )
    }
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

      {updateReady && (
        <section className="notice">
          <p>A new version is ready. You’ll enter your passcode again.</p>
          <button type="button" className="button" onClick={offline.update}>
            Update
          </button>
        </section>
      )}
      {p.damaged > 0 && (
        <section className="notice">
          <p>
            <b>{p.damaged === 1 ? 'One item' : `${p.damaged} items`} on this phone can’t be opened.</b> Restore your last backup to bring{' '}
            {p.damaged === 1 ? 'it' : 'them'} back.
          </p>
          <button type="button" className="button" onClick={p.onSecurity}>
            Restore a backup
          </button>
        </section>
      )}
      {p.unfinished && (
        <section className="notice">
          <p>You were adding a bill when the app closed. It’s still here.</p>
          <div className="row">
            <button type="button" className="button quiet" onClick={p.onDiscard}>
              Discard it
            </button>
            <button type="button" className="button" onClick={p.onAdd}>
              Finish it
            </button>
          </div>
        </section>
      )}
      {p.loose > 0 && (
        <section className="notice">
          <p>
            <b>{p.loose === 1 ? 'One item isn’t' : `${p.loose} items aren’t`} in a backup yet.</b> If this phone is lost, {p.loose === 1 ? 'it goes' : 'they go'}{' '}
            with it.
          </p>
          <div className="row">
            <button type="button" className="button quiet" onClick={p.onLater}>
              Later
            </button>
            <button type="button" className="button" onClick={p.onSecurity}>
              Back up now
            </button>
          </div>
        </section>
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
          {problem && <p className="error" role="alert">{problem}</p>}
          <button type="button" className="link" onClick={p.onSecurity}>
            Moving from another phone? Restore a backup
          </button>
          <KeepIt />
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
