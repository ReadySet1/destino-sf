/**
 * Season date math.
 *
 * A season is stored as calendar days read in Los Angeles. An occurrence runs from
 * 00:00:00.000 LA on `startsOn` to 23:59:59.999 LA on `endsOn`, so the last day is included.
 * The UTC instants come from Intl offsets with an explicit time zone, so the process time zone
 * never matters and DST is handled.
 *
 * Pure: the current instant is always a parameter, and the module has no imports.
 */

export const SEASON_TIME_ZONE = 'America/Los_Angeles';

/** A calendar day in Los Angeles, written 'YYYY-MM-DD'. */
export type CalendarDay = string;

/** The usual window every year, as the owner types it (no year). */
export interface SeasonWindow {
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

/** One dated run of a season, both days included. */
export interface SeasonOccurrence {
  startsOn: CalendarDay;
  endsOn: CalendarDay;
}

export interface OccurrenceInstants {
  start: Date;
  end: Date;
}

interface DayParts {
  year: number;
  month: number;
  day: number;
}

const CALENDAR_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const laFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SEASON_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function formatDay({ year, month, day }: DayParts): CalendarDay {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function parseDay(value: CalendarDay): DayParts {
  const match = CALENDAR_DAY_PATTERN.exec(value);
  if (!match) {
    throw new RangeError(`Not a calendar day: "${value}"`);
  }
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (
    check.getUTCFullYear() !== parts.year ||
    check.getUTCMonth() !== parts.month - 1 ||
    check.getUTCDate() !== parts.day
  ) {
    throw new RangeError(`Not a real calendar day: "${value}"`);
  }
  return parts;
}

function assertValidInstant(instant: Date): void {
  if (Number.isNaN(instant.valueOf())) {
    throw new RangeError('Invalid date');
  }
}

/** The LA wall clock at `instant`, to the second. */
function laWallClock(instant: Date): DayParts & { hour: number; minute: number; second: number } {
  const values: Record<string, number> = {};
  for (const part of laFormatter.formatToParts(instant)) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

/** LA wall time minus UTC at `instant`, in milliseconds (negative in LA). */
function laOffsetMs(instantMs: number): number {
  const wholeSecond = Math.floor(instantMs / 1000) * 1000;
  const wall = laWallClock(new Date(wholeSecond));
  const wallAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second
  );
  return wallAsUtc - wholeSecond;
}

/**
 * The UTC instant of an LA wall time. The offset is read once at a first guess and again at
 * the result, so a wall time on a DST switch day uses the offset in force at that moment.
 */
function laWallTimeToInstant(
  { year, month, day }: DayParts,
  hour: number,
  minute: number,
  second: number,
  millisecond: number
): Date {
  const wallMs = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  const firstGuess = wallMs - laOffsetMs(wallMs);
  return new Date(wallMs - laOffsetMs(firstGuess));
}

/** The LA calendar day at `now`. */
export function laToday(now: Date): CalendarDay {
  assertValidInstant(now);
  return formatDay(laWallClock(now));
}

/** The first and last instants of an occurrence: 00:00:00.000 LA to 23:59:59.999 LA. */
export function occurrenceInstants(occurrence: SeasonOccurrence): OccurrenceInstants {
  const startsOn = parseDay(occurrence.startsOn);
  const endsOn = parseDay(occurrence.endsOn);
  if (occurrence.endsOn < occurrence.startsOn) {
    throw new RangeError(
      `Season ends before it starts: ${occurrence.startsOn} to ${occurrence.endsOn}`
    );
  }
  return {
    start: laWallTimeToInstant(startsOn, 0, 0, 0, 0),
    end: laWallTimeToInstant(endsOn, 23, 59, 59, 999),
  };
}

/** True from the first instant of `startsOn` through the last instant of `endsOn`, in LA. */
export function isInSeason(season: SeasonOccurrence, now: Date): boolean {
  assertValidInstant(now);
  const { start, end } = occurrenceInstants(season);
  const nowMs = now.valueOf();
  return start.valueOf() <= nowMs && nowMs <= end.valueOf();
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DAY_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function dayToUtcMs(value: CalendarDay): number {
  const { year, month, day } = parseDay(value);
  return Date.UTC(year, month - 1, day);
}

function addDays(value: CalendarDay, days: number): CalendarDay {
  const shifted = new Date(dayToUtcMs(value) + days * MS_PER_DAY);
  return formatDay({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  });
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function assertMonthDay(month: number, day: number): void {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Not a month: ${month}`);
  }
  if (!Number.isInteger(day) || day < 1 || day > MAX_DAY_IN_MONTH[month - 1]) {
    throw new RangeError(`Not a day of month ${month}: ${day}`);
  }
}

function assertWindow(window: SeasonWindow): void {
  assertMonthDay(window.startMonth, window.startDay);
  assertMonthDay(window.endMonth, window.endDay);
}

/** Feb 29 falls back to Feb 28 in a non-leap year. */
function dayInYear(year: number, month: number, day: number): CalendarDay {
  const fitted = month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
  return formatDay({ year, month, day: fitted });
}

/** The end falls in the next year when its month/day comes before the start month/day. */
function endsNextYear(window: SeasonWindow): boolean {
  return (
    window.endMonth < window.startMonth ||
    (window.endMonth === window.startMonth && window.endDay < window.startDay)
  );
}

function occurrenceStartingIn(window: SeasonWindow, year: number): SeasonOccurrence {
  const endYear = endsNextYear(window) ? year + 1 : year;
  return {
    startsOn: dayInYear(year, window.startMonth, window.startDay),
    endsOn: dayInYear(endYear, window.endMonth, window.endDay),
  };
}

function startYear(occurrence: SeasonOccurrence): number {
  return parseDay(occurrence.startsOn).year;
}

/** The occurrence of `window` that contains `today` (LA), or else the next one. */
export function occurrenceFor(window: SeasonWindow, today: CalendarDay): SeasonOccurrence {
  assertWindow(window);
  const { year } = parseDay(today);
  for (const candidateYear of [year - 1, year, year + 1]) {
    const candidate = occurrenceStartingIn(window, candidateYear);
    if (candidate.endsOn >= today) {
      return candidate;
    }
  }
  // Unreachable: the occurrence starting next year always ends after today.
  throw new RangeError(`No occurrence found for ${today}`);
}

/** `count` occurrences in a row, the first being `occurrenceFor(window, today)`. */
export function occurrencesFrom(
  window: SeasonWindow,
  today: CalendarDay,
  count: number
): SeasonOccurrence[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Not a count: ${count}`);
  }
  if (count === 0) {
    return [];
  }
  const firstYear = startYear(occurrenceFor(window, today));
  return Array.from({ length: count }, (_, index) =>
    occurrenceStartingIn(window, firstYear + index)
  );
}

/**
 * Start now: `startsOn` becomes today. An occurrence already in season is returned unchanged,
 * and one that has already ended gives null. The window is never touched.
 */
export function startNow(
  occurrence: SeasonOccurrence,
  today: CalendarDay
): SeasonOccurrence | null {
  occurrenceInstants(occurrence);
  parseDay(today);
  if (occurrence.endsOn < today) {
    return null;
  }
  if (occurrence.startsOn <= today) {
    return { ...occurrence };
  }
  return { startsOn: today, endsOn: occurrence.endsOn };
}

/**
 * End now: `endsOn` becomes yesterday, and `startsOn` is pulled back to yesterday when it is
 * later. An occurrence that has already ended is returned unchanged. The window is never touched.
 */
export function endNow(occurrence: SeasonOccurrence, today: CalendarDay): SeasonOccurrence {
  occurrenceInstants(occurrence);
  parseDay(today);
  if (occurrence.endsOn < today) {
    return { ...occurrence };
  }
  const yesterday = addDays(today, -1);
  return {
    startsOn: occurrence.startsOn > yesterday ? yesterday : occurrence.startsOn,
    endsOn: yesterday,
  };
}

/** True when `day` falls inside the usual window of some year. */
export function windowContainsDay(window: SeasonWindow, day: CalendarDay): boolean {
  const occurrence = occurrenceFor(window, day);
  return occurrence.startsOn <= day;
}

function occurrenceContainsDay(occurrence: SeasonOccurrence, day: CalendarDay): boolean {
  return occurrence.startsOn <= day && day <= occurrence.endsOn;
}

/** Pill "On now, started by you": the occurrence contains today but the window does not. */
export function isStartedByHand(
  occurrence: SeasonOccurrence,
  window: SeasonWindow,
  today: CalendarDay
): boolean {
  occurrenceInstants(occurrence);
  parseDay(today);
  return occurrenceContainsDay(occurrence, today) && !windowContainsDay(window, today);
}

/**
 * Pill "Ended early by you": the window contains today, the occurrence ended before today, and
 * it ended after the previous window's last day (so a one-off from an earlier year never counts).
 */
export function isEndedEarlyByHand(
  occurrence: SeasonOccurrence,
  window: SeasonWindow,
  today: CalendarDay
): boolean {
  occurrenceInstants(occurrence);
  if (!windowContainsDay(window, today) || occurrence.endsOn >= today) {
    return false;
  }
  const current = occurrenceFor(window, today);
  const previous = occurrenceStartingIn(window, startYear(current) - 1);
  return occurrence.endsOn > previous.endsOn;
}

/** Pill "Starts <day>, in N days": LA days from today to `startsOn`, or null once started. */
export function daysUntilStart(occurrence: SeasonOccurrence, today: CalendarDay): number | null {
  occurrenceInstants(occurrence);
  parseDay(today);
  if (occurrence.startsOn <= today) {
    return null;
  }
  return Math.round((dayToUtcMs(occurrence.startsOn) - dayToUtcMs(today)) / MS_PER_DAY);
}
