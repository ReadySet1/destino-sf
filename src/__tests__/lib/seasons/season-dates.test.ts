import { readFileSync } from 'fs';
import path from 'path';

import {
  SEASON_TIME_ZONE,
  isInSeason,
  laToday,
  occurrenceInstants,
  type SeasonOccurrence,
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
