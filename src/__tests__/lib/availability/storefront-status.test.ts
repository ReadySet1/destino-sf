import {
  resolveFromEvaluatedState,
  resolveStorefrontStatus,
  type StorefrontProduct,
  type StorefrontStatus,
} from '@/lib/availability/storefront-status';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';
import { logger } from '@/utils/logger';

jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const NOW = new Date('2026-08-01T12:00:00Z');
const PAST = new Date('2026-07-07T00:00:00Z');
const OLDER_PAST = new Date('2026-02-15T00:00:00Z');
const FUTURE = new Date('2026-09-01T00:00:00Z');

const rule = (overrides: Partial<AvailabilityRule> = {}): AvailabilityRule => ({
  productId: '00000000-0000-4000-8000-000000000001',
  name: 'rule',
  enabled: true,
  priority: 0,
  ruleType: RuleType.DATE_RANGE,
  state: AvailabilityState.AVAILABLE,
  overrideSquare: true,
  ...overrides,
});

const product = (overrides: Partial<StorefrontProduct> = {}): StorefrontProduct => ({
  active: true,
  isArchived: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  isAvailable: true,
  isPreorder: false,
  ...overrides,
});

const { AVAILABLE, VIEW_ONLY, HIDDEN, PRE_ORDER, COMING_SOON } = AvailabilityState;

type Row = [string, StorefrontProduct, AvailabilityRule[], Partial<StorefrontStatus>];

const rows: Row[] = [
  [
    '1 defaults, no rules',
    product(),
    [],
    { state: AVAILABLE, visible: true, purchasable: true, locked: false, reason: 'available' },
  ],
  [
    '2 isAvailable false, no rules',
    product({ isAvailable: false }),
    [],
    { state: HIDDEN, visible: false, purchasable: false, locked: false, reason: 'hidden_manually' },
  ],
  [
    '3 isAvailable false, season ended',
    product({ isAvailable: false }),
    [rule({ endDate: OLDER_PAST }), rule({ endDate: PAST })],
    { state: HIDDEN, visible: false, locked: false, reason: 'season_ended', since: PAST },
  ],
  [
    '4 isAvailable true, season ended',
    product(),
    [rule({ state: VIEW_ONLY, endDate: PAST })],
    { state: AVAILABLE, visible: true, purchasable: true },
  ],
  [
    '5 active view_only rule with endDate',
    product(),
    [rule({ state: VIEW_ONLY, startDate: PAST, endDate: FUTURE })],
    { state: VIEW_ONLY, visible: true, purchasable: false, reason: 'rule', until: FUTURE },
  ],
  [
    '6 available rule wins over the flag',
    product({ isAvailable: false }),
    [rule({ state: AVAILABLE })],
    { state: AVAILABLE, visible: true, purchasable: true, reason: 'rule' },
  ],
  [
    '7 active hidden rule',
    product(),
    [rule({ state: HIDDEN })],
    { state: HIDDEN, visible: false, purchasable: false, locked: false, reason: 'rule' },
  ],
  [
    '8 PRIVATE with available rule',
    product({ visibility: 'PRIVATE' }),
    [rule()],
    { state: HIDDEN, visible: false, locked: false, reason: 'hidden_private' },
  ],
  [
    '8b PRIVATE and INACTIVE keeps the Square lock',
    product({ visibility: 'PRIVATE', itemState: 'INACTIVE' }),
    [rule()],
    { state: HIDDEN, visible: false, locked: true, reason: 'inactive_in_square' },
  ],
  [
    '9a itemState INACTIVE',
    product({ itemState: 'INACTIVE' }),
    [rule()],
    { state: HIDDEN, visible: false, locked: true, reason: 'inactive_in_square' },
  ],
  [
    '9b itemState ARCHIVED',
    product({ itemState: 'ARCHIVED' }),
    [],
    { state: HIDDEN, visible: false, locked: true, reason: 'inactive_in_square' },
  ],
  [
    '10 isArchived',
    product({ isArchived: true }),
    [rule()],
    { state: HIDDEN, visible: false, locked: true, reason: 'archived' },
  ],
  [
    '11 active false',
    product({ active: false }),
    [rule()],
    { state: HIDDEN, visible: false, locked: true, reason: 'inactive_in_square' },
  ],
  [
    '12 higher priority wins',
    product(),
    [rule({ state: HIDDEN, priority: 1 }), rule({ state: VIEW_ONLY, priority: 10 })],
    { state: VIEW_ONLY, reason: 'rule' },
  ],
  [
    '13 disabled rule is ignored',
    product({ isAvailable: false }),
    [rule({ enabled: false })],
    { state: HIDDEN, reason: 'hidden_manually' },
  ],
  [
    '14 isAvailable false + isPreorder true, no rule (listing wins)',
    product({ isAvailable: false, isPreorder: true }),
    [],
    { state: HIDDEN, visible: false, purchasable: false, reason: 'hidden_manually' },
  ],
  [
    '15 isPreorder true, no rule stays available',
    product({ isPreorder: true }),
    [],
    { state: AVAILABLE, visible: true, purchasable: true, reason: 'available' },
  ],
  [
    '16 itemState SEASONAL, no rule stays available',
    product({ itemState: 'SEASONAL' }),
    [],
    { state: AVAILABLE, visible: true, purchasable: true, reason: 'available' },
  ],
  [
    '16b pre_order comes from a rule',
    product({ isPreorder: true }),
    [rule({ state: PRE_ORDER })],
    { state: PRE_ORDER, visible: true, purchasable: true, reason: 'rule' },
  ],
  [
    '16c coming_soon comes from a rule',
    product({ itemState: 'SEASONAL' }),
    [rule({ state: COMING_SOON })],
    { state: COMING_SOON, visible: true, purchasable: false, reason: 'rule' },
  ],
  [
    '17 null visibility and itemState count as public and active',
    { active: true, isAvailable: true, visibility: null, itemState: null },
    [],
    { state: AVAILABLE, visible: true, purchasable: true },
  ],
  [
    '18 missing isAvailable stays hidden, as today',
    { active: true },
    [],
    { state: HIDDEN, visible: false, reason: 'hidden_manually' },
  ],
  [
    '19 active rule stored as HIDDEN (uppercase)',
    product(),
    [rule({ state: 'HIDDEN' as AvailabilityState })],
    { state: HIDDEN, visible: false, purchasable: false, reason: 'rule' },
  ],
  [
    '20 active rule stored as unavailable',
    product(),
    [rule({ state: 'unavailable' as AvailabilityState })],
    { state: HIDDEN, visible: false, purchasable: false, reason: 'rule' },
  ],
];

describe('resolveStorefrontStatus', () => {
  it.each(rows)('%s', (_label, p, rules, expected) => {
    expect(resolveStorefrontStatus(p, rules, NOW)).toMatchObject(expected);
  });

  it('omits until and since when nothing ends or ended', () => {
    const status = resolveStorefrontStatus(product(), [rule({ state: VIEW_ONLY })], NOW);

    expect(status.until).toBeUndefined();
    expect(status.since).toBeUndefined();
  });
});

// With no applicable rule only isAvailable decides; pre_order and coming_soon come from rules.
const flagOnlyCases: [string, StorefrontProduct][] = [
  ['itemState SEASONAL', product({ itemState: 'SEASONAL' })],
  ['isPreorder true', product({ isPreorder: true })],
];

describe('flag fallback with no applicable rule', () => {
  const expected = { state: AVAILABLE, visible: true, purchasable: true, reason: 'available' };

  it.each(flagOnlyCases)('resolveStorefrontStatus: %s stays available', (_label, p) => {
    expect(resolveStorefrontStatus(p, [], NOW)).toMatchObject(expected);
  });

  it.each(flagOnlyCases)('resolveFromEvaluatedState: %s stays available', (_label, p) => {
    expect(
      resolveFromEvaluatedState(p, { currentState: 'available', appliedRulesCount: 0 })
    ).toMatchObject(expected);
  });
});

describe('resolveFromEvaluatedState', () => {
  it.each(['HIDDEN', 'unavailable', 'UNAVAILABLE'])('hides an applied %s state', currentState => {
    expect(
      resolveFromEvaluatedState(product(), { currentState, appliedRulesCount: 1 })
    ).toMatchObject({ state: HIDDEN, visible: false, purchasable: false });
  });
});

describe('lock order', () => {
  it('says archived when archiving also set active to false', () => {
    expect(
      resolveStorefrontStatus(product({ active: false, isArchived: true }), [], NOW)
    ).toMatchObject({ state: HIDDEN, locked: true, reason: 'archived' });
  });
});

describe('malformed stored rule', () => {
  // daysOfWeek missing: the engine throws on `.includes`.
  const malformed = rule({
    id: 'bad-rule',
    ruleType: RuleType.TIME_BASED,
    state: HIDDEN,
    priority: 10,
    timeRestrictions: { startTime: '09:00', endTime: '17:00' } as never,
  });

  beforeEach(() => jest.mocked(logger.warn).mockClear());

  it('skips the rule, uses the next one and logs it', () => {
    const status = resolveStorefrontStatus(
      product(),
      [malformed, rule({ state: VIEW_ONLY, priority: 1 })],
      NOW
    );

    expect(status).toMatchObject({ state: VIEW_ONLY, reason: 'rule' });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('malformed'),
      expect.objectContaining({ ruleId: 'bad-rule' })
    );
  });

  it('falls back to the flags when it is the only rule', () => {
    expect(resolveStorefrontStatus(product(), [malformed], NOW)).toMatchObject({
      state: AVAILABLE,
      reason: 'available',
    });
  });
});

// The rules query failed, so there is no evaluation: keep the fallback the detail page had
// before the resolver, but only for products the listing shows (isAvailable true).
describe('resolveFromEvaluatedState without an evaluation', () => {
  it('keeps an isPreorder product on pre-order', () => {
    expect(resolveFromEvaluatedState(product({ isPreorder: true }))).toMatchObject({
      state: PRE_ORDER,
      visible: true,
      purchasable: true,
      reason: 'pre_order',
    });
  });

  it('keeps a SEASONAL product on coming soon', () => {
    expect(resolveFromEvaluatedState(product({ itemState: 'SEASONAL' }))).toMatchObject({
      state: COMING_SOON,
      visible: true,
      purchasable: false,
      reason: 'coming_soon',
    });
  });

  it('keeps isAvailable false + isPreorder true hidden, as the listing does', () => {
    expect(
      resolveFromEvaluatedState(product({ isAvailable: false, isPreorder: true }))
    ).toMatchObject({
      state: HIDDEN,
      visible: false,
      purchasable: false,
      reason: 'hidden_manually',
    });
  });

  it('keeps a plain available product available', () => {
    expect(resolveFromEvaluatedState(product())).toMatchObject({
      state: AVAILABLE,
      reason: 'available',
    });
  });
});
