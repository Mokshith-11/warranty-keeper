import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { makeBackup, restoreBackup, type Restored } from '../lib/backup'
import { needsBackup } from '../lib/nudge'
import { offline } from '../lib/offline'
import { isInstalled } from '../lib/phone'
import { isTrialCopy, saveFile } from '../lib/saveFile'
import type { Vault } from '../lib/store'
import { stampOf, type Day, type Item } from '../lib/types'
import { RecoveryCode, SecretField, useNewPasscode } from './Gate'
import { FilePick, KeepIt, TopBar } from './parts'

interface Props {
  vault: Vault
  items: Item[]
  today: Day
  onBack: () => void
  onLock: () => void
  onNote: (text: string) => void
  onPicking: (yes: boolean) => void
  onRestored: () => Promise<void>
  onBackedUp: () => void
}

export function SecurityScreen(p: Props) {
  return (
    <main className="sheet">
      <TopBar title="Security and backup" onBack={p.onBack} />
      <div className="body">
        <Backup {...p} />
        <Restore {...p} />
        <section>
          <h2>Lock</h2>
          <p>Every bill is encrypted with your passcode. The app locks after 5 minutes without a touch, or 1 minute in the background.</p>
          <button type="button" className="button quiet" onClick={p.onLock}>
            Lock now
          </button>
        </section>
        <div>
          <ChangePasscode {...p} />
          <ChangeCode {...p} />
          <Privacy />
          <About />
        </div>
      </div>
    </main>
  )
}

/** Runs a step, shows it as busy, and puts its error under the field. */
function useStep() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (step: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await step()
    } catch (e) {
      setError((e as Error).message || 'That didn’t work. Try again.')
    }
    setBusy(false)
  }
  return { busy, error, run }
}

function Backup(p: Props) {
  const [passcode, setPasscode] = useState('')
  const [ready, setReady] = useState<{ file: File; items: number; lostBills: number }>()
  const [cleared, setCleared] = useState(false)
  const { busy, error, run } = useStep()
  // Whether the browser promised not to clear this app's data when the phone runs low on space.
  useEffect(() => void navigator.storage?.persisted?.().then((yes) => setCleared(!yes)).catch(() => {}), [])
  // A backup made before the latest change would miss it.
  const contents = p.items.map((i) => `${i.id}:${stampOf(i)}`).join()
  useEffect(() => setReady(undefined), [contents])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      await p.vault.check(passcode)
      const { file, items, lostBills } = await makeBackup(p.vault, passcode)
      setPasscode('')
      setReady({ file: new File([file], `warranty-keeper-${p.today}.txt`, { type: 'text/plain' }), items, lostBills })
    })
  }
  const done = (text: string) => {
    void p.vault.setSetting('backupAt', String(Date.now())).then(p.onBackedUp, () => {})
    p.onNote(text)
  }
  const files = ready ? [ready.file] : []
  const canShare = !!ready && !!navigator.canShare?.({ files })
  const share = async () => {
    try {
      await navigator.share({ files })
      done('Backup sent')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') p.onNote('Sending isn’t available here. Save it to this phone instead.')
    }
  }

  return (
    <section>
      <h2>Save a backup</h2>
      <p>
        Your bills are only on this phone, so a lost phone means lost bills. The backup is one encrypted file, and it opens only with the passcode you have
        today.
      </p>
      {cleared && !isInstalled() && !isTrialCopy && <p>This browser may also clear the app’s data when the phone runs low on space, so back up often.</p>}
      {ready ? (
        <div className="ready" role="status">
          <p>
            <b>
              The backup is ready, with {ready.items} {ready.items === 1 ? 'item' : 'items'}.
            </b>{' '}
            Keep it somewhere other than this phone, such as your Drive or mail.
          </p>
          {ready.lostBills > 0 && (
            <p className="error">
              {ready.lostBills} bill {ready.lostBills === 1 ? 'picture is' : 'pictures are'} damaged on this phone, so the backup doesn’t hold{' '}
              {ready.lostBills === 1 ? 'it' : 'them'}.
            </p>
          )}
          {canShare && (
            <button type="button" className="button" onClick={share}>
              Send to Drive, mail or another app
            </button>
          )}
          <button
            type="button"
            className={`button ${canShare ? 'quiet' : ''}`}
            onClick={() =>
              void saveFile(ready.file.name, ready.file).then(
                () => done('Encrypted backup saved to your downloads'),
                () => p.onNote('The file wasn’t saved'),
              )
            }
          >
            Save to this phone
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <SecretField id="backup-passcode" label="Your passcode" autoComplete="current-password" value={passcode} onChange={setPasscode} error={error} />
          <button type="submit" className="button" disabled={busy || !p.items.length || !passcode}>
            {busy ? 'Encrypting and checking' : 'Make a backup'}
          </button>
        </form>
      )}
    </section>
  )
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function restoredText({ added, kept, lostBills }: Restored): string {
  const parts = [added || !kept ? `${count(added, 'item', 'items')} restored` : 'Nothing to restore, everything here is up to date']
  if (added && kept) parts.push(`${kept} already up to date`)
  if (lostBills) parts.push(`${count(lostBills, 'bill picture was', 'bill pictures were')} missing from the file`)
  return parts.join(', ')
}

function Restore(p: Props) {
  const [file, setFile] = useState<File>()
  const [passcode, setPasscode] = useState('')
  const { busy, error, run } = useStep()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (file)
      void run(async () => {
        const allBackedUp = !needsBackup(p.items, Number(await p.vault.setting('backupAt')), Infinity)
        const result = await restoreBackup(p.vault, file, passcode).finally(p.onRestored)
        if (allBackedUp) await p.vault.setSetting('backupAt', String(Date.now())).then(p.onBackedUp, () => {})
        setFile(undefined)
        setPasscode('')
        p.onNote(restoredText(result))
      })
  }
  return (
    <section>
      <h2>Restore a backup</h2>
      <p>This adds what the file holds. Anything you changed here later stays as it is.</p>
      <form onSubmit={submit} noValidate>
        {/* No file type filter: some phones then grey out the file the app itself saved. */}
        <FilePick className="button pick quiet" onPicking={p.onPicking} onFile={setFile}>
          {file ? file.name : 'Choose the backup file'}
        </FilePick>
        {file && (
          <>
            <SecretField id="restore-passcode" label="Passcode of that backup" autoComplete="off" value={passcode} onChange={setPasscode} error={error} hint="The one you had when you saved it." />
            <button type="submit" className="button" disabled={busy}>
              {busy ? 'Restoring' : 'Restore'}
            </button>
          </>
        )}
      </form>
      {isTrialCopy && <p>This is a trial copy. A backup from here opens in your own installed copy.</p>}
    </section>
  )
}

function ChangePasscode(p: Props) {
  const [current, setCurrent] = useState('')
  const { fields, check, clear } = useNewPasscode()
  const { busy, error, run } = useStep()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const next = check()
    if (!next) return
    void run(async () => {
      await p.vault.changePasscode(current, next)
      setCurrent('')
      clear()
      p.onNote('Passcode changed')
    })
  }
  return (
    <details>
      <summary>Change your passcode</summary>
      <form onSubmit={submit} noValidate>
        <SecretField id="current-passcode" label="Current passcode" autoComplete="current-password" value={current} onChange={setCurrent} error={error} />
        {fields}
        <button type="submit" className="button" disabled={busy || !current}>
          {busy ? 'Changing' : 'Change passcode'}
        </button>
        <p>Your recovery code stays the same. Older backups still open with the old passcode.</p>
      </form>
    </details>
  )
}

function ChangeCode(p: Props) {
  const [passcode, setPasscode] = useState('')
  const [code, setCode] = useState('')
  const { busy, error, run } = useStep()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      setCode(await p.vault.changeRecoveryCode(passcode))
      setPasscode('')
    })
  }
  return (
    <details>
      <summary>Lost your recovery code?</summary>
      {code ? (
        <div className="ready">
          <RecoveryCode
            code={code}
            button="Done"
            onDone={() => {
              setCode('')
              void p.vault.setSetting('codeKept', 'yes').catch(() => {})
              p.onNote('The new recovery code works now, and the old one doesn’t')
            }}
          />
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <p>Make a new one now, while you still know the passcode. The old code stops working.</p>
          <SecretField id="code-passcode" label="Passcode for a new code" autoComplete="current-password" value={passcode} onChange={setPasscode} error={error} />
          <button type="submit" className="button" disabled={busy || !passcode}>
            {busy ? 'Making it' : 'Make a new recovery code'}
          </button>
        </form>
      )}
    </details>
  )
}

function Privacy() {
  return (
    <details>
      <summary>Privacy</summary>
      <p>There is no account, no ads and no tracking. Your bills, photos, details and name stay on this phone, encrypted. The people who run this app can’t see them.</p>
      <p>They leave the phone only when you send a claim, share or save a bill, or keep a backup somewhere. A reminder you add shows the product’s name in your calendar.</p>
      <p>The app’s own files come from its web host, Vercel. Like any website host, it sees your internet address and the time when your phone fetches them.</p>
      <p>To delete everything, lock the app, tap “I forgot my passcode”, then erase. Copies you saved or sent stay where you put them.</p>
    </details>
  )
}

const REPO = 'https://github.com/Mokshith-11/warranty-keeper'

function About() {
  const kept = useSyncExternalStore(offline.watch, offline.readerKept)
  return (
    <details>
      <summary>About this app</summary>
      <p>
        Version {__APP_VERSION__}.{kept && ' It works with no network, photo reading included.'}
      </p>
      <KeepIt />
      <p>The dates, amounts and claim messages are only as right as the details you save. Check them against the bill, and check the brand’s own warranty terms.</p>
      <div className="links">
        <a className="link" target="_blank" rel="noopener noreferrer" href={`${REPO}/issues`}>
          Report a problem on GitHub
        </a>
        {!isTrialCopy && (
          <a className="link" target="_blank" rel="noopener noreferrer" href="./licenses.txt">
            Open-source licences
          </a>
        )}
      </div>
      <p>Reports on GitHub are public, so leave out your bills and personal details.</p>
    </details>
  )
}
