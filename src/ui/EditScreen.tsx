import { useEffect, useRef, useState, type FormEvent } from 'react'
import { readBill, type BillReading } from '../lib/readBill'
import { drawSampleBill, sampleBills } from '../lib/samples'
import { openBillFile, readPhoto } from '../lib/scan'
import { Locked, newId, type Store } from '../lib/store'
import { emptyDraft, type BillFile, type Day, type Item, type ItemDraft, type Unfinished } from '../lib/types'
import { showLength } from '../lib/warranty'
import { BillPicture, FilePick, TopBar, useBill } from './parts'

type Reading =
  | { state: 'idle' }
  | { state: 'reading'; share: number }
  | { state: 'done'; found: number; text: string }
  | { state: 'failed' }

const LENGTHS = [6, 12, 24, 36, 60]
const ANY_BILL = 'image/*,application/pdf,.pdf'
type Field = keyof ItemDraft

export function EditScreen(p: {
  item?: Item
  store: Store
  today: Day
  onUnsaved: (yes: boolean) => void
  onPicking: (yes: boolean) => void
  onBack: () => void
  onSave: (item: Item, bill?: BillFile) => Promise<void>
  /** A new bill that was still being filled in when the app last closed. */
  unfinished?: Unfinished
  /** Keeps the half-filled form, so it survives the phone closing the app. */
  onKeep: (form: Unfinished) => void
}) {
  const from = p.unfinished
  const [started, setStarted] = useState(!!p.item || !!from)
  const [draft, setDraft] = useState<ItemDraft>(() => (p.item ? pick(p.item) : (from?.draft ?? emptyDraft)))
  const [priceText, setPriceText] = useState(p.item?.price ? String(p.item.price) : (from?.priceText ?? ''))
  const [other, setOther] = useState(() => !!draft.warrantyMonths && !LENGTHS.includes(draft.warrantyMonths))
  const [newBill, setNewBill] = useState<BillFile | undefined>(from?.bill)
  const [reading, setReading] = useState<Reading>({ state: 'idle' })
  const [fromBill, setFromBill] = useState<Set<Field>>(new Set())
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const { bill: savedBill } = useBill(p.store, p.item?.billId ?? null)
  const bill = newBill ?? savedBill
  const touched = useRef(new Set<Field>(from ? (Object.keys(from.draft) as Field[]).filter((k) => from.draft[k]) : []))
  const job = useRef(0)
  useEffect(() => {
    if (from) p.onUnsaved(true)
    // The app closed before the picture was read, so read it now.
    if (from?.bill && !from.draft.product) void read(from.bill, '', ++job.current)
    return () => void job.current++
  }, [])

  // The camera often makes a phone close the app behind it. Keep a new bill as it is filled in:
  // the picture at once, typing after a short pause or as soon as the app leaves the screen.
  const keep = useRef(() => {})
  keep.current = () => {
    if (!p.item && !saving && (newBill || touched.current.size)) p.onKeep({ draft, priceText, bill: newBill })
  }
  useEffect(() => keep.current(), [newBill])
  useEffect(() => {
    const t = setTimeout(() => keep.current(), 1500)
    return () => clearTimeout(t)
  }, [draft, priceText])
  useEffect(() => {
    const away = () => void (document.hidden && keep.current())
    document.addEventListener('visibilitychange', away)
    return () => document.removeEventListener('visibilitychange', away)
  }, [])

  const change = <K extends Field>(key: K, value: ItemDraft[K]) => {
    touched.current.add(key)
    p.onUnsaved(true)
    setDraft((d) => ({ ...d, [key]: value }))
    setFromBill((s) => new Set([...s].filter((k) => k !== key)))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  const useFile = async (file: File) => {
    const mine = ++job.current
    const live = () => mine === job.current
    setProblem('')
    try {
      const { bill: opened, text: inside } = await openBillFile(file)
      if (!live()) return
      setNewBill(opened)
      setStarted(true)
      p.onUnsaved(true)
      await read(opened, inside, mine)
    } catch (e) {
      if (live()) setProblem((e as Error).message)
    }
  }

  /** Fills the form from the bill. When it can't be read, the picture stays and the person types. */
  const read = async (opened: BillFile, inside: string, mine: number) => {
    const live = () => mine === job.current
    setReading({ state: 'reading', share: 0 })
    try {
      let text = inside
      if (text.length < 40) text = await readPhoto(opened.image, (share) => live() && setReading({ state: 'reading', share }))
      if (!live()) return
      const found = fill(readBill(text, p.today))
      setReading({ state: 'done', found, text })
    } catch {
      if (live()) setReading({ state: 'failed' })
    }
  }

  /** Fills only what is empty, so nothing the person typed is replaced. */
  const fill = (r: BillReading): number => {
    const keys = (Object.keys(r) as (keyof BillReading)[]).filter((k) => !touched.current.has(k) && !(p.item && p.item[k]))
    setDraft((d) => ({ ...d, ...Object.fromEntries(keys.map((k) => [k, r[k]])) }))
    if (keys.includes('price')) setPriceText(String(r.price))
    if (keys.includes('warrantyMonths')) setOther(!LENGTHS.includes(r.warrantyMonths!))
    setFromBill(new Set(keys))
    return keys.length
  }

  const picker = { onPicking: p.onPicking, onFile: (file: File) => void useFile(file) }

  const trySample = () =>
    drawSampleBill(sampleBills(p.today)[0]!.bill).then(
      (image) => useFile(new File([image], 'sample-bill.jpg', { type: 'image/jpeg' })),
      (e: Error) => setProblem(e.message),
    )

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const next: ItemDraft = trimmed(draft)
    const wrong: Partial<Record<Field, string>> = {}
    if (!next.product) wrong.product = 'Enter what you bought, so you can find it later.'
    if (next.boughtOn && next.boughtOn > p.today) wrong.boughtOn = 'This date is in the future. Check it against the bill.'
    const price = priceText.replace(/[,\s₹]/g, '')
    if (price && !(Number(price) >= 0)) wrong.price = 'Use numbers only, like 1499.'
    next.price = price ? Number(price) : null
    if (other && next.warrantyMonths > 300) wrong.warrantyMonths = 'Enter 300 months or fewer.'
    if (next.supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.supportEmail)) wrong.supportEmail = 'Check this address, like care@brand.com.'
    setErrors(wrong)
    const first = Object.keys(wrong)[0]
    if (first) return document.getElementById(`f-${first}`)?.focus()
    setSaving(true)
    try {
      await p.onSave(
        {
          ...next,
          id: p.item?.id ?? newId(),
          billId: newBill?.id ?? p.item?.billId ?? null,
          claims: p.item?.claims ?? [],
          createdAt: p.item?.createdAt ?? Date.now(),
        },
        newBill,
      )
    } catch (e) {
      setSaving(false)
      if (e instanceof Locked) return // the lock screen is showing, and the form is still filled in
      setProblem('This didn’t save. The phone may be out of space. Free some up, then press Save again.')
    }
  }

  const field = (key: Field, label: string, input: { type?: string; inputMode?: 'email' | 'tel' | 'decimal'; hint?: string } = {}) => (
    <div className="field" data-read={fromBill.has(key)}>
      <label htmlFor={`f-${key}`}>
        {label}
        {fromBill.has(key) && <em>from the bill</em>}
      </label>
      <input
        id={`f-${key}`}
        type={input.type ?? 'text'}
        inputMode={input.inputMode}
        max={input.type === 'date' ? p.today : undefined}
        autoComplete="off"
        value={key === 'price' ? priceText : String(draft[key] ?? '')}
        aria-invalid={!!errors[key]}
        aria-describedby={errors[key] || input.hint ? `h-${key}` : undefined}
        onChange={(e) => {
          if (key === 'price') {
            setPriceText(e.target.value)
            change('price', null)
          } else change(key as 'product', e.target.value)
        }}
      />
      {(errors[key] || input.hint) && (
        <small id={`h-${key}`} className={errors[key] ? 'error' : undefined}>
          {errors[key] ?? input.hint}
        </small>
      )}
    </div>
  )

  const pickers = (
    <>
      <FilePick className="button pick" accept="image/*" camera {...picker}>
        Take a photo
      </FilePick>
      <FilePick className="button pick quiet" accept={ANY_BILL} {...picker}>
        Choose a photo or PDF
      </FilePick>
    </>
  )

  if (!started) {
    return (
      <main className="sheet">
        <TopBar title="Add a bill" onBack={p.onBack} />
        <div className="body start">
          <p>Lay the bill flat in good light and fill the frame with it.</p>
          {pickers}
          {problem && <p className="error" role="alert">{problem}</p>}
          <div className="links">
            <button type="button" className="link" onClick={() => setStarted(true)}>
              I don’t have the bill, type the details
            </button>
            <button type="button" className="link" onClick={trySample}>
              Try it with a sample bill
            </button>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="sheet">
      <TopBar title={p.item ? 'Edit item' : 'Check the details'} onBack={p.onBack} />
      <form className="body" onSubmit={submit} noValidate>
        {bill && <BillPicture image={bill.image}>Tap to compare</BillPicture>}
        <div className="reading" role="status">
          {reading.state === 'reading' && (
            <>
              <p>Reading the bill on your phone. You can start typing.</p>
              <progress value={reading.share} max={1} aria-label="Reading the bill" />
            </>
          )}
          {reading.state === 'done' && (
            <p>
              {reading.found
                ? `Filled ${reading.found} ${reading.found === 1 ? 'detail' : 'details'} from the bill. Check each one, since small print is easy to misread.`
                : 'Couldn’t pick out any details. The bill is kept, so type them in below.'}
            </p>
          )}
          {reading.state === 'failed' && bill && <p>Couldn’t read this one. The bill is kept, so type the details in below.</p>}
        </div>
        {!bill && !p.item?.billId && <div className="late-pick">{pickers}</div>}

        {field('product', 'What did you buy?')}
        {field('boughtOn', 'Bought on', { type: 'date' })}
        <fieldset className="field" data-read={fromBill.has('warrantyMonths')}>
          <legend>
            Warranty
            {fromBill.has('warrantyMonths') && <em>from the bill</em>}
          </legend>
          <div className="lengths">
            {LENGTHS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={!other && draft.warrantyMonths === m}
                onClick={() => {
                  setOther(false)
                  change('warrantyMonths', draft.warrantyMonths === m && !other ? 0 : m)
                }}
              >
                {showLength(m)}
              </button>
            ))}
            <button type="button" aria-pressed={other} onClick={() => setOther(!other)}>
              Other
            </button>
          </div>
          {other && (
            <label className="months">
              <input
                id="f-warrantyMonths"
                type="number"
                min={1}
                max={300}
                inputMode="numeric"
                value={draft.warrantyMonths || ''}
                onChange={(e) => change('warrantyMonths', Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
              months
            </label>
          )}
          {errors.warrantyMonths && <small className="error">{errors.warrantyMonths}</small>}
        </fieldset>
        {field('shop', 'Shop or website')}
        {field('price', 'Price paid (₹)', { inputMode: 'decimal' })}
        {field('serialNo', 'Serial number', { hint: 'Service centres ask for this first. It is often under the product or on the box.' })}
        {field('invoiceNo', 'Invoice number')}
        {field('supportEmail', 'Service email', { type: 'email', inputMode: 'email' })}
        {field('supportPhone', 'Service phone or WhatsApp', { type: 'tel', inputMode: 'tel' })}
        <div className="field">
          <label htmlFor="f-notes">Notes</label>
          <textarea id="f-notes" rows={3} value={draft.notes} onChange={(e) => change('notes', e.target.value)} />
        </div>
        {bill && (
          <FilePick className="link swap" accept={ANY_BILL} {...picker}>
            Use a different bill
          </FilePick>
        )}
        {reading.state === 'done' && reading.text && (
          <details>
            <summary>All the text read from the bill</summary>
            <pre>{reading.text}</pre>
          </details>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="dock">
          <button type="submit" className="button" disabled={saving}>
            {saving ? 'Saving' : 'Save'}
          </button>
        </div>
      </form>
    </main>
  )
}

function pick(item: Item): ItemDraft {
  const { id: _i, claims: _c, createdAt: _t, billId: _b, ...draft } = item
  return draft
}

function trimmed(d: ItemDraft): ItemDraft {
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])) as unknown as ItemDraft
}
