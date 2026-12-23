import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { install, isApple, isInsideApp, isInstalled } from '../lib/phone'
import { isTrialCopy } from '../lib/saveFile'
import { Locked, type Store } from '../lib/store'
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

export function useBill(store: Store, id: string | null): { bill?: BillFile; lost: boolean } {
  const [found, setFound] = useState<{ bill?: BillFile; lost: boolean }>({ lost: false })
  useEffect(() => {
    let live = true
    setFound({ lost: false })
    if (id)
      store.bill(id).then(
        (bill) => live && setFound({ bill, lost: !bill }),
        (e) => live && setFound({ lost: !(e instanceof Locked) }),
      )
    return () => void (live = false)
  }, [store, id])
  return found
}

/**
 * A button that opens the camera or the file chooser. Both put the app in the background, so
 * `onPicking` tells the lock to keep this screen, hidden, instead of closing it.
 */
export function FilePick(p: {
  className: string
  accept?: string
  camera?: boolean
  onPicking: (yes: boolean) => void
  onFile: (file: File) => void
  children: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  // React doesn't pass on this event for a file input, so it is heard directly.
  useEffect(() => {
    const el = input.current!
    const cancelled = () => p.onPicking(false)
    el.addEventListener('cancel', cancelled)
    return () => el.removeEventListener('cancel', cancelled)
  })
  return (
    <label className={p.className}>
      {p.children}
      <input
        ref={input}
        type="file"
        accept={p.accept}
        capture={p.camera ? 'environment' : undefined}
        onClick={() => p.onPicking(true)}
        onChange={(e) => {
          p.onPicking(false)
          const file = e.target.files?.[0]
          e.target.value = '' // so the same file can be chosen again
          if (file) p.onFile(file)
        }}
      />
    </label>
  )
}

/** How to keep the app on this phone, or nothing when it is installed already. */
export function KeepIt() {
  const canInstall = useSyncExternalStore(install.watch, install.ready)
  if (isTrialCopy || isInstalled()) return null
  if (isInsideApp())
    return <p>This page is open inside another app, which can wipe it at any time. Open it in Chrome or Safari before you add a bill.</p>
  if (isApple())
    return (
      <p>
        On iPhone and iPad, add the app to your home screen first: tap <b>Share</b>, then <b>Add to Home Screen</b>, and open it from there. Safari deletes what a
        page saved after 7 days without a visit, and the home screen app starts with its own empty storage.
      </p>
    )
  if (!canInstall) return null
  return (
    <>
      <p>Install the app to open it from your home screen, even with no network.</p>
      <button type="button" className="button quiet" onClick={() => void install.ask()}>
        Install the app
      </button>
    </>
  )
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
