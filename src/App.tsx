import { useCallback, useEffect, useRef, useState } from 'react'
import { today } from './lib/dates'
import type { Vault } from './lib/store'
import type { BillFile, Item } from './lib/types'
import { ClaimScreen } from './ui/ClaimScreen'
import { DetailScreen } from './ui/DetailScreen'
import { EditScreen } from './ui/EditScreen'
import { Gate, type Guard } from './ui/Gate'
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

  const reload = useCallback(async () => setItems(await store.items()), [store])
  useEffect(() => void reload(), [reload])
  // The lock screen closed these screens, so nothing on them is waiting any more.
  useEffect(() => () => void (guard.unsaved = guard.picking = false), [guard])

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
    await store.save(item, bill)
    await reload()
    // Asks the browser not to clear this app's data when the phone runs low on space.
    void navigator.storage?.persist?.().catch(() => false)
  }

  if (!items) return <main className="sheet" aria-busy="true" />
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
        onSave={async (next, bill) => {
          await save(next, bill)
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
          await store.remove(item)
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
          await save({ ...item, claims: [claim, ...item.claims] })
          setNote('Marked as sent')
          back()
        }}
      />
    )
  } else if (screen.name === 'security') {
    view = (
      <SecurityScreen
        vault={store}
        count={items.length}
        today={now}
        onBack={back}
        onLock={onLock}
        onNote={setNote}
        onPicking={markPicking}
        onRestored={reload}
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
