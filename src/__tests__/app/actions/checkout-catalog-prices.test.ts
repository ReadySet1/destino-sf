/**
 * @jest-environment node
 */
const prisma = {
  product: { findMany: jest.fn() },
  order: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
};
const validateOrderMinimums = jest.fn();

// The shared setup fakes the enums without SQUARE; the action validates against the real ones.
jest.mock('@prisma/client', () => jest.requireActual('@prisma/client'));
jest.mock('@/lib/db', () => ({ prisma }));
jest.mock('@/lib/auth/admin-guard', () => ({ verifyAdminAccess: jest.fn() }));
jest.mock('@/utils/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
jest.mock('@/lib/cart-helpers', () => ({
  validateOrderMinimums: (...args: unknown[]) => validateOrderMinimums(...args),
}));
jest.mock('@/lib/alerts', () => ({
  AlertService: jest.fn(() => ({ sendNewOrderAlert: jest.fn() })),
}));
jest.mock('@/lib/error-monitoring', () => ({ errorMonitor: {} }));
jest.mock('@/env', () => ({ env: { NEXT_PUBLIC_APP_URL: 'https://shop.test' } }));
jest.mock('@/lib/store-settings', () => ({
  getTaxRate: jest.fn(async () => 0.0825),
  isStoreOpen: jest.fn(async () => true),
}));

import { createManualPaymentOrder, createOrderAndGenerateCheckoutUrl } from '@/app/actions/orders';

const EMPANADAS = '11111111-1111-4111-8111-111111111111';
const PLATTER = '22222222-2222-4222-8222-222222222222';
const ALFAJORES = '33333333-3333-4333-8333-333333333333';
const SIX_PACK = '44444444-4444-4444-8444-444444444444';

const onSale = {
  active: true,
  isArchived: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  isAvailable: true,
  isPreorder: false,
  availabilityRules: [] as unknown[],
};

const catalog = [
  {
    id: EMPANADAS,
    name: 'Empanadas',
    price: 12.99,
    category: { name: 'EMPANADAS' },
    variants: [],
    ...onSale,
  },
  {
    id: PLATTER,
    name: 'Appetizer Platter',
    price: 40,
    category: { name: 'CATERING- APPETIZERS' },
    variants: [],
    ...onSale,
  },
  {
    id: ALFAJORES,
    name: 'Alfajores',
    price: 15,
    category: { name: 'ALFAJORES' },
    variants: [{ id: SIX_PACK, price: 18.5 }],
    ...onSale,
  },
];

// The owner's "show only" status: the product page shows it but cannot add it to the cart.
const viewOnlyRule = {
  id: 'manual-rule',
  name: 'Manual status (products table)',
  enabled: true,
  priority: 1000,
  ruleType: 'custom',
  state: 'view_only',
  startDate: null,
  endDate: null,
  seasonalConfig: null,
  timeRestrictions: null,
};

const customerInfo = {
  name: 'Test Customer',
  email: 'customer@example.com',
  phone: '4155550100',
};
const pickup = { method: 'pickup' as const, pickupTime: '2026-12-21T10:00:00-08:00' };
const STALE_CART =
  'Some items in your cart are no longer available. Please refresh the page and remove them from your cart, then try again.';

const PRICES_CHANGED =
  'Prices in your cart have changed. Your cart now shows the current prices. Please review the new total and place your order again.';

type CartLine = { id: string; name: string; price: number; quantity: number; variantId?: string };

const cardOrder = (items: CartLine[]) =>
  createOrderAndGenerateCheckoutUrl({
    items,
    customerInfo,
    fulfillment: pickup,
    paymentMethod: 'SQUARE',
  });
const cashOrder = (items: CartLine[]) =>
  createManualPaymentOrder({ items, customerInfo, fulfillment: pickup, paymentMethod: 'CASH' });

const savedData = () => prisma.order.create.mock.calls[0][0].data;
const savedRows = () =>
  savedData().items.create.map((row: { price: { toString(): string } }) => ({
    ...row,
    price: row.price.toString(),
  }));
const sentOrder = () => JSON.parse(fetchMock.mock.calls[0][1].body).order;

const savedEnv = { ...process.env };
const fetchMock = jest.fn();
const savedFetch = global.fetch;

describe('checkout charges the catalog price', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.USE_SQUARE_SANDBOX = 'true';
    process.env.SQUARE_SANDBOX_TOKEN = 'test-token';
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ payment_link: { url: 'https://square.test/pay', order_id: 'sq-1' } }),
    });
    // hasCateringProducts filters by category; the catalog lookup does not.
    prisma.product.findMany.mockImplementation(async ({ where }) =>
      where.category ? [] : catalog.filter(product => where.id.in.includes(product.id))
    );
    validateOrderMinimums.mockResolvedValue({ isValid: true });
    prisma.order.create.mockResolvedValue({ id: 'order-1' });
    prisma.order.findUnique.mockResolvedValue({ id: 'order-1', items: [] });
    prisma.order.update.mockResolvedValue({});
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    global.fetch = savedFetch;
    jest.restoreAllMocks();
  });

  it('card order stores and charges the catalog price', async () => {
    const result = await cardOrder([{ id: EMPANADAS, name: 'Empanadas', price: 1, quantity: 2 }]);

    expect(result).toMatchObject({ success: true, checkoutUrl: 'https://square.test/pay' });
    expect(savedRows()).toEqual([
      expect.objectContaining({ productId: EMPANADAS, quantity: 2, price: '12.99' }),
    ]);
    // 25.98 plus the 3.5% card fee (0.91); empanadas carry no tax.
    expect(Number(savedData().total)).toBe(26.89);
  });

  it('cash order stores the catalog price', async () => {
    const result = await cashOrder([
      { id: EMPANADAS, name: 'Empanadas', price: 12.99, quantity: 2 },
    ]);

    expect(result).toMatchObject({ success: true, orderId: 'order-1' });
    expect(result.priceChanges).toBeUndefined();
    expect(savedRows()).toEqual([
      expect.objectContaining({ productId: EMPANADAS, quantity: 2, price: '12.99' }),
    ]);
    expect(Number(savedData().total)).toBe(25.98);
  });

  it('tax is computed on the catalog price', async () => {
    await cashOrder([{ id: PLATTER, name: 'Appetizer Platter', price: 40, quantity: 1 }]);

    // 40.00 at 8.25%
    expect(Number(savedData().taxAmount)).toBe(3.3);
    expect(Number(savedData().total)).toBe(43.3);
  });

  it('Square line items carry the catalog price in cents', async () => {
    await cardOrder([
      { id: EMPANADAS, name: 'Empanadas', price: 1, quantity: 2 },
      { id: ALFAJORES, name: 'Alfajores - Six pack', price: 1, quantity: 3, variantId: SIX_PACK },
    ]);

    expect(sentOrder().line_items).toEqual([
      { quantity: '2', name: 'Empanadas', base_price_money: { amount: 1299, currency: 'USD' } },
      {
        quantity: '3',
        name: 'Alfajores - Six pack',
        base_price_money: { amount: 1850, currency: 'USD' },
      },
    ]);
  });

  it('minimum order is judged on the catalog price', async () => {
    validateOrderMinimums.mockResolvedValue({ isValid: false, errorMessage: 'Below minimum' });

    const result = await cardOrder([{ id: EMPANADAS, name: 'Empanadas', price: 100, quantity: 1 }]);

    expect(validateOrderMinimums).toHaveBeenCalledWith([
      expect.objectContaining({ id: EMPANADAS, price: 12.99, quantity: 1 }),
    ]);
    expect(result).toMatchObject({ success: false, error: 'Below minimum' });
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('variant from another product is refused', async () => {
    const result = await cardOrder([
      { id: EMPANADAS, name: 'Empanadas', price: 18.5, quantity: 1, variantId: SIX_PACK },
    ]);

    expect(result).toMatchObject({ success: false, error: STALE_CART });
    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('quantity must be a positive whole number', async () => {
    const halfUnit = [{ id: EMPANADAS, name: 'Empanadas', price: 12.99, quantity: 1.5 }];

    const card = await cardOrder(halfUnit);
    const cash = await cashOrder(halfUnit);

    expect(card.success).toBe(false);
    expect(cash.success).toBe(false);
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('an older cart price does not change what is charged', async () => {
    const result = await cardOrder([{ id: EMPANADAS, name: 'Empanadas', price: 10, quantity: 1 }]);

    expect(result.success).toBe(true);
    expect(savedRows()[0].price).toBe('12.99');
    expect(sentOrder().line_items[0].base_price_money.amount).toBe(1299);

    // One warning, product ids only: no prices and no customer data.
    expect(console.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify((console.warn as jest.Mock).mock.calls[0]);
    expect(logged).toContain(EMPANADAS);
    expect(logged).not.toMatch(/12\.99|"10"|\b10\b|customer@example\.com|Test Customer/);
  });

  it('a cash order with an older cart price is not placed and gets the catalog prices back', async () => {
    const result = await cashOrder([
      { id: EMPANADAS, name: 'Empanadas', price: 10, quantity: 2 },
      { id: ALFAJORES, name: 'Alfajores - Six pack', price: 15, quantity: 1, variantId: SIX_PACK },
      { id: PLATTER, name: 'Appetizer Platter', price: 40, quantity: 1 },
    ]);

    expect(result).toMatchObject({ success: false, error: PRICES_CHANGED, orderId: null });
    expect(result.priceChanges).toEqual([
      { id: EMPANADAS, price: 12.99 },
      { id: ALFAJORES, variantId: SIX_PACK, price: 18.5 },
    ]);
    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(validateOrderMinimums).not.toHaveBeenCalled();
  });

  describe('only products that can be bought now', () => {
    const showOnly = { availabilityRules: [{ ...viewOnlyRule, productId: EMPANADAS }] };

    beforeEach(() => {
      prisma.product.findMany.mockImplementation(async ({ where }) =>
        where.category
          ? []
          : catalog
              .map(product => (product.id === EMPANADAS ? { ...product, ...showOnly } : product))
              .filter(product => where.id.in.includes(product.id))
      );
    });

    it('the customer is told which items cannot be ordered', async () => {
      const result = await cashOrder([
        { id: ALFAJORES, name: 'Alfajores', price: 15, quantity: 1 },
        { id: EMPANADAS, name: 'Old cart name', price: 12.99, quantity: 2 },
      ]);

      expect(result).toMatchObject({
        success: false,
        error:
          'Some items in your cart can no longer be ordered: Empanadas. Please remove them and try again.',
      });
    });

    it('card and cash both refuse, with no order row and no Square call', async () => {
      const cart = [{ id: EMPANADAS, name: 'Empanadas', price: 12.99, quantity: 1 }];

      const card = await cardOrder(cart);
      const cash = await cashOrder(cart);

      expect(card.success).toBe(false);
      expect(cash.success).toBe(false);
      expect(prisma.order.create).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
