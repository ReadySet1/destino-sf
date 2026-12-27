import { ProductVisibilityService } from '@/lib/services/product-visibility-service';
import { prisma } from '@/lib/db-unified';
import { AvailabilityQueries } from '@/lib/db/availability-queries';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';

jest.mock('@/lib/db-unified', () => ({
  prisma: {
    product: { findMany: jest.fn(), count: jest.fn() },
    category: { findUnique: jest.fn() },
  },
  withRetry: jest.fn((fn: () => unknown) => fn()),
}));

jest.mock('@/lib/db/availability-queries', () => ({
  AvailabilityQueries: { getMultipleProductRules: jest.fn() },
}));

jest.mock('@/lib/build-time-utils', () => ({
  isBuildTime: jest.fn(() => false),
}));

jest.mock('@/lib/cache-service', () => ({
  cacheService: { get: jest.fn(), set: jest.fn().mockResolvedValue(undefined) },
  CacheKeys: { products: jest.fn(() => 'products-key') },
  CacheInvalidation: {},
  getCacheTTL: jest.fn(() => 60),
}));

jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const findMany = prisma.product.findMany as jest.Mock;
const getMultipleProductRules = AvailabilityQueries.getMultipleProductRules as jest.Mock;

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);

const IDS = {
  expired: '00000000-0000-4000-8000-000000000001',
  archived: '00000000-0000-4000-8000-000000000002',
  viewOnly: '00000000-0000-4000-8000-000000000003',
};

const dbProduct = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name: `Product ${id.slice(-1)}`,
  description: null,
  price: 10,
  images: [],
  slug: `product-${id.slice(-1)}`,
  categoryId: 'category-1',
  featured: false,
  active: true,
  squareId: `sq-${id.slice(-1)}`,
  ordinal: null,
  isAvailable: true,
  isPreorder: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  isArchived: false,
  category: { id: 'category-1', name: 'Alfajores', slug: 'alfajores' },
  ...overrides,
});

const rule = (productId: string, overrides: Partial<AvailabilityRule>): AvailabilityRule => ({
  productId,
  name: 'rule',
  enabled: true,
  priority: 0,
  ruleType: RuleType.DATE_RANGE,
  state: AvailabilityState.AVAILABLE,
  overrideSquare: true,
  ...overrides,
});

describe('ProductVisibilityService.getProducts listing wiring', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    findMany.mockResolvedValue([
      // Season ended: the rule expired and the product is no longer available.
      dbProduct(IDS.expired, { isAvailable: false }),
      dbProduct(IDS.archived, { isArchived: true }),
      // Only the active view_only rule keeps this one listed; its flags alone would hide it.
      dbProduct(IDS.viewOnly, { isAvailable: false }),
    ]);

    getMultipleProductRules.mockResolvedValue(
      new Map<string, AvailabilityRule[]>([
        [
          IDS.expired,
          [
            rule(IDS.expired, {
              state: AvailabilityState.PRE_ORDER,
              startDate: daysFromNow(-30),
              endDate: daysFromNow(-1),
            }),
          ],
        ],
        [IDS.archived, []],
        [
          IDS.viewOnly,
          [
            rule(IDS.viewOnly, {
              state: AvailabilityState.VIEW_ONLY,
              startDate: daysFromNow(-1),
              endDate: daysFromNow(30),
            }),
          ],
        ],
      ])
    );
  });

  const listIds = async () => {
    const result = await ProductVisibilityService.getProducts({
      onlyActive: true,
      includeAvailabilityEvaluation: true,
    });
    return result.products.map(p => p.id);
  };

  it('drops a product whose rule expired and isAvailable is false', async () => {
    expect(await listIds()).not.toContain(IDS.expired);
  });

  it('drops an archived product', async () => {
    expect(await listIds()).not.toContain(IDS.archived);
  });

  it('keeps a product with an active view_only rule', async () => {
    expect(await listIds()).toContain(IDS.viewOnly);
  });

  it('selects isArchived so the resolver can see it', async () => {
    await listIds();

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].select).toEqual(expect.objectContaining({ isArchived: true }));
  });
});
