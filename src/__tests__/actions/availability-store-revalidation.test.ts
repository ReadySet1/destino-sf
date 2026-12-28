import { revalidatePath } from 'next/cache';
import {
  bulkUpdateAvailability,
  createAvailabilityRule,
  deleteAvailabilityRule,
  updateAvailabilityRule,
} from '@/actions/availability';
import { prisma } from '@/lib/db-unified';
import { AvailabilityQueries } from '@/lib/db/availability-queries';
import { AvailabilityState, RuleType, type BulkAvailabilityRequest } from '@/types/availability';

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/utils/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/auth/admin-guard', () => ({
  verifyAdminAccess: jest.fn().mockResolvedValue({ authorized: true, user: { id: 'admin-1' } }),
}));
jest.mock('@/lib/db-unified', () => ({ prisma: { product: { findMany: jest.fn() } } }));
jest.mock('@/lib/db-utils', () => ({
  withDatabaseConnection: (fn: () => Promise<unknown>) => fn(),
}));
jest.mock('@/lib/db/availability-queries', () => ({
  AvailabilityQueries: {
    createRule: jest.fn(),
    updateRule: jest.fn(),
    deleteRule: jest.fn(),
    getRuleById: jest.fn(),
    bulkCreateRules: jest.fn(),
  },
}));
jest.mock('@/lib/availability/scheduler', () => ({
  AvailabilityScheduler: { scheduleRuleChanges: jest.fn() },
}));
jest.mock('@/lib/availability/validators', () => ({
  AvailabilityValidators: {
    validateRule: jest.fn(() => ({ isValid: true, errors: [] })),
    validateBulkRequest: jest.fn(() => ({ isValid: true, errors: [] })),
  },
}));

const PRODUCT_A = '550e8400-e29b-41d4-a716-446655440000';
const PRODUCT_B = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const products: Record<string, { slug: string | null; category: { slug: string | null } }> = {
  [PRODUCT_A]: { slug: 'alfajor-classic', category: { slug: 'alfajores' } },
  [PRODUCT_B]: { slug: 'alfajor-lemon', category: { slug: 'alfajores' } },
};

const findMany = prisma.product.findMany as jest.Mock;
const queries = AvailabilityQueries as jest.Mocked<typeof AvailabilityQueries>;
const revalidate = revalidatePath as jest.Mock;

const ruleData = {
  name: 'Seasonal',
  enabled: true,
  priority: 1,
  ruleType: RuleType.SEASONAL,
  state: AvailabilityState.AVAILABLE,
};

function refreshedPaths(): string[] {
  return revalidate.mock.calls.map(call => call[0]);
}

beforeEach(() => {
  jest.clearAllMocks();
  revalidate.mockImplementation(() => undefined);
  findMany.mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve(where.id.in.map(id => products[id]).filter(Boolean))
  );
  queries.createRule.mockResolvedValue({ id: 'rule-1', productId: PRODUCT_A } as never);
  queries.updateRule.mockResolvedValue({ id: 'rule-1', productId: PRODUCT_A } as never);
  queries.getRuleById.mockResolvedValue({ id: 'rule-1', productId: PRODUCT_A } as never);
  queries.deleteRule.mockResolvedValue(true);
});

describe('availability actions refresh the store pages that show the product', () => {
  it('refreshes the product page, its category page and the list pages after a create', async () => {
    const result = await createAvailabilityRule(PRODUCT_A, ruleData);

    expect(result.success).toBe(true);
    expect(refreshedPaths()).toEqual(
      expect.arrayContaining([
        '/admin/products',
        '/admin/products/availability',
        `/admin/products/availability/${PRODUCT_A}`,
        '/products/alfajor-classic',
        '/products/category/alfajores',
        '/products',
        '/menu',
      ])
    );
    expect(refreshedPaths()).not.toContain(`/products/${PRODUCT_A}`);
  });

  it('refreshes the product page by slug after an update', async () => {
    const result = await updateAvailabilityRule('rule-1', { enabled: false });

    expect(result.success).toBe(true);
    expect(refreshedPaths()).toEqual(
      expect.arrayContaining(['/products/alfajor-classic', '/products/category/alfajores'])
    );
  });

  it('refreshes the page of the product whose rule was deleted', async () => {
    const result = await deleteAvailabilityRule('rule-1');

    expect(result.success).toBe(true);
    expect(queries.deleteRule).toHaveBeenCalledWith('rule-1', 'admin-1');
    expect(refreshedPaths()).toEqual(
      expect.arrayContaining(['/products/alfajor-classic', '/products/category/alfajores'])
    );
  });

  it('deletes the rule and refreshes the list pages when the product lookup fails', async () => {
    queries.getRuleById.mockRejectedValue(new Error('lookup failed'));

    const result = await deleteAvailabilityRule('rule-1');

    expect(result.success).toBe(true);
    expect(queries.deleteRule).toHaveBeenCalledWith('rule-1', 'admin-1');
    expect(refreshedPaths()).toEqual(
      expect.arrayContaining([
        '/admin/products',
        '/admin/products/availability',
        '/products',
        '/menu',
      ])
    );
  });

  it('skips the product page when the product has no slug', async () => {
    findMany.mockResolvedValue([{ slug: null, category: { slug: null } }]);

    await createAvailabilityRule(PRODUCT_A, ruleData);

    const paths = refreshedPaths();
    expect(paths).toEqual(expect.arrayContaining(['/products', '/menu']));
    expect(paths.some(path => path.startsWith('/products/'))).toBe(false);
  });

  it('refreshes each product and category once and the list pages once in a bulk change', async () => {
    queries.bulkCreateRules.mockResolvedValue([]);
    const request: BulkAvailabilityRequest = {
      productIds: [PRODUCT_A, PRODUCT_B, PRODUCT_A],
      rules: [ruleData],
      operation: 'create',
      applyToVariants: false,
    };

    const result = await bulkUpdateAvailability(request);

    expect(result.success).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(1);
    const paths = refreshedPaths();
    const count = (path: string) => paths.filter(p => p === path).length;
    expect(count('/products/alfajor-classic')).toBe(1);
    expect(count('/products/alfajor-lemon')).toBe(1);
    expect(count('/products/category/alfajores')).toBe(1);
    expect(count('/products')).toBe(1);
    expect(count('/menu')).toBe(1);
  });

  it('keeps the save successful when a page refresh throws', async () => {
    revalidate.mockImplementation(() => {
      throw new Error('refresh failed');
    });

    const result = await createAvailabilityRule(PRODUCT_A, ruleData);

    expect(result.success).toBe(true);
    expect(queries.createRule).toHaveBeenCalled();
  });
});
