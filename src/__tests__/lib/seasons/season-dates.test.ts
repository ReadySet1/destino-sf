import { readFileSync } from 'fs';
import path from 'path';

import {
  SEASON_TIME_ZONE,
  daysUntilStart,
  endNow,
  isEndedEarlyByHand,
  isInSeason,
  isStartedByHand,
  laToday,
  occurrenceFor,
  occurrenceInstants,
  occurrencesFrom,
  startNow,
  windowContainsDay,
  type SeasonOccurrence,
  type SeasonWindow,
} from '@/lib/seasons/season-dates';

// Every test passes its own fixed instant or calendar day. None reads the real clock.

const MODULE_PATH = path.join(process.cwd(), 'src/lib/seasons/season-dates.ts');

const JUNE: SeasonOccurrence = { startsOn: '2026-06-01', endsOn: '2026-06-30' };
const CROSS_YEAR: SeasonOccurrence = { startsOn: '2026-11-15', endsOn: '2027-01-05' };
const STARTS_ON_SPRING_SWITCH: SeasonOccurrence = { startsOn: '2026-03-08', endsOn: '2026-03-20' };
const ENDS_ON_SPRING_SWITCH: SeasonOccurrence = { startsOn: '2026-03-01', endsOn: '2026-03-08' };
const STARTS_ON_FALL_SWITCH: SeasonOccurrence = { startsOn: '2026-11-01', endsOn: '2026-11-20' };
const ENDS_ON_FALL_SWITCH: SeasonOccurrence = { startsOn: '2026-10-20', endsOn: '2026-11-01' };

describe('SEASON_TIME_ZONE', () => {
  it('is Los Angeles', () => {
    expect(SEASON_TIME_ZONE).toBe('America/Los_Angeles');
  });
});

describe('laToday', () => {
  it.each([
    ['2026-03-09T06:59:59.999Z', '2026-03-08'],
    ['2026-03-09T07:00:00.000Z', '2026-03-09'],
    ['2026-11-02T07:59:59.999Z', '2026-11-01'],
    ['2026-11-02T08:00:00.000Z', '2026-11-02'],
    ['2027-01-01T07:59:59.999Z', '2026-12-31'],
    ['2027-01-01T08:00:00.000Z', '2027-01-01'],
  ])('%s is %s in Los Angeles', (instant, day) => {
    expect(laToday(new Date(instant))).toBe(day);
  });

  it('rejects an invalid date', () => {
    expect(() => laToday(new Date(Number.NaN))).toThrow(RangeError);
  });
});

describe('occurrenceInstants', () => {
  it.each([
    ['a summer occurrence', JUNE, '2026-06-01T07:00:00.000Z', '2026-07-01T06:59:59.999Z'],
    [
      'a one-day occurrence',
      { startsOn: '2026-06-15', endsOn: '2026-06-15' },
      '2026-06-15T07:00:00.000Z',
      '2026-06-16T06:59:59.999Z',
    ],
    ['a cross-year occurrence', CROSS_YEAR, '2026-11-15T08:00:00.000Z', '2027-01-06T07:59:59.999Z'],
    [
      'starts on the Mar 8 switch',
      STARTS_ON_SPRING_SWITCH,
      '2026-03-08T08:00:00.000Z',
      '2026-03-21T06:59:59.999Z',
    ],
    [
      'ends on the Mar 8 switch',
      ENDS_ON_SPRING_SWITCH,
      '2026-03-01T08:00:00.000Z',
      '2026-03-09T06:59:59.999Z',
    ],
    [
      'starts on the Nov 1 switch',
      STARTS_ON_FALL_SWITCH,
      '2026-11-01T07:00:00.000Z',
      '2026-11-21T07:59:59.999Z',
    ],
    [
      'ends on the Nov 1 switch',
      ENDS_ON_FALL_SWITCH,
      '2026-10-20T07:00:00.000Z',
      '2026-11-02T07:59:59.999Z',
    ],
  ])(
    '%s runs from 00:00 LA on the first day to 23:59:59.999 LA on the last',
    (_label, occurrence, start, end) => {
      const instants = occurrenceInstants(occurrence);
      expect(instants.start.toISOString()).toBe(start);
      expect(instants.end.toISOString()).toBe(end);
    }
  );

  it.each([
    ['an end before the start', { startsOn: '2026-06-30', endsOn: '2026-06-01' }],
    ['a malformed day', { startsOn: '2026-6-1', endsOn: '2026-06-30' }],
    ['Feb 30', { startsOn: '2026-02-30', endsOn: '2026-03-10' }],
    ['Apr 31', { startsOn: '2026-04-01', endsOn: '2026-04-31' }],
    ['Feb 29 in a non-leap year', { startsOn: '2027-02-29', endsOn: '2027-03-10' }],
  ])('rejects %s', (_label, occurrence) => {
    expect(() => occurrenceInstants(occurrence)).toThrow(RangeError);
  });
});

describe('isInSeason', () => {
  const cases: Array<[string, SeasonOccurrence, string, boolean]> = [
    ['the millisecond before starts_on', JUNE, '2026-06-01T06:59:59.999Z', false],
    ['the first instant of starts_on', JUNE, '2026-06-01T07:00:00.000Z', true],
    ['23:59:59.999 LA on ends_on', JUNE, '2026-07-01T06:59:59.999Z', true],
    ['00:00 LA the day after ends_on', JUNE, '2026-07-01T07:00:00.000Z', false],
    ['the millisecond before a cross-year start', CROSS_YEAR, '2026-11-15T07:59:59.999Z', false],
    ['Dec 31 noon LA', CROSS_YEAR, '2026-12-31T20:00:00.000Z', true],
    ['Jan 1 00:00 LA', CROSS_YEAR, '2027-01-01T08:00:00.000Z', true],
    ['23:59:59.999 LA on Jan 5', CROSS_YEAR, '2027-01-06T07:59:59.999Z', true],
    ['00:00 LA on Jan 6', CROSS_YEAR, '2027-01-06T08:00:00.000Z', false],
    ['before a start on Mar 8', STARTS_ON_SPRING_SWITCH, '2026-03-08T07:59:59.999Z', false],
    ['a start on Mar 8', STARTS_ON_SPRING_SWITCH, '2026-03-08T08:00:00.000Z', true],
    [
      'the last instant of an end on Mar 8',
      ENDS_ON_SPRING_SWITCH,
      '2026-03-09T06:59:59.999Z',
      true,
    ],
    ['after an end on Mar 8', ENDS_ON_SPRING_SWITCH, '2026-03-09T07:00:00.000Z', false],
    ['before a start on Nov 1', STARTS_ON_FALL_SWITCH, '2026-11-01T06:59:59.999Z', false],
    ['a start on Nov 1', STARTS_ON_FALL_SWITCH, '2026-11-01T07:00:00.000Z', true],
    ['the last instant of an end on Nov 1', ENDS_ON_FALL_SWITCH, '2026-11-02T07:59:59.999Z', true],
    ['after an end on Nov 1', ENDS_ON_FALL_SWITCH, '2026-11-02T08:00:00.000Z', false],
  ];

  it.each(
    cases.map(([label, occurrence, instant, expected]) => ({
      label,
      occurrence,
      instant,
      expected,
    }))
  )('$label: in season is $expected', ({ occurrence, instant, expected }) => {
    expect(isInSeason(occurrence, new Date(instant))).toBe(expected);
  });
});

const JUNE_WINDOW: SeasonWindow = { startMonth: 6, startDay: 1, endMonth: 6, endDay: 30 };
const NOV_JAN_WINDOW: SeasonWindow = { startMonth: 11, startDay: 15, endMonth: 1, endDay: 5 };
const LEAP_START_WINDOW: SeasonWindow = { startMonth: 2, startDay: 29, endMonth: 3, endDay: 10 };
const LEAP_END_WINDOW: SeasonWindow = { startMonth: 2, startDay: 20, endMonth: 2, endDay: 29 };
const ONE_DAY_WINDOW: SeasonWindow = { startMonth: 6, startDay: 15, endMonth: 6, endDay: 15 };
const FULL_YEAR_WINDOW: SeasonWindow = { startMonth: 11, startDay: 15, endMonth: 11, endDay: 14 };
const CALENDAR_YEAR_WINDOW: SeasonWindow = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 };

const occ = (startsOn: string, endsOn: string): SeasonOccurrence => ({ startsOn, endsOn });

describe('occurrenceFor', () => {
  it.each([
    ['inside the window', JUNE_WINDOW, '2026-06-15', occ('2026-06-01', '2026-06-30')],
    ['before the window', JUNE_WINDOW, '2026-05-01', occ('2026-06-01', '2026-06-30')],
    ['on the last day', JUNE_WINDOW, '2026-06-30', occ('2026-06-01', '2026-06-30')],
    ['the day after the window', JUNE_WINDOW, '2026-07-01', occ('2027-06-01', '2027-06-30')],
    ['after the window', JUNE_WINDOW, '2026-07-15', occ('2027-06-01', '2027-06-30')],
    [
      'in December, across the year end',
      NOV_JAN_WINDOW,
      '2026-12-20',
      occ('2026-11-15', '2027-01-05'),
    ],
    [
      'in January, across the year end',
      NOV_JAN_WINDOW,
      '2027-01-05',
      occ('2026-11-15', '2027-01-05'),
    ],
    ['after a cross-year window', NOV_JAN_WINDOW, '2027-01-06', occ('2027-11-15', '2028-01-05')],
    [
      'a Feb 29 start in a leap year',
      LEAP_START_WINDOW,
      '2028-01-10',
      occ('2028-02-29', '2028-03-10'),
    ],
    [
      'a Feb 29 start in a non-leap year',
      LEAP_START_WINDOW,
      '2027-01-10',
      occ('2027-02-28', '2027-03-10'),
    ],
    ['a Feb 29 end in a leap year', LEAP_END_WINDOW, '2028-01-10', occ('2028-02-20', '2028-02-29')],
    [
      'a Feb 29 end in a non-leap year',
      LEAP_END_WINDOW,
      '2027-01-10',
      occ('2027-02-20', '2027-02-28'),
    ],
    ['a one-day window on its day', ONE_DAY_WINDOW, '2026-06-15', occ('2026-06-15', '2026-06-15')],
    [
      'a one-day window the day after',
      ONE_DAY_WINDOW,
      '2026-06-16',
      occ('2027-06-15', '2027-06-15'),
    ],
    [
      'a full-year window on its last day',
      FULL_YEAR_WINDOW,
      '2026-11-14',
      occ('2025-11-15', '2026-11-14'),
    ],
    [
      'a full-year window on its first day',
      FULL_YEAR_WINDOW,
      '2026-11-15',
      occ('2026-11-15', '2027-11-14'),
    ],
    [
      'a calendar-year window on Dec 31',
      CALENDAR_YEAR_WINDOW,
      '2026-12-31',
      occ('2026-01-01', '2026-12-31'),
    ],
  ])('%s', (_label, window, today, expected) => {
    expect(occurrenceFor(window, today)).toEqual(expected);
  });

  it.each([
    ['month 13', { startMonth: 13, startDay: 1, endMonth: 1, endDay: 5 }],
    ['Apr 31', { startMonth: 4, startDay: 1, endMonth: 4, endDay: 31 }],
    ['day 0', { startMonth: 6, startDay: 0, endMonth: 6, endDay: 30 }],
  ])('rejects a window with %s', (_label, window) => {
    expect(() => occurrenceFor(window, '2026-01-01')).toThrow(RangeError);
  });
});

describe('occurrencesFrom', () => {
  it('gives five cross-year occurrences, starting with the one containing today', () => {
    expect(occurrencesFrom(NOV_JAN_WINDOW, '2027-01-01', 5)).toEqual([
      occ('2026-11-15', '2027-01-05'),
      occ('2027-11-15', '2028-01-05'),
      occ('2028-11-15', '2029-01-05'),
      occ('2029-11-15', '2030-01-05'),
      occ('2030-11-15', '2031-01-05'),
    ]);
  });

  it('gives five Feb 29 occurrences, Feb 28 outside leap years', () => {
    expect(occurrencesFrom(LEAP_START_WINDOW, '2027-01-01', 5)).toEqual([
      occ('2027-02-28', '2027-03-10'),
      occ('2028-02-29', '2028-03-10'),
      occ('2029-02-28', '2029-03-10'),
      occ('2030-02-28', '2030-03-10'),
      occ('2031-02-28', '2031-03-10'),
    ]);
  });

  it.each([
    [JUNE_WINDOW, '2026-06-15'],
    [JUNE_WINDOW, '2026-07-15'],
    [NOV_JAN_WINDOW, '2027-01-01'],
    [LEAP_START_WINDOW, '2027-01-10'],
    [FULL_YEAR_WINDOW, '2026-11-14'],
  ])('starts with occurrenceFor (%o, %s)', (window, today) => {
    expect(occurrencesFrom(window, today, 1)[0]).toEqual(occurrenceFor(window, today));
  });

  it('gives nothing for a count of 0 and rejects a bad count', () => {
    expect(occurrencesFrom(JUNE_WINDOW, '2026-06-15', 0)).toEqual([]);
    expect(() => occurrencesFrom(JUNE_WINDOW, '2026-06-15', -1)).toThrow(RangeError);
    expect(() => occurrencesFrom(JUNE_WINDOW, '2026-06-15', 1.5)).toThrow(RangeError);
  });
});

describe('startNow', () => {
  it.each([
    [
      'before the start moves starts_on to today',
      occ('2026-06-01', '2026-06-30'),
      '2026-05-25',
      occ('2026-05-25', '2026-06-30'),
    ],
    [
      'in season leaves it unchanged',
      occ('2026-06-01', '2026-06-30'),
      '2026-06-10',
      occ('2026-06-01', '2026-06-30'),
    ],
    [
      'on the last day leaves it unchanged',
      occ('2026-06-01', '2026-06-30'),
      '2026-06-30',
      occ('2026-06-01', '2026-06-30'),
    ],
    ['after the end gives null', occ('2026-06-01', '2026-06-30'), '2026-07-01', null],
  ])('%s', (_label, occurrence, today, expected) => {
    expect(startNow(Object.freeze(occurrence), today)).toEqual(expected);
  });
});

describe('endNow', () => {
  it.each([
    [
      'in season moves ends_on to yesterday',
      occ('2026-06-01', '2026-06-30'),
      '2026-06-15',
      occ('2026-06-01', '2026-06-14'),
    ],
    [
      'on the first day pulls starts_on back',
      occ('2026-06-15', '2026-06-30'),
      '2026-06-15',
      occ('2026-06-14', '2026-06-14'),
    ],
    [
      'before the start pulls starts_on back',
      occ('2026-06-20', '2026-06-30'),
      '2026-06-15',
      occ('2026-06-14', '2026-06-14'),
    ],
    [
      'across the year end',
      occ('2026-11-15', '2027-01-05'),
      '2027-01-01',
      occ('2026-11-15', '2026-12-31'),
    ],
    [
      'after the end leaves it unchanged',
      occ('2026-06-01', '2026-06-10'),
      '2026-06-20',
      occ('2026-06-01', '2026-06-10'),
    ],
  ])('%s', (_label, occurrence, today, expected) => {
    expect(endNow(Object.freeze(occurrence), today)).toEqual(expected);
  });

  it.each([
    ['in season', occ('2026-06-01', '2026-06-30')],
    ['already ended', occ('2026-06-01', '2026-06-10')],
  ])('rejects a malformed today when the occurrence is %s', (_label, occurrence) => {
    expect(() => endNow(occurrence, '2026-6-20')).toThrow(RangeError);
    expect(() => endNow(occurrence, '2026-06-31')).toThrow(RangeError);
  });
});

describe('Start now and End now leave the window alone', () => {
  it('keeps the window and its following years', () => {
    const window = Object.freeze({ ...NOV_JAN_WINDOW });
    const current = occurrenceFor(window, '2026-12-01');
    const ended = endNow(current, '2026-12-01');
    const started = startNow(occurrenceFor(window, '2026-10-01'), '2026-10-01');
    expect(ended).toEqual(occ('2026-11-15', '2026-11-30'));
    expect(started).toEqual(occ('2026-10-01', '2027-01-05'));
    expect(window).toEqual(NOV_JAN_WINDOW);
    expect(current).toEqual(occ('2026-11-15', '2027-01-05'));
    expect(occurrenceFor(window, '2027-01-06')).toEqual(occ('2027-11-15', '2028-01-05'));
  });
});

describe('windowContainsDay', () => {
  it.each([
    [JUNE_WINDOW, '2026-05-31', false],
    [JUNE_WINDOW, '2026-06-01', true],
    [JUNE_WINDOW, '2026-06-30', true],
    [JUNE_WINDOW, '2026-07-01', false],
    [NOV_JAN_WINDOW, '2026-11-14', false],
    [NOV_JAN_WINDOW, '2026-12-31', true],
    [NOV_JAN_WINDOW, '2027-01-05', true],
    [NOV_JAN_WINDOW, '2027-01-06', false],
    [LEAP_START_WINDOW, '2027-02-27', false],
    [LEAP_START_WINDOW, '2027-02-28', true],
    [LEAP_START_WINDOW, '2028-02-28', false],
    [LEAP_START_WINDOW, '2028-02-29', true],
  ])('%o on %s gives %s', (window, day, expected) => {
    expect(windowContainsDay(window, day)).toBe(expected);
  });
});

describe('isStartedByHand', () => {
  const startedEarly = occ('2026-05-20', '2026-06-30');

  it.each([
    ['on now before the window opens', startedEarly, '2026-05-25', true],
    ['inside the window', startedEarly, '2026-06-10', false],
    ['not started yet', occ('2026-06-01', '2026-06-30'), '2026-05-10', false],
    ['already over', startedEarly, '2026-07-05', false],
  ])('%s gives %s', (_label, occurrence, today, expected) => {
    expect(isStartedByHand(occurrence, JUNE_WINDOW, today)).toBe(expected);
  });

  it('rejects a malformed today', () => {
    expect(() => isStartedByHand(startedEarly, JUNE_WINDOW, '2026-6-20')).toThrow(RangeError);
  });
});

describe('isEndedEarlyByHand', () => {
  it.each([
    ['ended inside this window', occ('2026-06-01', '2026-06-10'), '2026-06-20', true],
    ['still on', occ('2026-06-01', '2026-06-30'), '2026-06-20', false],
    [
      'a one-off from last year, in this year’s window',
      occ('2026-06-01', '2026-06-30'),
      '2027-06-10',
      false,
    ],
    [
      'ended early, but today is outside the window',
      occ('2026-06-01', '2026-06-10'),
      '2026-07-15',
      false,
    ],
  ])('%s gives %s', (_label, occurrence, today, expected) => {
    expect(isEndedEarlyByHand(occurrence, JUNE_WINDOW, today)).toBe(expected);
  });
});

describe('daysUntilStart', () => {
  it.each([
    ['19 days ahead', occ('2026-01-20', '2026-02-10'), '2026-01-01', 19],
    ['30 days ahead, across the year end', occ('2027-01-20', '2027-02-10'), '2026-12-21', 30],
    ['across the Mar 8 switch', occ('2026-03-10', '2026-03-20'), '2026-03-01', 9],
    ['across Feb 29', occ('2028-03-01', '2028-03-20'), '2028-02-28', 2],
    ['starting today', occ('2026-06-01', '2026-06-30'), '2026-06-01', null],
    ['already started', occ('2026-06-01', '2026-06-30'), '2026-06-10', null],
  ])('%s gives %s', (_label, occurrence, today, expected) => {
    expect(daysUntilStart(occurrence, today)).toBe(expected);
  });
});

describe('process time zone', () => {
  // Jest gives each test file a copy of process.env, so setting TZ here would not change the
  // zone Node uses. The file is run once per zone with TZ set on the command line instead, and
  // this check proves each run really used that zone.
  const GUARDED_ZONES = ['UTC', 'America/Mexico_City', 'Asia/Tokyo'];
  const zone = process.env.TZ ?? '';
  const itInGuardedZone = GUARDED_ZONES.includes(zone) ? it : it.skip;

  itInGuardedZone('runs in the zone given by TZ', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
  });
});

describe('season-dates source', () => {
  const source = readFileSync(MODULE_PATH, 'utf8');

  it.each([
    ['import statement', /^\s*import\s/m],
    ['require call', /\brequire\s*\(/],
    ['new Date() with no arguments', /new\s+Date\s*\(\s*\)/],
    ['Date.now()', /\bDate\.now\s*\(/],
    [
      'local-time getter or setter',
      /\.(?:get|set)(?:FullYear|Year|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds|Time|TimezoneOffset)\s*\(/,
    ],
    ['locale string method', /\.toLocale(?:Date|Time)?String\s*\(/],
    ['Intl.DateTimeFormat with no options', /Intl\.DateTimeFormat\s*\(\s*\)/],
  ])('contains no %s', (_label, pattern) => {
    expect(source).not.toMatch(pattern);
  });

  it('builds every Intl.DateTimeFormat with the season time zone', () => {
    const formatters = source.match(/Intl\.DateTimeFormat\s*\(/g) ?? [];
    const zoned = source.match(/timeZone:\s*SEASON_TIME_ZONE/g) ?? [];
    expect(formatters.length).toBeGreaterThan(0);
    expect(zoned.length).toBe(formatters.length);
  });
});
