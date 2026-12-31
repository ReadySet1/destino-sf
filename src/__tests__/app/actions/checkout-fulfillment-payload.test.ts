/**
 * @jest-environment node
 */
const prisma = {
  product: { findMany: jest.fn() },
  order: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
};
const sendNewOrderAlert = jest.fn();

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
  validateOrderMinimums: jest.fn(async () => ({ isValid: true })),
}));
jest.mock('@/lib/alerts', () => ({ AlertService: jest.fn(() => ({ sendNewOrderAlert })) }));
jest.mock('@/lib/error-monitoring', () => ({ errorMonitor: {} }));
jest.mock('@/env', () => ({ env: { NEXT_PUBLIC_APP_URL: 'https://shop.test' } }));
jest.mock('@/lib/store-settings', () => ({
  getTaxRate: jest.fn(async () => 0.0825),
  isStoreOpen: jest.fn(async () => true),
}));

import { createManualPaymentOrder, createOrderAndGenerateCheckoutUrl } from '@/app/actions/orders';

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const address = {
  recipientName: 'Test Customer',
  street: '1 Test St',
  city: 'San Francisco',
  state: 'CA',
  postalCode: '94110',
  country: 'US',
};
const base = {
  items: [{ id: PRODUCT_ID, name: 'Alfajores', price: 15, quantity: 5 }],
  customerInfo: { name: 'Test Customer', email: 'customer@example.com', phone: '4155550100' },
};
const pickup = { method: 'pickup' as const, pickupTime: '2026-12-21T10:00:00-08:00' };

const savedEnv = { ...process.env };
const fetchMock = jest.fn();
const savedFetch = global.fetch;

const sentOrder = () => JSON.parse(fetchMock.mock.calls[0][1].body).order;

describe('checkout fulfillment sent to Square', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env.USE_SQUARE_SANDBOX = 'true';
    process.env.SQUARE_SANDBOX_TOKEN = 'test-token';
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ payment_link: { url: 'https://square.test/pay', order_id: 'sq-1' } }),
    });
    prisma.product.findMany.mockResolvedValue([
      {
        id: PRODUCT_ID,
        name: 'Alfajores',
        price: 15,
        category: { name: 'ALFAJORES' },
        variants: [],
        isAvailable: true,
        availabilityRules: [],
      },
    ]);
    prisma.order.create.mockResolvedValue({ id: 'order-1' });
    prisma.order.findUnique.mockResolvedValue({ id: 'order-1', items: [] });
    prisma.order.update.mockResolvedValue({});
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    global.fetch = savedFetch;
    jest.restoreAllMocks();
  });

  it('omits the fulfillment for local delivery and keeps the details in our order', async () => {
    const result = await createOrderAndGenerateCheckoutUrl({
      ...base,
      paymentMethod: 'SQUARE',
      fulfillment: {
        method: 'local_delivery',
        deliveryDate: '2026-12-21',
        deliveryTime: '10:00',
        deliveryAddress: address,
        deliveryInstructions: 'Ring the bell',
        deliveryFee: 15,
        deliveryZone: 'same_city',
      } as never,
    });

    expect(result.error).toBeNull();
    expect(result).toMatchObject({ success: true, checkoutUrl: 'https://square.test/pay' });
    expect(sentOrder()).not.toHaveProperty('fulfillments');
    expect(sentOrder().line_items).toHaveLength(2);

    const { data } = prisma.order.create.mock.calls[0][0];
    expect(data).toMatchObject({
      fulfillmentType: 'local_delivery',
      deliveryDate: '2026-12-21',
      deliveryTime: '10:00',
    });
    expect(JSON.parse(data.notes)).toMatchObject({
      deliveryAddress: { street: '1 Test St', postalCode: '94110' },
      deliveryInstructions: 'Ring the bell',
    });
  });

  it('still sends PICKUP for pickup orders', async () => {
    await createOrderAndGenerateCheckoutUrl({
      ...base,
      paymentMethod: 'SQUARE',
      fulfillment: pickup,
    });

    expect(sentOrder().fulfillments).toEqual([expect.objectContaining({ type: 'PICKUP' })]);
  });

  it('still sends SHIPMENT for nationwide orders', async () => {
    await createOrderAndGenerateCheckoutUrl({
      ...base,
      paymentMethod: 'SQUARE',
      fulfillment: {
        method: 'nationwide_shipping',
        shippingAddress: address,
        shippingMethod: 'usps_priority',
        shippingCarrier: 'USPS',
        shippingCost: 2113,
        rateId: 'rate-1',
      } as never,
    });

    expect(sentOrder().fulfillments).toEqual([expect.objectContaining({ type: 'SHIPMENT' })]);
  });

  it('alerts the store and adds no card fee for a cash order', async () => {
    const result = await createManualPaymentOrder({
      ...base,
      paymentMethod: 'CASH',
      fulfillment: pickup,
    });

    expect(result).toMatchObject({ success: true, orderId: 'order-1' });
    expect(sendNewOrderAlert).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    const { data } = prisma.order.create.mock.calls[0][0];
    expect(data.paymentMethod).toBe('CASH');
    expect(Number(data.total)).toBe(75);
    expect(Number(data.serviceFee)).toBe(0);
  });
});
