import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Store } from '../lib/store'
import type { BillFile } from '../lib/types'
import type { Warranty } from '../lib/warranty'

const PUNCHES = 24

/** A row of 24 marks. Used-up time is punched out, so what is left is what still shows. */
export function PunchRow({ warranty }: { warranty: Warranty }) {
  if (warranty.state === 'unknown') return null
  const left = Math.ceil(warranty.left * PUNCHES)
  return (
    <div className="punches" aria-hidden="true">
      {Array.from({ length: PUNCHES }, (_, i) => (
        <i key={i} data-used={i < PUNCHES - left} />
      ))}
    </div>
  )
}

export function TopBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="topbar">
      <button type="button" className="back" onClick={onBack} aria-label="Back">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </button>
      <h1 tabIndex={-1}>{title}</h1>
    </header>
  )
}

export function Confirm(p: {
  title: string
  text: string
  yes: string
  no: string
  onYes: () => void
  onNo: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog ref={ref} aria-labelledby="confirm-title" onCancel={(e) => (e.preventDefault(), p.onNo())}>
      <h2 id="confirm-title">{p.title}</h2>
      <p>{p.text}</p>
      <div className="row">
        <button type="button" className="button quiet" onClick={p.onNo}>
          {p.no}
        </button>
        <button type="button" className="button danger" onClick={p.onYes}>
          {p.yes}
        </button>
      </div>
    </dialog>
  )
}

export function useBlobUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return setUrl(undefined)
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

export function useBill(store: Store, id: string | null): BillFile | undefined {
  const [bill, setBill] = useState<BillFile>()
  useEffect(() => {
    let live = true
    setBill(undefined)
    if (id) void store.bill(id).then((b) => live && setBill(b))
    return () => void (live = false)
  }, [store, id])
  return bill
}

/** The bill as a small picture. A tap opens it full screen, and another tap zooms in. */
export function BillPicture({ image, children }: { image: Blob; children?: ReactNode }) {
  const url = useBlobUrl(image)
  const ref = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(false)
  if (!url) return null
  return (
    <figure className="bill">
      <button
        type="button"
        onClick={() => {
          setZoom(false)
          ref.current?.showModal()
        }}
        aria-label="Open the bill full screen"
      >
        <img src={url} alt="The saved bill" />
      </button>
      {children && <figcaption>{children}</figcaption>}
      <dialog ref={ref} className="viewer" aria-label="Bill">
        <div className="viewer-bar">
          <button type="button" className="button quiet" onClick={() => setZoom(!zoom)}>
            {zoom ? 'Fit to screen' : 'Zoom in'}
          </button>
          <button type="button" className="button quiet" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
        <div className="viewer-scroll">
          <img src={url} alt="The saved bill, full size" data-zoom={zoom} onClick={() => setZoom(!zoom)} />
        </div>
      </dialog>
    </figure>
  )
}
