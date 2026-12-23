import { useCallback, useEffect, useRef, useState } from 'react'
import { today } from './lib/dates'
import { LATER_MS, needsBackup } from './lib/nudge'
import { Locked, type Vault } from './lib/store'
import type { BillFile, Item, Unfinished } from './lib/types'
import { ClaimScreen } from './ui/ClaimScreen'
import { DetailScreen } from './ui/DetailScreen'
import { EditScreen } from './ui/EditScreen'
import { CantOpen, Gate, type Guard } from './ui/Gate'
import { HomeScreen } from './ui/HomeScreen'
import { Confirm } from './ui/parts'
import { SecurityScreen } from './ui/SecurityScreen'

export type Screen =
  | { name: 'home' }
  | { name: 'add' }
  | { name: 'security' }
  | { name: 'item' | 'edit' | 'claim'; id: string }

const HOME: Screen = { name: 'home' }

export function App({ vault }: { vault: Vault }) {
  const guard = useRef<Guard>({ unsaved: false, picking: false }).current
  return (
    <Gate vault={vault} guard={guard}>
      {(lock) => <Screens store={vault} guard={guard} onLock={lock} />}
    </Gate>
  )
}

function Screens({ store, guard, onLock }: { store: Vault; guard: Guard; onLock: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [screen, setScreen] = useState<Screen>(HOME)
  const [note, setNote] = useState('')
  const [asking, setAsking] = useState(false)
  const now = useToday()

  const [failed, setFailed] = useState(false)
  const [backup, setBackup] = useState({ at: 0, quietUntil: 0 })
  const [unfinished, setUnfinished] = useState<Unfinished>()

  const reload = useCallback(async () => {
    try {
      const all = await store.items()
      setBackup({ at: Number(await store.setting('backupAt')), quietUntil: Number(await store.setting('backupLater')) })
      setItems(all)
    } catch (e) {
      if (!(e instanceof Locked)) setFailed(true)
    }
  }, [store])
  useEffect(() => {
    void reload()
    store.unfinished().then(setUnfinished, () => {})
    // Another open window of the app changed something.
    return store.listen((what) => void (what === 'changed' && store.open && reload()))
  }, [reload, store])

  // One at a time, so clearing the form can't be overtaken by a slower write of it.
  const keeping = useRef(Promise.resolve())
  const keepForm = (form: Unfinished | null) => {
    keeping.current = keeping.current.then(() => store.setUnfinished(form)).catch(() => {})
    if (!form) setUnfinished(undefined)
  }
  // The lock screen closed these screens, so nothing on them is waiting any more.
  useEffect(() => () => void (guard.unsaved = guard.picking = false), [guard])

  // After the lock screen the app starts at home, so the step it was locked on is home as well.
  useEffect(() => history.replaceState(HOME, ''), [])

  // The phone's Back button moves between screens instead of closing the app.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (!store.open) return // Back does nothing behind the lock screen
      if (guard.unsaved) {
        history.pushState(current.current, '')
        setAsking(true)
        return
      }
      setScreen((e.state as Screen | null)?.name ? (e.state as Screen) : HOME)
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [guard, store])

  const current = useRef(screen)
  useEffect(() => {
    current.current = screen
    scrollTo(0, 0)
    document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }, [screen])

  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(''), 5000)
    return () => clearTimeout(t)
  }, [note])

  const open = (next: Screen) => {
    history.pushState(next, '')
    setScreen(next)
  }
  /** Shows a screen in place of this one, so Back doesn't return to a finished form. */
  const swap = (next: Screen) => {
    guard.unsaved = false
    history.replaceState(next, '')
    setScreen(next)
  }
  const back = () => history.back()

  const save = async (item: Item, bill?: BillFile) => {
    await store.save({ ...item, changedAt: Date.now() }, bill)
    await reload()
    // Asks the browser not to clear this app's data when the phone runs low on space.
    void navigator.storage?.persist?.().catch(() => false)
  }

  if (failed) return <CantOpen />
  if (!items) return <main className="sheet" aria-busy="true" />
  const loose = store.lasting && backup.quietUntil < Date.now() ? needsBackup(items, backup.at, Date.now()) : 0
  const item = 'id' in screen ? items.find((i) => i.id === screen.id) : undefined
  const markUnsaved = (yes: boolean) => void (guard.unsaved = yes)
  const markPicking = (yes: boolean) => void (guard.picking = yes)

  let view
  if (screen.name === 'add' || (screen.name === 'edit' && item)) {
    view = (
      <EditScreen
        key={item?.id ?? 'new'}
        item={item}
        store={store}
        today={now}
        onUnsaved={markUnsaved}
        onPicking={markPicking}
        onBack={back}
        unfinished={item ? undefined : unfinished}
        onKeep={keepForm}
        onSave={async (next, bill) => {
          await save(next, bill)
          if (!item) keepForm(null)
          setNote(item ? 'Changes saved' : 'Bill saved')
          if (item) {
            guard.unsaved = false
            back()
          } else swap({ name: 'item', id: next.id })
        }}
      />
    )
  } else if (screen.name === 'item' && item) {
    view = (
      <DetailScreen
        item={item}
        store={store}
        today={now}
        onBack={back}
        onEdit={() => open({ name: 'edit', id: item.id })}
        onClaim={() => open({ name: 'claim', id: item.id })}
        onNote={setNote}
        onDelete={async () => {
          try {
            await store.remove(item)
          } catch {
            return setNote('This didn’t delete. Try again.')
          }
          await reload()
          setNote('Deleted')
          back()
        }}
      />
    )
  } else if (screen.name === 'claim' && item) {
    view = (
      <ClaimScreen
        item={item}
        store={store}
        today={now}
        onBack={back}
        onNote={setNote}
        onSent={async (claim) => {
          try {
            await save({ ...item, claims: [claim, ...item.claims] })
          } catch {
            return setNote('This didn’t save. The phone may be out of space.')
          }
          setNote('Marked as sent')
          back()
        }}
      />
    )
  } else if (screen.name === 'security') {
    view = (
      <SecurityScreen
        vault={store}
        items={items}
        today={now}
        onBack={back}
        onLock={onLock}
        onNote={setNote}
        onPicking={markPicking}
        onRestored={reload}
        onBackedUp={() => void reload()}
      />
    )
  } else {
    view = (
      <HomeScreen
        items={items}
        store={store}
        today={now}
        onOpen={(id) => open({ name: 'item', id })}
        onAdd={() => open({ name: 'add' })}
        onSecurity={() => open({ name: 'security' })}
        onSamples={reload}
        damaged={store.damaged}
        loose={loose}
        onLater={() => void store.setSetting('backupLater', String(Date.now() + LATER_MS)).then(reload, () => {})}
        unfinished={!!unfinished}
        onDiscard={() => keepForm(null)}
      />
    )
  }

  return (
    <>
      {view}
      <p className="note" role="status" data-show={!!note}>
        {note}
      </p>
      {asking && (
        <Confirm
          title="Leave without saving?"
          text="What you’ve filled in will be lost."
          yes="Leave"
          no="Keep editing"
          onYes={() => {
            setAsking(false)
            guard.unsaved = false
            if (screen.name === 'add') keepForm(null)
            back()
          }}
          onNo={() => setAsking(false)}
        />
      )}
    </>
  )
}

/** Today's date, kept right when the app stays open past midnight. */
function useToday() {
  const [day, setDay] = useState(() => today())
  useEffect(() => {
    const check = () => setDay(today())
    document.addEventListener('visibilitychange', check)
    const t = setInterval(check, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', check)
      clearInterval(t)
    }
  }, [])
  return day
}
