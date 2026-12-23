import type { Day } from './types'

const pad = (n: number) => String(n).padStart(2, '0')

export const toDay = (y: number, m: number, d: number): Day => `${y}-${pad(m)}-${pad(d)}`

/** Today in the person's own time zone. toISOString would give the UTC day. */
export function today(now = new Date()): Day {
  return toDay(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

function parts(day: Day): [number, number, number] {
  const [y, m, d] = day.split('-').map(Number)
  return [y!, m!, d!]
}

export function isRealDay(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

/** Jan 31 plus one month is the last day of February, not early March. */
export function addMonths(day: Day, months: number): Day {
  const [y, m, d] = parts(day)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return toDay(year, month, Math.min(d, last))
}

export function addDays(day: Day, days: number): Day {
  const [y, m, d] = parts(day)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return toDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

export function daysBetween(from: Day, to: Day): number {
  const at = (day: Day) => {
    const [y, m, d] = parts(day)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((at(to) - at(from)) / 86_400_000)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function showDay(day: Day): string {
  const [y, m, d] = parts(day)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
