import { showDay } from './dates'
import type { ClaimKind, Day, Item } from './types'
import { warrantyOf } from './warranty'

export interface ClaimInput {
  kind: ClaimKind
  problem: string
  yourName: string
}

export interface ClaimDraft {
  subject: string
  body: string
}

/**
 * Writes the message from what is saved, and nothing else. A detail that is missing
 * is left out of the letter, never guessed.
 */
export function draftClaim(item: Item, input: ClaimInput, today: Day): ClaimDraft {
  return input.kind === 'service' ? serviceClaim(item, input, today) : billCopyRequest(item, input)
}

function details(item: Item, include: { serial: boolean }): string[] {
  const rows: [string, string][] = [
    ['Product', item.product],
    ['Serial number', include.serial ? item.serialNo : ''],
    ['Bought from', item.shop],
    ['Bought on', item.boughtOn ? showDay(item.boughtOn) : ''],
    ['Invoice number', item.invoiceNo],
    ['Price paid', item.price ? rupees(item.price) : ''],
  ]
  return rows.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`)
}

function serviceClaim(item: Item, { problem, yourName }: ClaimInput, today: Day): ClaimDraft {
  const w = warrantyOf(item, today)
  const cover =
    w.state === 'unknown'
      ? 'Please confirm the warranty status of this product and tell me the next steps for a repair or replacement.'
      : w.state === 'ended'
        ? `The warranty ended on ${showDay(w.lastDay!)}. Please tell me what a repair would cost and how to arrange it.`
        : `It is under warranty until ${showDay(w.lastDay!)}. Please arrange a repair or replacement and tell me the next steps.`
  const enclosed = item.billId
    ? 'I have attached the bill. I can send photos or a video of the fault if you need them.'
    : 'I do not have the bill with me right now. Please tell me if the serial number or another proof of purchase is enough to start.'
  return {
    subject: `${w.state === 'ended' ? 'Repair request' : 'Warranty claim'}: ${item.product}`,
    body: letter([
      'Hello,',
      `My ${item.product} has a problem: ${sentence(problem) || '[describe the fault here]'}`,
      details(item, { serial: true }).join('\n'),
      cover,
      enclosed,
      signOff(yourName),
    ]),
  }
}

function billCopyRequest(item: Item, { yourName }: ClaimInput): ClaimDraft {
  return {
    subject: `Copy of invoice needed: ${item.product}`,
    body: letter([
      'Hello,',
      `Please send me a copy of the invoice for my ${item.product}. I need it for the warranty.`,
      details(item, { serial: true }).join('\n'),
      'A PDF by email is fine. If you need anything else to find the order, please tell me.',
      signOff(yourName),
    ]),
  }
}

const letter = (blocks: string[]) => blocks.filter(Boolean).join('\n\n')
const signOff = (name: string) => (name.trim() ? `Thank you,\n${name.trim()}` : 'Thank you')

function sentence(raw: string): string {
  const s = raw.trim().replace(/\s+/g, ' ')
  return s && !/[.!?]$/.test(s) ? `${s}.` : s
}

export function rupees(n: number): string {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
}

export interface Need {
  label: string
  ready: boolean
  /** What to do about it when it isn't ready. */
  hint: string
}

/** What a service centre usually asks for, checked against what is saved. */
export function claimNeeds(item: Item): Need[] {
  return [
    { label: 'Bill or invoice', ready: !!item.billId, hint: 'Add a photo of it, or ask the shop for a copy' },
    { label: 'Purchase date', ready: !!item.boughtOn, hint: 'It is on the bill or the order email' },
    { label: 'Serial number', ready: !!item.serialNo, hint: 'Look under the product or on its box' },
    {
      label: 'Service contact',
      ready: !!(item.supportEmail || item.supportPhone),
      hint: 'It is on the warranty card or the brand’s site',
    },
  ]
}

export const mailtoLink = (to: string, d: ClaimDraft) =>
  `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body.replace(/\n/g, '\r\n'))}`

/** Opens WhatsApp on that number, or on its contact picker when there is no usable number. */
export function whatsappLink(phone: string, d: ClaimDraft): string {
  let digits = phone.replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length === 10) digits = `91${digits}`
  const usable = digits.length >= 11 && digits.length <= 15 && !/^1800/.test(digits)
  return `https://wa.me/${usable ? digits : ''}?text=${encodeURIComponent(d.body)}`
}
