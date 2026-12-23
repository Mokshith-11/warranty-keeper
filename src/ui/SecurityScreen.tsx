import { useState, type FormEvent } from 'react'
import { makeBackup, restoreBackup } from '../lib/backup'
import { isTrialCopy, saveFile } from '../lib/saveFile'
import type { Vault } from '../lib/store'
import type { Day } from '../lib/types'
import { SecretField, useNewPasscode } from './Gate'
import { TopBar } from './parts'

export function SecurityScreen(p: {
  vault: Vault
  count: number
  today: Day
  onBack: () => void
  onLock: () => void
  onNote: (text: string) => void
  onPicking: (yes: boolean) => void
  onRestored: () => Promise<void>
}) {
  return (
    <main className="sheet">
      <TopBar title="Security and backup" onBack={p.onBack} />
      <div className="body">
        <section>
          <h2>Lock</h2>
          <p>Every bill is encrypted with your passcode. The app locks after 5 minutes without a touch, or 1 minute in the background.</p>
          <button type="button" className="button" onClick={p.onLock}>
            Lock now
          </button>
        </section>
        <Backup {...p} />
        <Restore {...p} />
        <ChangePasscode {...p} />
      </div>
    </main>
  )
}

type Props = Parameters<typeof SecurityScreen>[0]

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
  const { busy, error, run } = useStep()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      await p.vault.check(passcode)
      const text = await makeBackup(p.vault, passcode)
      setPasscode('')
      await saveFile(`warranty-keeper-${p.today}.json`, new Blob([text], { type: 'application/json' }))
      p.onNote('Encrypted backup saved to your files')
    })
  }
  return (
    <section>
      <h2>Save a backup</h2>
      <p>Your bills are only on this phone, so a lost phone means lost bills. The backup is one encrypted file, and it opens only with the passcode you have today.</p>
      <form onSubmit={submit} noValidate>
        <SecretField id="backup-passcode" label="Your passcode" autoComplete="current-password" value={passcode} onChange={setPasscode} error={error} />
        <button type="submit" className="button quiet" disabled={busy || !p.count || !passcode}>
          {busy ? 'Encrypting' : 'Save a backup'}
        </button>
      </form>
    </section>
  )
}

function Restore(p: Props) {
  const [file, setFile] = useState<File>()
  const [passcode, setPasscode] = useState('')
  const { busy, error, run } = useStep()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (file)
      void run(async () => {
        if (file.size > 500 * 1024 * 1024) throw new Error('That file is too big to be a backup.')
        const n = await restoreBackup(p.vault, await file.text(), passcode)
        await p.onRestored()
        setFile(undefined)
        setPasscode('')
        p.onNote(`${n} ${n === 1 ? 'item' : 'items'} restored`)
      })
  }
  return (
    <section>
      <h2>Restore a backup</h2>
      <form onSubmit={submit} noValidate>
        <label className="button pick quiet">
          {file ? file.name : 'Choose the backup file'}
          <input
            type="file"
            accept="application/json,.json"
            onClick={() => p.onPicking(true)}
            onChange={(e) => {
              p.onPicking(false)
              setFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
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
