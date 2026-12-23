import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { canEncrypt, passcodeProblem, tidyPasscode } from '../lib/crypto'
import { offline } from '../lib/offline'
import { AlreadyThere, type Vault } from '../lib/store'
import { Confirm, KeepIt } from './parts'

/** Locks after this long without a touch, or this long in the background. */
export const IDLE_MS = 5 * 60_000
export const AWAY_MS = 60_000

/** Set by the screens. While either is true, locking hides the screen but keeps what is on it. */
export interface Guard {
  unsaved: boolean
  picking: boolean
}

type Stage = 'loading' | 'failed' | 'insecure' | 'new' | 'code' | 'locked' | 'recover' | 'open'

export function Gate({ vault, guard, children }: { vault: Vault; guard: Guard; children: (lock: () => void) => ReactNode }) {
  const [stage, setStage] = useState<Stage>('loading')
  const [code, setCode] = useState('')
  // True while a half-filled form waits, hidden, behind the lock screen.
  const [held, setHeld] = useState(false)

  useEffect(() => {
    if (!canEncrypt()) return setStage('insecure')
    vault.exists().then(
      (yes) => setStage(yes ? 'locked' : 'new'),
      () => setStage('failed'),
    )
  }, [vault])

  const lock = useCallback(() => {
    if (!vault.open) return
    vault.lock()
    setHeld(guard.unsaved || guard.picking)
    setStage('locked')
  }, [vault, guard])

  // Another window erased everything, so this one starts over too.
  useEffect(
    () =>
      vault.listen((what) => {
        if (what !== 'erased') return
        vault.lock()
        guard.unsaved = guard.picking = false
        setHeld(false)
        setStage('new')
      }),
    [vault, guard],
  )
  useEffect(() => {
    if (stage === 'open') offline.keepReader()
  }, [stage])

  useEffect(() => {
    if (stage !== 'open') return
    let timer = setTimeout(lock, IDLE_MS)
    let leftAt = 0
    const touched = () => {
      clearTimeout(timer)
      timer = setTimeout(lock, IDLE_MS)
    }
    const moved = () => {
      clearTimeout(timer)
      if (document.hidden) {
        leftAt = Date.now()
        timer = setTimeout(lock, AWAY_MS)
      } else if (leftAt && Date.now() - leftAt >= AWAY_MS) lock() // timers sleep in the background
      else touched()
    }
    addEventListener('pointerdown', touched)
    addEventListener('keydown', touched)
    document.addEventListener('visibilitychange', moved)
    return () => {
      clearTimeout(timer)
      removeEventListener('pointerdown', touched)
      removeEventListener('keydown', touched)
      document.removeEventListener('visibilitychange', moved)
    }
  }, [stage, lock])

  const enter = () => setStage('open')
  /** After unlocking. A code that was never kept is replaced, and the new one is shown first. */
  const enterOrShow = (newCode?: string) => {
    setHeld(false)
    if (!newCode) return enter()
    setCode(newCode)
    setStage('code')
  }
  const eraseAll = async () => {
    await vault.erase()
    guard.unsaved = guard.picking = false
    setHeld(false)
    setStage('new')
  }

  return (
    <>
      {(stage === 'open' || held) && (
        <div hidden={stage !== 'open'} inert={stage !== 'open'}>
          {children(lock)}
        </div>
      )}
      {stage === 'insecure' && (
        <Card title="Open this app over https">
          <p>The browser only allows encryption on a secure address, so the app won’t save bills here. Use its https address, or localhost on your laptop.</p>
        </Card>
      )}
      {stage === 'failed' && <CantOpen />}
      {stage === 'new' && (
        <NewPasscode
          title="Protect your bills"
          text="Choose a passcode. It encrypts every bill on this phone. Only this passcode, or the recovery code you get next, opens them."
          button="Set passcode"
          extra={<KeepIt />}
          onSet={async (passcode) => {
            try {
              setCode(await vault.create(passcode))
              setStage('code')
            } catch (e) {
              if (!(e instanceof AlreadyThere)) throw e
              setStage('locked') // another window set the passcode first
            }
          }}
        />
      )}
      {stage === 'code' && (
        <Card title="Keep this recovery code">
          <RecoveryCode
            code={code}
            button="Open my bills"
            onDone={() => {
              setCode('')
              void vault.setSetting('codeKept', 'yes').catch(() => {})
              enter()
            }}
          />
        </Card>
      )}
      {stage === 'locked' && (
        <Unlock onUnlock={async (p) => enterOrShow(await vault.unlock(p))} onForgot={() => setStage('recover')} held={held} />
      )}
      {stage === 'recover' && (
        <Recover
          onBack={() => setStage('locked')}
          onRecover={async (c, p) => (await vault.recover(c, p), setHeld(false), enter())}
          onErase={eraseAll}
        />
      )}
    </>
  )
}

/** The browser refused to open its storage. Never start empty here: the bills may be fine. */
export function CantOpen() {
  return (
    <Card title="Your bills can’t be opened right now">
      <p>The browser didn’t let the app reach its storage. Nothing was deleted. Close other windows of this app, then try again.</p>
      <p>If it keeps happening, restart the phone, check that it isn’t out of space, and don’t use a private window. Don’t clear the browser’s data, because that deletes your bills.</p>
      <button type="button" className="button" onClick={() => location.reload()}>
        Try again
      </button>
    </Card>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  return (
    <main className="home gate">
      <section className="slip">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {children}
      </section>
    </main>
  )
}

export function SecretField(p: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password' | 'off'
  hint?: string
  error?: string
}) {
  const [shown, setShown] = useState(false)
  return (
    <div className="field">
      <label htmlFor={p.id}>{p.label}</label>
      <div className="secret">
        <input
          id={p.id}
          type={shown ? 'text' : 'password'}
          autoComplete={p.autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          value={p.value}
          aria-invalid={!!p.error}
          aria-describedby={p.error || p.hint ? `h-${p.id}` : undefined}
          onChange={(e) => p.onChange(e.target.value)}
        />
        <button type="button" className="link" onClick={() => setShown(!shown)} aria-label={shown ? `Hide ${p.label}` : `Show ${p.label}`}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {(p.error || p.hint) && (
        <small id={`h-${p.id}`} className={p.error ? 'error' : undefined} role={p.error ? 'alert' : undefined}>
          {p.error || p.hint}
        </small>
      )}
    </div>
  )
}

/** Two matching entries of a passcode that passes the rules. */
export function useNewPasscode() {
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [errors, setErrors] = useState<{ first?: string; second?: string }>({})
  const check = (): string | null => {
    const weak = passcodeProblem(first)
    const found = weak ? { first: weak } : tidyPasscode(first) !== tidyPasscode(second) ? { second: 'The two don’t match. Type it again.' } : {}
    setErrors(found)
    return Object.keys(found).length ? null : first
  }
  const fields = (
    <>
      <SecretField id="new-passcode" label="New passcode" autoComplete="new-password" value={first} onChange={setFirst} error={errors.first} hint="At least 10 characters, like three random words." />
      <SecretField id="repeat-passcode" label="Type it again" autoComplete="new-password" value={second} onChange={setSecond} error={errors.second} />
    </>
  )
  const clear = () => (setFirst(''), setSecond(''))
  return { fields, check, clear }
}

function NewPasscode(p: { title: string; text: string; button: string; extra?: ReactNode; onSet: (passcode: string) => Promise<void> }) {
  const { fields, check } = useNewPasscode()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const passcode = check()
    if (!passcode) return
    setBusy(true)
    try {
      await p.onSet(passcode)
    } catch {
      setBusy(false)
      setError('That didn’t work. The phone may be out of space. Free some up and try again.')
    }
  }
  return (
    <Card title={p.title}>
      <p>{p.text}</p>
      {p.extra}
      <form onSubmit={submit} noValidate>
        {fields}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="button" disabled={busy}>
          {busy ? 'Encrypting' : p.button}
        </button>
      </form>
    </Card>
  )
}

export function RecoveryCode({ code, button, onDone }: { code: string; button: string; onDone: () => void }) {
  const [kept, setKept] = useState(false)
  const [note, setNote] = useState('')
  return (
    <>
      <p>It’s the only way back in if you forget the passcode. Write it on paper or put it in your password manager. It won’t be shown again.</p>
      <p className="code">{code}</p>
      <button
        type="button"
        className="button quiet"
        onClick={() =>
          Promise.resolve(navigator.clipboard?.writeText(code) ?? Promise.reject())
            .then(() => setNote('Copied. Paste it somewhere safe.'))
            .catch(() => setNote('Press and hold the code to copy it.'))
        }
      >
        Copy code
      </button>
      <p role="status">{note}</p>
      <label className="tick">
        <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
        I’ve kept the code somewhere safe
      </label>
      <button type="button" className="button" disabled={!kept} onClick={onDone}>
        {button}
      </button>
    </>
  )
}

function Unlock({ onUnlock, onForgot, held }: { onUnlock: (p: string) => Promise<void>; onForgot: () => void; held: boolean }) {
  const [passcode, setPasscode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!passcode || busy) return
    setBusy(true)
    setError('')
    try {
      await onUnlock(passcode)
    } catch (err) {
      setError((err as Error).message)
      setPasscode('')
      setBusy(false)
    }
  }
  return (
    <Card title="Warranty keeper is locked">
      {held && <p>The bill you were adding is still here. Unlock to finish it.</p>}
      <form onSubmit={submit} noValidate>
        <SecretField id="passcode" label="Passcode" autoComplete="current-password" value={passcode} onChange={setPasscode} error={error} />
        <button type="submit" className="button" disabled={busy}>
          {busy ? 'Unlocking' : 'Unlock'}
        </button>
      </form>
      <button type="button" className="link" onClick={onForgot}>
        I forgot my passcode
      </button>
    </Card>
  )
}

function Recover(p: { onBack: () => void; onRecover: (code: string, passcode: string) => Promise<void>; onErase: () => Promise<void> }) {
  const { fields, check } = useNewPasscode()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const passcode = check()
    if (!code.trim()) return setError('Enter the recovery code you kept.')
    if (!passcode) return
    setBusy(true)
    setError('')
    try {
      await p.onRecover(code, passcode)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Card title="Use your recovery code">
      <form onSubmit={submit} noValidate>
        <SecretField id="recovery" label="Recovery code" autoComplete="off" value={code} onChange={setCode} error={error} />
        {fields}
        <button type="submit" className="button" disabled={busy}>
          {busy ? 'Opening' : 'Set new passcode'}
        </button>
      </form>
      <div className="links">
        <button type="button" className="link" onClick={p.onBack}>
          Back to the passcode
        </button>
        <button type="button" className="link red" onClick={() => setAsking(true)}>
          I don’t have the code, erase and start again
        </button>
      </div>
      {asking && (
        <Confirm
          title="Erase every bill?"
          text="All items and bills on this phone are deleted for good. Only a backup can bring them back."
          yes="Erase"
          no="Keep them"
          onYes={() => (setAsking(false), void p.onErase())}
          onNo={() => setAsking(false)}
        />
      )}
    </Card>
  )
}
