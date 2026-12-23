import { useState } from 'react'
import { reminderFile } from '../lib/calendar'
import { claimNeeds, rupees } from '../lib/claim'
import { showDay } from '../lib/dates'
import { fileName, saveFile } from '../lib/saveFile'
import type { Store } from '../lib/store'
import type { Day, Item } from '../lib/types'
import { showLength, timeLeft, warrantyOf } from '../lib/warranty'
import { BillPicture, Confirm, PunchRow, TopBar, useBill } from './parts'

export function DetailScreen(p: {
  item: Item
  store: Store
  today: Day
  onBack: () => void
  onEdit: () => void
  onClaim: () => void
  onDelete: () => Promise<void>
  onNote: (text: string) => void
}) {
  const { item } = p
  const [asking, setAsking] = useState(false)
  const { bill, lost } = useBill(p.store, item.billId)
  const w = warrantyOf(item, p.today)
  const needs = claimNeeds(item)
  const missing = needs.filter((n) => !n.ready)

  const keep = async (name: string, data: Blob, done: string) => {
    try {
      await saveFile(name, data)
      p.onNote(done)
    } catch {
      p.onNote('The file wasn’t saved')
    }
  }
  const remind = () => {
    const ics = reminderFile(item)
    if (ics) void keep(fileName(`${item.product} warranty`, 'ics'), new Blob([ics], { type: 'text/calendar' }), 'Open the file to add it to your calendar')
  }

  const rows: [string, string][] = [
    ['Bought on', item.boughtOn && showDay(item.boughtOn)],
    ['Warranty', item.warrantyMonths ? showLength(item.warrantyMonths) : ''],
    ['Shop', item.shop],
    ['Price paid', item.price ? rupees(item.price) : ''],
    ['Serial number', item.serialNo],
    ['Invoice number', item.invoiceNo],
    ['Service email', item.supportEmail],
    ['Service phone', item.supportPhone],
    ['Notes', item.notes],
  ]

  return (
    <main className="sheet">
      <TopBar title={item.product} onBack={p.onBack} />
      <section className="cover" data-state={w.state}>
        <p className="big">{timeLeft(w)}</p>
        <p>
          {w.lastDay
            ? `${w.state === 'ended' ? 'Was covered' : 'Covered'} until ${showDay(w.lastDay)}`
            : 'Add the purchase date and warranty length to start the countdown.'}
        </p>
        <PunchRow warranty={w} />
      </section>
      <div className="body">
        <div className="row">
          <button type="button" className="button" onClick={p.onClaim}>
            Draft a claim
          </button>
          {w.daysLeft !== null && w.daysLeft > 0 ? (
            <button type="button" className="button quiet" onClick={remind}>
              Add a reminder
            </button>
          ) : (
            <button type="button" className="button quiet" onClick={p.onEdit}>
              Edit
            </button>
          )}
        </div>

        <section>
          <h2>{missing.length ? 'Before you need to claim' : 'Ready to claim'}</h2>
          <ul className="needs">
            {needs.map((n) => (
              <li key={n.label} data-ready={n.ready}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  {n.ready ? <path d="M5 12.500l4.500 4.500L19 7.500" /> : <circle cx="12" cy="12" r="7" />}
                </svg>
                <span>
                  <b>{n.label}</b>
                  {n.ready ? ' saved' : <small>{n.hint}</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {lost && (
          <section>
            <h2>Bill</h2>
            <p className="error">This bill’s picture is damaged and can’t be opened. Restore your last backup to get it back, or add the bill again under Edit details.</p>
          </section>
        )}
        {bill && (
          <section>
            <h2>Bill</h2>
            <BillPicture image={bill.image} />
            <button
              type="button"
              className="link"
              onClick={() =>
                bill.original
                  ? keep(fileName(`${item.product} bill`, 'pdf'), bill.original, 'Bill saved to your files')
                  : keep(fileName(`${item.product} bill`, 'jpg'), bill.image, 'Bill saved to your files')
              }
            >
              {bill.original ? 'Save the original PDF' : 'Save the picture'}
            </button>
          </section>
        )}

        <section>
          <h2>Details</h2>
          <dl>
            {rows
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </dl>
        </section>

        {item.claims.length > 0 && (
          <section>
            <h2>Messages you sent</h2>
            {item.claims.map((c) => (
              <details key={c.id}>
                <summary>
                  {c.kind === 'service' ? 'Claim' : 'Request for a bill copy'}, {showDay(c.sentOn)}
                </summary>
                <pre>{c.text}</pre>
              </details>
            ))}
          </section>
        )}

        <div className="links">
          <button type="button" className="link" onClick={p.onEdit}>
            Edit details
          </button>
          <button type="button" className="link red" onClick={() => setAsking(true)}>
            Delete this item
          </button>
        </div>
      </div>
      {asking && (
        <Confirm
          title={`Delete ${item.product}?`}
          text="This also deletes its saved bill. You can’t undo it."
          yes="Delete"
          no="Keep it"
          onYes={() => {
            setAsking(false)
            void p.onDelete()
          }}
          onNo={() => setAsking(false)}
        />
      )}
    </main>
  )
}
