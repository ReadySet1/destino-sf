import { NextRequest } from 'next/server';
import { POST } from '@/app/api/availability/bulk-apply/route';
import { AvailabilityQueries } from '@/lib/db/availability-queries';
import { MANUAL_RULE_NAME, MANUAL_RULE_PRIORITY } from '@/lib/availability/manual-status';

jest.mock('@/lib/auth/admin-guard', () => ({
  verifyAdminAccess: jest.fn(async () => ({
    authorized: true,
    user: { id: 'admin-1', email: 'admin@example.com', role: 'ADMIN' },
  })),
}));

jest.mock('@/lib/db/availability-queries', () => ({
  AvailabilityQueries: {
    getRuleById: jest.fn(),
    getProductRules: jest.fn(),
    updateRule: jest.fn(),
    createRule: jest.fn(),
  },
}));

jest.mock('@/lib/db-utils', () => ({
  withDatabaseConnection: (operation: () => unknown) => operation(),
}));

jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const queries = AvailabilityQueries as jest.Mocked<typeof AvailabilityQueries>;

const ruleFields = {
  enabled: true,
  ruleType: 'date_range',
  startDate: null,
  endDate: null,
  seasonalConfig: null,
  timeRestrictions: null,
  preOrderSettings: null,
  viewOnlySettings: null,
  overrideSquare: true,
};

const manualTemplate = {
  ...ruleFields,
  id: 'rule-manual-a',
  productId: 'product-a',
  name: MANUAL_RULE_NAME,
  state: 'hidden',
  priority: MANUAL_RULE_PRIORITY,
};

const normalTemplate = {
  ...ruleFields,
  id: 'rule-holiday-a',
  productId: 'product-a',
  name: 'Holiday pre-order',
  state: 'pre_order',
  priority: 10,
};

function call(body: unknown) {
  const request = new NextRequest('http://localhost:3000/api/availability/bulk-apply', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return POST(request);
}

beforeEach(() => {
  jest.clearAllMocks();
  queries.getProductRules.mockResolvedValue([]);
  queries.createRule.mockImplementation(async rule => ({ ...rule, id: 'rule-new' }) as never);
  queries.updateRule.mockImplementation(
    async (id, updates) => ({ ...manualTemplate, ...updates, id }) as never
  );
});

describe('POST /api/availability/bulk-apply', () => {
  describe('with the products table manual status as the template', () => {
    beforeEach(() => {
      queries.getRuleById.mockResolvedValue(manualTemplate as never);
    });

    it('rejects applying it to the selected products', async () => {
      const response = await call({
        templateRuleId: manualTemplate.id,
        productIds: ['product-b', 'product-c'],
        enabled: true,
      });

      expect(response.status).toBe(400);
      expect((await response.json()).success).toBe(false);
      expect(queries.createRule).not.toHaveBeenCalled();
      expect(queries.updateRule).not.toHaveBeenCalled();
    });

    it('rejects disabling it for every product that has it', async () => {
      queries.getProductRules.mockImplementation(
        async productId =>
          [{ ...manualTemplate, id: `rule-manual-${productId}`, productId }] as never
      );

      const response = await call({
        templateRuleId: manualTemplate.id,
        productIds: ['product-a', 'product-b', 'product-c'],
        enabled: false,
      });

      expect(response.status).toBe(400);
      expect((await response.json()).success).toBe(false);
      expect(queries.createRule).not.toHaveBeenCalled();
      expect(queries.updateRule).not.toHaveBeenCalled();
    });
  });

  it('still applies any other rule to the selected products', async () => {
    queries.getRuleById.mockResolvedValue(normalTemplate as never);

    const response = await call({
      templateRuleId: normalTemplate.id,
      productIds: ['product-b'],
      enabled: true,
    });

    expect(response.status).toBe(200);
    expect(queries.createRule).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 'product-b',
        name: 'Holiday pre-order',
        priority: 10,
      }),
      'admin-1'
    );
  });
});
