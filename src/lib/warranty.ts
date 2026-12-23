import { addDays, addMonths, daysBetween } from './dates'
import type { Day, Item } from './types'

export type WarrantyState = 'active' | 'soon' | 'ended' | 'unknown'

export const SOON_DAYS = 30

export interface Warranty {
  state: WarrantyState
  /** The last day that is covered, or null when it can't be worked out. */
  lastDay: Day | null
  daysLeft: number | null
  /** Share of the warranty still left, from 0 to 1. */
  left: number
}

type Dated = Pick<Item, 'boughtOn' | 'warrantyMonths'>

/**
 * One year from 10 Jan 2026 covers up to and including 9 Jan 2027. Brands differ by
 * a day here, so the app uses the earlier one: a claim is never a day late.
 */
export function lastCoveredDay({ boughtOn, warrantyMonths }: Dated): Day | null {
  if (!boughtOn || warrantyMonths <= 0) return null
  return addDays(addMonths(boughtOn, warrantyMonths), -1)
}

export function warrantyOf(item: Dated, today: Day): Warranty {
  const lastDay = lastCoveredDay(item)
  if (!lastDay) return { state: 'unknown', lastDay: null, daysLeft: null, left: 0 }
  const daysLeft = daysBetween(today, lastDay)
  const whole = daysBetween(item.boughtOn, lastDay) + 1
  const left = Math.min(1, Math.max(0, (daysLeft + 1) / whole))
  const state = daysLeft < 0 ? 'ended' : daysLeft <= SOON_DAYS ? 'soon' : 'active'
  return { state, lastDay, daysLeft, left }
}

export function timeLeft({ state, daysLeft }: Warranty): string {
  if (state === 'unknown' || daysLeft === null) return 'Warranty not set'
  if (daysLeft < 0) return daysLeft === -1 ? 'Ended yesterday' : `Ended ${span(-daysLeft)} ago`
  if (daysLeft === 0) return 'Last day today'
  return `${span(daysLeft)} left`
}

function span(days: number): string {
  if (days === 1) return '1 day'
  if (days < 60) return `${days} days`
  const months = Math.floor(days / 30.44)
  if (months < 24) return `${months} months`
  const years = Math.floor(months / 12)
  const rest = months % 12
  return rest ? `${years} years ${rest} mo` : `${years} years`
}

export function showLength(months: number): string {
  if (months <= 0) return 'Not set'
  if (months % 12 === 0) return months === 12 ? '1 year' : `${months / 12} years`
  return months === 1 ? '1 month' : `${months} months`
}

const order: Record<WarrantyState, number> = { soon: 0, active: 1, unknown: 2, ended: 3 }

/** Ending soonest first, then the ones with no date, then the ones that are over. */
export function byUrgency(items: Item[], today: Day): Item[] {
  return items
    .map((item) => ({ item, w: warrantyOf(item, today) }))
    .sort((a, b) => {
      const byState = order[a.w.state] - order[b.w.state]
      if (byState) return byState
      const x = a.w.daysLeft ?? 0
      const y = b.w.daysLeft ?? 0
      return a.w.state === 'ended' ? y - x : x - y
    })
    .map(({ item }) => item)
}
