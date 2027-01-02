/**
 * The availability processor must never pick up a soft-deleted rule, and a soft-deleted
 * rule must never be chosen as the fallback when another rule is reverted.
 */

jest.mock('@/lib/db-unified', () => ({
  prisma: {
    availabilityRule: { findMany: jest.fn() },
    product: { findUnique: jest.fn(), update: jest.fn() },
  },
  withRetry: jest.fn((fn: () => unknown) => fn()),
}));

jest.mock('@/lib/db/availability-queries', () => ({
  AvailabilityQueries: { getMultipleProductRules: jest.fn() },
}));

jest.mock('@/lib/availability/engine', () => ({
  AvailabilityEngine: { evaluateMultipleProducts: jest.fn() },
}));

jest.mock('@/lib/availability/scheduler', () => ({ AvailabilityScheduler: {} }));

jest.mock('@/lib/services/product-visibility-service', () => ({
  ProductVisibilityService: {},
}));

jest.mock('@/lib/notifications/notification-service', () => ({
  NotificationService: { getInstance: jest.fn(() => ({ sendNotification: jest.fn() })) },
}));

jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { prisma } from '@/lib/db-unified';
import { AvailabilityProcessor } from '@/lib/jobs/availability-processor';
import { AvailabilityState } from '@/types/availability';

const NOW = new Date('2026-06-15T19:00:00Z');
const ONE_MINUTE_AGO = new Date(NOW.getTime() - 60 * 1000);
const DELETED_AT = new Date('2026-06-10T12:00:00Z');

const findMany = prisma.availabilityRule.findMany as jest.Mock;
const findUnique = prisma.product.findUnique as jest.Mock;
const update = prisma.product.update as jest.Mock;

interface RuleFixture {
  id: string;
  productId: string;
  name: string;
  state: AvailabilityState;
  enabled: boolean;
  priority: number;
  startDate: Date | null;
  endDate: Date | null;
  deletedAt: Date | null;
}

function rule(overrides: Partial<RuleFixture>): RuleFixture {
  return {
    id: 'rule-1',
    productId: 'product-1',
    name: 'Rule',
    state: AvailabilityState.HIDDEN,
    enabled: true,
    priority: 0,
    startDate: null,
    endDate: null,
    deletedAt: null,
    ...overrides,
  };
}

/**
 * A fake findMany over the fixture rules. It honors only productId, id.not, enabled and
 * deletedAt: null, and only when the query asks for them. Dates are not filtered: each
 * fixture's dates already match the query it is meant for.
 */
interface RuleWhere {
  productId?: string;
  id?: { not?: string };
  enabled?: boolean;
  deletedAt?: null;
}

function useRules(rules: RuleFixture[]): void {
  findMany.mockImplementation(async ({ where }: { where: RuleWhere }) =>
    rules.filter(
      r =>
        (where.productId === undefined || r.productId === where.productId) &&
        (where.id?.not === undefined || r.id !== where.id.not) &&
        (where.enabled === undefined || r.enabled === where.enabled) &&
        (!('deletedAt' in where) || where.deletedAt !== null || r.deletedAt === null)
    )
  );
}

function writes(): Array<Record<string, unknown>> {
  return update.mock.calls.map(([args]) => args.data);
}

describe('AvailabilityProcessor skips soft-deleted rules', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    AvailabilityProcessor.forceStop();
    findUnique.mockResolvedValue({
      id: 'product-1',
      name: 'Alfajores',
      isAvailable: true,
      visibility: 'PUBLIC',
      isPreorder: false,
    });
    update.mockResolvedValue({});
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('applies a due rule that is not deleted (control)', async () => {
    useRules([rule({ startDate: ONE_MINUTE_AGO })]);

    const result = await new AvailabilityProcessor().processScheduledChanges();

    expect(result.summary.rulesProcessed).toBe(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ visibility: 'PRIVATE' }) })
    );
  });

  it('does not apply a deleted rule that is due', async () => {
    useRules([rule({ startDate: ONE_MINUTE_AGO, deletedAt: DELETED_AT })]);

    const result = await new AvailabilityProcessor().processScheduledChanges();

    expect(result.summary.rulesProcessed).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it('does not process a deleted rule that expired', async () => {
    useRules([rule({ endDate: ONE_MINUTE_AGO, deletedAt: DELETED_AT })]);

    await new AvailabilityProcessor().processScheduledChanges();

    expect(update).not.toHaveBeenCalled();
  });

  it('does not set the product from a deleted rule when another rule expires', async () => {
    useRules([
      rule({ id: 'live', state: AvailabilityState.AVAILABLE, endDate: ONE_MINUTE_AGO }),
      rule({ id: 'deleted', state: AvailabilityState.HIDDEN, priority: 10, deletedAt: DELETED_AT }),
    ]);

    await new AvailabilityProcessor().processScheduledChanges();

    for (const data of writes()) {
      expect(data.visibility).not.toBe('PRIVATE');
      expect(data.isAvailable).not.toBe(false);
    }
  });

  it('filters every rule query on deletedAt: null', async () => {
    useRules([rule({ id: 'live', state: AvailabilityState.AVAILABLE, endDate: ONE_MINUTE_AGO })]);

    await new AvailabilityProcessor().processScheduledChanges();

    expect(findMany.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const [args] of findMany.mock.calls) {
      expect(args.where).toEqual(expect.objectContaining({ deletedAt: null }));
    }
  });
});
