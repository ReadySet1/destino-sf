const mockFindMany = jest.fn();

jest.mock('@/lib/db', () => ({
  prisma: { availabilityRule: { findMany: (args: unknown) => mockFindMany(args) } },
}));

import { AvailabilityQueries } from '@/lib/db/availability-queries';

describe('AvailabilityQueries.getAllRules', () => {
  it('loads the product fields the admin uses to name each rule and tell if the store shows it', async () => {
    mockFindMany.mockResolvedValue([]);

    await AvailabilityQueries.getAllRules();

    expect(mockFindMany.mock.calls[0][0].include.product.select).toEqual({
      name: true,
      active: true,
      isArchived: true,
      visibility: true,
      itemState: true,
    });
  });
});
