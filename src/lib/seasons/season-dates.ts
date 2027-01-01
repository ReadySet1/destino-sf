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
