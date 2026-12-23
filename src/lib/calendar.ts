import { addDays } from './dates'
import type { Day, Item } from './types'
import { lastCoveredDay } from './warranty'

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n')

/** Calendar lines may hold 75 bytes. Longer ones continue on a line that starts with a space. */
function fold(line: string): string {
  const enc = new TextEncoder()
  const out: string[] = []
  let part = ''
  for (const ch of line) {
    if (enc.encode(part + ch).length > (out.length ? 74 : 75)) {
      out.push(part)
      part = ''
    }
    part += ch
  }
  return [...out, part].join('\r\n ')
}

/**
 * An all-day event on the last covered day, with alerts 30 and 7 days before.
 * A web app can't wake the phone by itself, so the phone's calendar does it.
 */
export function reminderFile(item: Item, now = new Date()): string | null {
  const last = lastCoveredDay(item)
  if (!last) return null
  const compact = (day: Day) => day.replace(/-/g, '')
  const alarm = (days: number) => [
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(`${item.product} warranty ends in ${days} days`)}`,
    `TRIGGER:-P${days}D`,
    'END:VALARM',
  ]
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Warranty keeper//EN',
    'BEGIN:VEVENT',
    `UID:${item.id}@warranty-keeper`,
    `DTSTAMP:${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
    `DTSTART;VALUE=DATE:${compact(last)}`,
    `DTEND;VALUE=DATE:${compact(addDays(last, 1))}`,
    `SUMMARY:${esc(`${item.product} warranty ends today`)}`,
    `DESCRIPTION:${esc('Check it for faults and claim before the day is over.')}`,
    'TRANSP:TRANSPARENT',
    ...alarm(30),
    ...alarm(7),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
