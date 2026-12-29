import {
  coversOtherRules,
  isCateringCategory,
  manualRuleWins,
  MANUAL_RULE_NAME,
  MANUAL_RULE_PRIORITY,
} from '@/lib/availability/manual-status';
import { resolveStorefrontStatus } from '@/lib/availability/storefront-status';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';

jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

describe('isCateringCategory', () => {
  it.each(['CATERING', 'CATERING- APPETIZERS', 'catering-buffet', '  Catering-Lunch '])(
    'treats %s as catering',
    name => expect(isCateringCategory(name)).toBe(true)
  );

  it.each(['ALFAJORES', 'Empanadas', 'Catering Gifts', 'NOT CATERING-', ''])(
    'does not treat %s as catering',
    name => expect(isCateringCategory(name)).toBe(false)
  );
});

const NOW = new Date('2026-08-01T12:00:00Z');
const { HIDDEN, VIEW_ONLY, PRE_ORDER } = AvailabilityState;

const rule = (overrides: Partial<AvailabilityRule> = {}): AvailabilityRule => ({
  productId: '00000000-0000-4000-8000-000000000001',
  name: 'Holiday season',
  enabled: true,
  priority: 10,
  ruleType: RuleType.DATE_RANGE,
  state: VIEW_ONLY,
  overrideSquare: true,
  ...overrides,
});

// As the storefront-status route stores it: no dates, so it always applies.
const manual = (overrides: Partial<AvailabilityRule> = {}) =>
  rule({
    id: 'manual',
    name: MANUAL_RULE_NAME,
    priority: MANUAL_RULE_PRIORITY,
    state: HIDDEN,
    ...overrides,
  });

describe('coversOtherRules', () => {
  it('is true with the manual rule and another rule', () => {
    expect(coversOtherRules([manual(), rule()])).toBe(true);
  });

  // A disabled rule decides nothing, so there are no dates to go back to.
  it('is false when the only other rule is disabled', () => {
    expect(coversOtherRules([manual(), rule({ enabled: false })])).toBe(false);
  });

  it('is true when one other rule is disabled and another is enabled', () => {
    expect(
      coversOtherRules([manual(), rule({ id: 'off', enabled: false }), rule({ id: 'on' })])
    ).toBe(true);
  });

  it('is false with only the manual rule', () => {
    expect(coversOtherRules([manual()])).toBe(false);
  });

  it('is false without a manual rule', () => {
    expect(coversOtherRules([rule()])).toBe(false);
  });

  it('ignores deleted rules on both sides', () => {
    const deleted = { deletedAt: new Date('2026-07-01T00:00:00Z') } as Partial<AvailabilityRule>;
    expect(coversOtherRules([manual(), rule(deleted)])).toBe(false);
    expect(coversOtherRules([manual(deleted), rule()])).toBe(false);
  });

  // Removing the manual rule over an ended rule would leave only the flags to decide.
  describe('scheduled dates of the other rule', () => {
    const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

    it('does not count another rule whose end date has passed', () => {
      expect(coversOtherRules([manual(), rule({ endDate: at(-1) })], NOW)).toBe(false);
    });

    it('counts another rule that is in effect now', () => {
      const current = rule({ startDate: at(-86_400_000), endDate: at(86_400_000) });
      expect(coversOtherRules([manual(), current], NOW)).toBe(true);
    });

    it('counts another rule that starts in the future', () => {
      const future = rule({ startDate: at(86_400_000), endDate: at(2 * 86_400_000) });
      expect(coversOtherRules([manual(), future], NOW)).toBe(true);
    });

    // Same boundary as the engine: a date range still applies at its exact end instant.
    it('still counts another rule at the exact instant it ends', () => {
      expect(coversOtherRules([manual(), rule({ endDate: NOW })], NOW)).toBe(true);
    });

    it('stops counting it one millisecond after it ends', () => {
      expect(coversOtherRules([manual(), rule({ endDate: NOW })], at(1))).toBe(false);
    });

    it('counts an ended rule only when another one still has dates ahead', () => {
      const ended = rule({ id: 'ended', endDate: at(-1) });
      const open = rule({ id: 'open' });
      expect(coversOtherRules([manual(), ended, open], NOW)).toBe(true);
    });

    // The engine ignores endDate for recurring rules, so a past one does not end them.
    it('counts a TIME_BASED rule even with a past end date', () => {
      const recurring = rule({
        ruleType: RuleType.TIME_BASED,
        endDate: at(-1),
        timeRestrictions: {
          daysOfWeek: [1],
          startTime: '09:00',
          endTime: '17:00',
          timezone: 'America/Los_Angeles',
        },
      });
      expect(coversOtherRules([manual(), recurring], NOW)).toBe(true);
    });
  });
});

// manualRuleWins copies the resolver's order, so each case is also checked against it. The
// manual rule is HIDDEN and the others are not, so the resolved state names the winner.
describe('manualRuleWins matches resolveStorefrontStatus', () => {
  // daysOfWeek missing: the engine throws on `.includes`.
  const malformed = rule({
    id: 'bad-rule',
    ruleType: RuleType.TIME_BASED,
    state: PRE_ORDER,
    priority: MANUAL_RULE_PRIORITY,
    timeRestrictions: { startTime: '09:00', endTime: '17:00' } as never,
  });

  it.each<[string, AvailabilityRule[], boolean]>([
    ['the manual rule alone', [manual()], true],
    ['a lower-priority rule that applies today', [manual(), rule()], true],
    [
      'a tie with an older rule (the older one wins)',
      [rule({ id: 'older', priority: MANUAL_RULE_PRIORITY }), manual()],
      false,
    ],
    [
      'a higher-priority rule that does not apply today',
      [
        rule({
          id: 'next-season',
          priority: MANUAL_RULE_PRIORITY + 1,
          startDate: new Date('2026-11-01T00:00:00Z'),
          endDate: new Date('2026-12-31T00:00:00Z'),
        }),
        manual(),
      ],
      true,
    ],
    ['the manual rule disabled', [manual({ enabled: false }), rule()], false],
    ['a malformed rule ahead of it (skipped)', [malformed, manual()], true],
  ])('%s', (_label, rules, expected) => {
    expect(manualRuleWins(rules, NOW)).toBe(expected);

    const resolved = resolveStorefrontStatus({ isAvailable: true }, rules, NOW);
    expect(resolved.reason === 'rule' && resolved.state === HIDDEN).toBe(expected);
  });
});
