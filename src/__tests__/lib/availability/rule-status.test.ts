import { AvailabilityEngine } from '@/lib/availability/engine';
import { getRuleStatus, type StatusRule } from '@/lib/availability/rule-status';
import { AvailabilityState, RuleType } from '@/types/availability';

// Wednesday, 12:00 in Los Angeles
const NOW = new Date('2026-07-15T19:00:00Z');
const PAST = new Date('2026-07-01T19:00:00Z');
const FUTURE = new Date('2026-08-01T19:00:00Z');

const makeRule = (overrides: Partial<StatusRule> = {}): StatusRule => ({
  id: 'rule-a',
  productId: 'product-a',
  name: 'Summer Special',
  enabled: true,
  priority: 10,
  ruleType: RuleType.DATE_RANGE,
  state: AvailabilityState.VIEW_ONLY,
  overrideSquare: true,
  ...overrides,
});

const season = (startMonth: number, endMonth: number) => ({
  startMonth,
  startDay: 1,
  endMonth,
  endDay: 28,
  yearly: true,
  timezone: 'America/Los_Angeles',
});
const hours = (startTime: string, endTime: string) => ({
  daysOfWeek: [3],
  startTime,
  endTime,
  timezone: 'America/Los_Angeles',
});

describe('getRuleStatus', () => {
  const cases: Array<[string, Partial<StatusRule>, ReturnType<typeof getRuleStatus>]> = [
    ['no dates', {}, { kind: 'in_effect' }],
    ['inside the range', { startDate: PAST, endDate: FUTURE }, { kind: 'in_effect' }],
    ['exactly at the start', { startDate: NOW }, { kind: 'in_effect' }],
    ['exactly at the end', { endDate: NOW }, { kind: 'in_effect' }],
    ['after the end', { endDate: PAST }, { kind: 'expired', date: PAST }],
    ['before the start', { startDate: FUTURE }, { kind: 'not_started', date: FUTURE }],
    [
      'ISO strings, as the API sends them',
      { endDate: PAST.toISOString() as unknown as Date },
      { kind: 'expired', date: PAST },
    ],
    ['off and expired', { enabled: false, endDate: PAST }, { kind: 'off' }],
    [
      'seasonal in season with an old endDate',
      { ruleType: RuleType.SEASONAL, seasonalConfig: season(6, 8), endDate: PAST },
      { kind: 'in_effect' },
    ],
    [
      'seasonal out of season with an old endDate',
      { ruleType: RuleType.SEASONAL, seasonalConfig: season(10, 12), endDate: PAST },
      { kind: 'outside_schedule' },
    ],
    [
      'time-based inside its hours with an old endDate',
      { ruleType: RuleType.TIME_BASED, timeRestrictions: hours('09:00', '17:00'), endDate: PAST },
      { kind: 'in_effect' },
    ],
    [
      'time-based outside its hours with a future startDate',
      {
        ruleType: RuleType.TIME_BASED,
        timeRestrictions: hours('18:00', '20:00'),
        startDate: FUTURE,
      },
      { kind: 'outside_schedule' },
    ],
  ];

  it.each(cases)('%s', async (_case, overrides, expected) => {
    const rule = makeRule(overrides);
    const status = getRuleStatus(rule, [rule], NOW);

    expect(status).toEqual(expected);

    // The card must agree with what the public site applies.
    const { appliedRules } = await AvailabilityEngine.evaluateProduct(rule.productId, [rule], NOW);
    expect(status.kind === 'in_effect').toBe(appliedRules.length === 1);
  });

  describe('with other rules', () => {
    const rule = makeRule();
    const statusWith = (other: Partial<StatusRule>) =>
      getRuleStatus(rule, [rule, makeRule({ id: 'rule-b', priority: 20, ...other })], NOW).kind;

    it('is overridden by an applicable rule of the same product with higher priority', () => {
      expect(statusWith({})).toBe('overridden');
    });

    it.each<[string, Partial<StatusRule>]>([
      ['belongs to another product', { productId: 'product-b' }],
      ['is off', { enabled: false }],
      ['is expired', { endDate: PAST }],
      ['has lower priority', { priority: 1 }],
    ])('stays in effect when the other rule %s', (_case, other) => {
      expect(statusWith(other)).toBe('in_effect');
    });

    it('gives a priority tie to the oldest rule, like the storefront query order', () => {
      const older = makeRule({ id: 'older', createdAt: '2026-01-01T00:00:00Z' });
      const newer = makeRule({ id: 'newer', createdAt: '2026-02-01T00:00:00Z' });

      expect(getRuleStatus(older, [newer, older], NOW).kind).toBe('in_effect');
      expect(getRuleStatus(newer, [newer, older], NOW).kind).toBe('overridden');
    });
  });
});
