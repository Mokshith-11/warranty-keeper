import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { readBill, type BillReading } from '../lib/readBill'
import { drawSampleBill, sampleBills } from '../lib/samples'
import { openBillFile, readPhoto } from '../lib/scan'
import { Locked, newId, type Store } from '../lib/store'
import { emptyDraft, type BillFile, type Day, type Item, type ItemDraft } from '../lib/types'
import { showLength } from '../lib/warranty'
import { BillPicture, TopBar, useBill } from './parts'

type Reading =
  | { state: 'idle' }
  | { state: 'reading'; share: number }
  | { state: 'done'; found: number; text: string }
  | { state: 'failed'; why: string }

const LENGTHS = [6, 12, 24, 36, 60]
type Field = keyof ItemDraft

export function EditScreen(p: {
  item?: Item
  store: Store
  today: Day
  onUnsaved: (yes: boolean) => void
  onPicking: (yes: boolean) => void
  onBack: () => void
  onSave: (item: Item, bill?: BillFile) => Promise<void>
}) {
  const [started, setStarted] = useState(!!p.item)
  const [draft, setDraft] = useState<ItemDraft>(() => (p.item ? pick(p.item) : emptyDraft))
  const [priceText, setPriceText] = useState(p.item?.price ? String(p.item.price) : '')
  const [other, setOther] = useState(() => !!p.item?.warrantyMonths && !LENGTHS.includes(p.item.warrantyMonths))
  const [newBill, setNewBill] = useState<BillFile>()
  const [reading, setReading] = useState<Reading>({ state: 'idle' })
  const [fromBill, setFromBill] = useState<Set<Field>>(new Set())
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const savedBill = useBill(p.store, p.item?.billId ?? null)
  const bill = newBill ?? savedBill
  const touched = useRef(new Set<Field>())
  const job = useRef(0)
  useEffect(() => () => void job.current++, [])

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
      setReading({ state: 'reading', share: 0 })
      let text = inside
      if (text.length < 40) text = await readPhoto(opened.image, (share) => live() && setReading({ state: 'reading', share }))
      if (!live()) return
      const found = fill(readBill(text, p.today))
      setReading({ state: 'done', found, text })
    } catch (e) {
      if (!live()) return
      // The picture opened but couldn't be read: keep it and let the person type.
      const why = (e as Error).message
      setNewBill((b) => {
        if (!b) setProblem(why)
        return b
      })
      setReading({ state: 'failed', why })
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

  // The camera and the file chooser put the app in the background. If it locks meanwhile, this
  // screen waits behind the lock instead of closing, so the photo isn't lost.
  const picker = {
    type: 'file',
    onClick: () => p.onPicking(true),
    onCancel: () => p.onPicking(false),
  } as const
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    p.onPicking(false)
    const file = e.target.files?.[0]
    e.target.value = '' // so the same file can be chosen again
    if (file) void useFile(file)
  }

  const trySample = async () => {
    const image = await drawSampleBill(sampleBills(p.today)[0]!.bill)
    await useFile(new File([image], 'sample-bill.jpg', { type: 'image/jpeg' }))
  }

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
      <label className="button pick">
        Take a photo
        <input {...picker} accept="image/*" capture="environment" onChange={onFile} />
      </label>
      <label className="button pick quiet">
        Choose a photo or PDF
        <input {...picker} accept="image/*,application/pdf,.pdf" onChange={onFile} />
      </label>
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
          <label className="link swap">
            Use a different bill
            <input {...picker} accept="image/*,application/pdf,.pdf" onChange={onFile} />
          </label>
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
