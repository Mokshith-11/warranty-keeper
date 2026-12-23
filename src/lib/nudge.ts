import { SAMPLE_NOTE } from './samples'
import { stampOf, type Item } from './types'

const DAY = 86_400_000

/**
 * How many items to mention in "back these up", or 0 for no reminder. It speaks up once three
 * items, or any item for three days, would be lost with the phone.
 */
export function needsBackup(items: Item[], backupAt: number, now: number): number {
  const loose = items.filter((i) => i.notes !== SAMPLE_NOTE && stampOf(i) > backupAt)
  if (!loose.length) return 0
  const oldest = Math.min(...loose.map(stampOf))
  return loose.length >= 3 || now - oldest > 3 * DAY ? loose.length : 0
}
export const LATER_MS = 7 * DAY
