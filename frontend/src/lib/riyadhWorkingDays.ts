/**
 * Riyadh working-day calendar (Sunday to Thursday), see lib/deadlinePolicy.ts: the server enforces
 * and saves deadlines; this calculates the same dates for the browser's rules and tests.
 */
export const REVIEW_TIME_ZONE = 'Asia/Riyadh'
export const WORKING_DAY_POLICY = 'riyadh-working-days-v1' as const
const DAY_MS = 24 * 60 * 60 * 1000
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: REVIEW_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})

/** A Riyadh calendar date, independent of the browser's time zone. */
export function riyadhDate(at: Date): string {
  if (!Number.isFinite(at.getTime())) throw new Error('A valid request timestamp is required')
  const parts = dateFormatter.formatToParts(at)
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)!.value
  return `${value('year')}-${value('month')}-${value('day')}`
}

function dateOnly(isoDate: string): Date {
  const date = new Date(`${isoDate}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== isoDate) {
    throw new Error('A valid calendar date is required')
  }
  return date
}

/*
 * Riyadh calendar helpers shared by the working-day policy and the calendar-day rules it replaced.
 * They never depend on the device's time zone (Saudi Arabia has no daylight saving, but the named
 * zone is used anyway).
 */
const hourFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: REVIEW_TIME_ZONE, hour: '2-digit', hourCycle: 'h23' })

/** The hour of the day (0–23) in Riyadh. */
export function riyadhHour(at: Date): number {
  if (!Number.isFinite(at.getTime())) throw new Error('A valid timestamp is required')
  return Number(hourFormatter.format(at))
}

/** A Riyadh calendar date plus whole calendar days (Friday and Saturday count). */
export function addRiyadhCalendarDays(isoDate: string, days: number): string {
  if (!Number.isInteger(days)) throw new Error('A whole number of days is required')
  return new Date(dateOnly(isoDate).getTime() + days * DAY_MS).toISOString().slice(0, 10)
}

/** Whole calendar days from one date to another ("2026-10-26" → "2026-10-28" is 2), or undefined for an invalid date. */
export function calendarDaysBetween(fromIsoDate: string, toIsoDate: string): number | undefined {
  try {
    return Math.round((dateOnly(toIsoDate).getTime() - dateOnly(fromIsoDate).getTime()) / DAY_MS)
  } catch {
    return undefined
  }
}

/** A moment at a given hour of a Riyadh date (UTC+03:00 all year). */
export function riyadhDateAt(isoDate: string, hour: number): Date {
  dateOnly(isoDate)
  return new Date(`${isoDate}T${String(hour).padStart(2, '0')}:00:00.000+03:00`)
}

/** Friday and Saturday are weekends. The starting date itself is never counted. */
export function addRiyadhWorkingDays(isoDate: string, days: number): string {
  if (!Number.isInteger(days) || days < 0) throw new Error('A non-negative whole working-day duration is required')
  let date = dateOnly(isoDate)
  if (days === 0) return isoDate
  // Any 7 days in a row hold 5 working days, so whole weeks are arithmetic; at most 5 remain.
  date = new Date(date.getTime() + Math.floor((days - 1) / 5) * 7 * DAY_MS)
  let remaining = (days - 1) % 5 + 1
  while (remaining > 0) {
    date = new Date(date.getTime() + DAY_MS)
    if (date.getUTCDay() !== 5 && date.getUTCDay() !== 6) remaining -= 1
  }
  return date.toISOString().slice(0, 10)
}

/** End of the selected Riyadh date (UTC+03:00), as a precise ISO timestamp. */
export function endOfRiyadhDay(isoDate: string): string {
  dateOnly(isoDate)
  return new Date(`${isoDate}T23:59:59.999+03:00`).toISOString()
}

/** New requests only: count complete future working dates after the acceptance date. */
export function reviewWorkingDueDateFrom(acceptedAt: string, days: number): string {
  return addRiyadhWorkingDays(riyadhDate(new Date(acceptedAt)), days)
}

/** A valid calendar date that falls Sunday to Thursday. */
export function isRiyadhWorkingDay(isoDate: string): boolean {
  try {
    const day = dateOnly(isoDate).getUTCDay()
    return day !== 5 && day !== 6
  } catch {
    return false
  }
}

/**
 * Working days after one date up to and including another ("2026-12-10" → "2026-12-13", Thursday to
 * Sunday, is 1), as hawkim_working_days_between counts them; 0 when the second isn't later. Above
 * 3,650 it only says "more than 3,650". Undefined for an invalid date.
 */
export function riyadhWorkingDaysBetween(fromIsoDate: string, toIsoDate: string): number | undefined {
  const calendarDays = calendarDaysBetween(fromIsoDate, toIsoDate)
  if (calendarDays === undefined) return undefined
  if (calendarDays <= 0) return 0
  if (calendarDays > 5200) return 3651
  const start = dateOnly(fromIsoDate).getTime()
  let count = 0
  for (let offset = 1; offset <= calendarDays; offset += 1) {
    const day = new Date(start + offset * DAY_MS).getUTCDay()
    if (day !== 5 && day !== 6) count += 1
  }
  return count
}
