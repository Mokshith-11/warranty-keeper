import { useEffect, useMemo, useState } from 'react'
import { draftClaim, mailtoLink, whatsappLink } from '../lib/claim'
import { fileName } from '../lib/saveFile'
import { newId, type Store } from '../lib/store'
import type { ClaimKind, ClaimRecord, Day, Item } from '../lib/types'
import { TopBar, useBill } from './parts'

export function ClaimScreen(p: {
  item: Item
  store: Store
  today: Day
  onBack: () => void
  onNote: (text: string) => void
  onSent: (claim: ClaimRecord) => Promise<void>
}) {
  const { item } = p
  const [kind, setKind] = useState<ClaimKind>('service')
  const [problem, setProblem] = useState('')
  const [yourName, setYourName] = useState('')
  const [edited, setEdited] = useState<string | null>(null)
  const { bill } = useBill(p.store, item.billId)
  useEffect(() => void p.store.setting('yourName').then((saved) => setYourName((typed) => typed || saved)).catch(() => {}), [p.store])

  const draft = useMemo(() => draftClaim(item, { kind, problem, yourName }, p.today), [item, kind, problem, yourName, p.today])
  const message = { subject: draft.subject, body: edited ?? draft.body }
  const needsProblem = kind === 'service' && !problem.trim() && edited === null

  const file = useMemo(() => {
    if (!bill || kind !== 'service') return null
    const blob = bill.original ?? bill.image
    return new File([blob], fileName(`${item.product} bill`, bill.original ? 'pdf' : 'jpg'), { type: blob.type })
  }, [bill, kind, item.product])
  const canShareFile = !!file && !!navigator.canShare?.({ files: [file] })

  const share = async () => {
    try {
      await navigator.share({ title: message.subject, text: message.body, files: [file!] })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') p.onNote('Sharing isn’t available here. Copy the message instead.')
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.body)
      p.onNote('Message copied')
    } catch {
      document.querySelector<HTMLTextAreaElement>('#f-message')?.select()
      p.onNote('Press and hold the message to copy it')
    }
  }

  return (
    <main className="sheet">
      <TopBar title="Draft a claim" onBack={p.onBack} />
      <div className="body">
        <fieldset className="field">
          <legend>Who is it for?</legend>
          <div className="lengths two">
            <button type="button" aria-pressed={kind === 'service'} onClick={() => (setKind('service'), setEdited(null))}>
              Service centre
            </button>
            <button type="button" aria-pressed={kind === 'bill-copy'} onClick={() => (setKind('bill-copy'), setEdited(null))}>
              Shop, for a bill copy
            </button>
          </div>
        </fieldset>
        {kind === 'service' && (
          <div className="field">
            <label htmlFor="f-problem">What went wrong?</label>
            <textarea
              id="f-problem"
              rows={3}
              placeholder="The left button stopped clicking last week"
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="f-name">Your name</label>
          <input
            id="f-name"
            autoComplete="name"
            value={yourName}
            onChange={(e) => setYourName(e.target.value)}
            onBlur={() => void p.store.setSetting('yourName', yourName.trim()).catch(() => {})}
          />
        </div>
        <div className="field letter">
          <label htmlFor="f-message">{message.subject}</label>
          <textarea id="f-message" rows={16} value={message.body} onChange={(e) => setEdited(e.target.value)} />
          {edited !== null && (
            <button type="button" className="link" onClick={() => setEdited(null)}>
              Undo my edits
            </button>
          )}
          {needsProblem && <small>Say what went wrong above, and it goes into the message.</small>}
        </div>

        <div className="send">
          {canShareFile && (
            <button type="button" className="button" onClick={share}>
              Share with the bill attached
            </button>
          )}
          <button type="button" className={`button ${canShareFile ? 'quiet' : ''}`} onClick={copy}>
            Copy message
          </button>
          <div className="row">
            <a className="button quiet" href={mailtoLink(kind === 'service' ? item.supportEmail : '', message)}>
              Email
            </a>
            <a className="button quiet" target="_blank" rel="noopener noreferrer" href={whatsappLink(kind === 'service' ? item.supportPhone : '', message)}>
              WhatsApp
            </a>
          </div>
          <p>
            {kind === 'service' && (item.supportEmail || item.supportPhone)
              ? `Service contact: ${[item.supportEmail, item.supportPhone].filter(Boolean).join(', ')}. `
              : ''}
            {item.billId && kind === 'service' && 'Email and WhatsApp open with the text only, so attach the bill there.'}
          </p>
        </div>
        <div className="dock">
          <button
            type="button"
            className="button quiet"
            onClick={() => p.onSent({ id: newId(), kind, sentOn: p.today, text: message.body })}
          >
            I sent it, keep a record
          </button>
        </div>
      </div>
    </main>
  )
}
