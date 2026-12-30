/**
 * Catering checkout takes the customer from the session and the delivery fee from the delivery
 * zones, never from the browser. Orders are not rejected by zone or minimum.
 *
 * `@/lib/delivery-zones` is not mocked: only the zone rows are, so the real resolver runs and the
 * order path can be compared with what the checkout page's validator returns.
 */

import Decimal from 'decimal.js';

const mockGetCurrentUser = jest.fn();
const mockFindFirst = jest.fn();
const mockCreate = jest.fn();
const mockFindZones = jest.fn();
const mockCreateCheckoutLink = jest.fn();
const mockSyncProfile = jest.fn();
const mockFindProfile = jest.fn();

// The shared mock has no enums, and the action compares against PaymentMethod
jest.mock('@prisma/client', () => jest.requireActual('@prisma/client'));

jest.mock('@/lib/auth', () => ({ getCurrentUser: () => mockGetCurrentUser() }));
jest.mock('@/lib/db-unified', () => ({
  prisma: {
    cateringOrder: {
      findFirst: (...args: unknown[]) => mockFindFirst(...args),
      create: (...args: unknown[]) => mockCreate(...args),
    },
    profile: { findUnique: (...args: unknown[]) => mockFindProfile(...args) },
  },
  withRetry: (operation: () => unknown) => operation(),
  ensureConnection: jest.fn(),
  warmConnection: jest.fn(),
  withServerComponentDb: (operation: () => unknown) => operation(),
}));
jest.mock('@/lib/db', () => ({
  prisma: { cateringDeliveryZone: { findMany: (...args: unknown[]) => mockFindZones(...args) } },
}));
jest.mock('@/lib/square/checkout-links', () => ({
  ...jest.requireActual('@/lib/square/checkout-links'),
  createCheckoutLink: (...args: unknown[]) => mockCreateCheckoutLink(...args),
}));
jest.mock('@/lib/store-settings', () => ({
  isStoreOpen: async () => true,
  getTaxRate: async () => 0.0825,
}));
jest.mock('@/lib/email', () => ({ sendCateringOrderNotification: jest.fn(async () => undefined) }));
jest.mock('@/lib/profile-sync', () => ({
  syncCustomerToProfile: (...args: unknown[]) => mockSyncProfile(...args),
}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

import { PaymentMethod } from '@prisma/client';
import { clearDeliveryZonesCache } from '@/lib/delivery-zones';
import {
  createCateringOrderAndProcessPayment,
  validateCateringOrderWithDeliveryZone,
} from '@/actions/catering';

type OrderInput = Parameters<typeof createCateringOrderAndProcessPayment>[0];

// Shaped like `catering_delivery_zones` rows: lowercase zone, Decimal money
const zoneRow = (zone: string, fee: string, postalCode: string, city: string) => ({
  id: zone,
  zone,
  name: zone,
  minimumAmount: new Decimal('400.00'),
  deliveryFee: new Decimal(fee),
  postalCodes: [postalCode],
  cities: [city],
  active: true,
  displayOrder: 0,
});
const ZONES = [
  zoneRow('east_bay', '75.00', '94612', 'Oakland'),
  zoneRow('marin_county', '65.00', '94901', 'San Rafael'),
];

const address = (city: string, postalCode: string) => ({
  street: '1 Main St',
  city,
  state: 'CA',
  postalCode,
  deliveryDate: '2027-01-15',
  deliveryTime: '10:00 AM',
});

const item = (pricePerUnit: number, quantity: number) => ({
  itemType: 'item',
  itemId: null,
  packageId: null,
  name: 'Empanadas',
  quantity,
  pricePerUnit,
  totalPrice: pricePerUnit * quantity,
  notes: null,
});

// Includes fields a browser can still send; the server must ignore them
const placeOrder = (input: Record<string, unknown>) =>
  createCateringOrderAndProcessPayment({
    name: 'Guest Customer',
    email: 'guest@example.com',
    phone: '4155550100',
    eventDate: '2027-01-15T18:00:00.000Z',
    numberOfPeople: 1,
    packageType: 'A_LA_CARTE',
    totalAmount: 500,
    paymentMethod: PaymentMethod.SQUARE,
    items: [item(100, 5)],
    idempotencyKey: `key-${Math.random()}`,
    ...input,
  } as unknown as OrderInput);

const saved = () => mockCreate.mock.calls[0][0].data;

beforeEach(() => {
  jest.clearAllMocks();
  clearDeliveryZonesCache();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});

  mockGetCurrentUser.mockResolvedValue(null);
  mockFindFirst.mockResolvedValue(null);
  // Like Prisma: a nested connect to a profile that does not exist fails the create
  mockFindProfile.mockResolvedValue(null);
  mockCreate.mockImplementation(async ({ data }) => {
    const id = data.customer?.connect?.id;
    if (id && !(await mockFindProfile({ where: { id } }))) {
      throw new Error("No 'Profile' record was found for a nested connect");
    }
    return { id: data.id };
  });
  mockFindZones.mockResolvedValue(ZONES);
  mockSyncProfile.mockResolvedValue(undefined);
  mockCreateCheckoutLink.mockResolvedValue({
    checkoutUrl: 'https://square.test/checkout',
    checkoutId: 'checkout-1',
    orderId: 'square-order-1',
  });
});

afterEach(() => jest.restoreAllMocks());

describe('catering checkout server inputs', () => {
  it('saves the same zone and fee the checkout page validator returns', async () => {
    const validation = await validateCateringOrderWithDeliveryZone(
      { city: 'Oakland', postalCode: '94612' },
      500
    );

    const result = await placeOrder({
      deliveryAddress: address('Oakland', '94612'),
      deliveryZone: 'UNKNOWN',
      deliveryFee: 0,
    });

    expect(result.success).toBe(true);
    expect(saved().deliveryZone).toStrictEqual(validation.deliveryZone);
    expect(saved().deliveryFee).toStrictEqual(validation.deliveryFee);
    expect(saved().deliveryZone).toBe('EAST_BAY');
    expect(saved().deliveryFee).toBe(75);
  });

  describe('customer', () => {
    it('saves a guest order without a customer, whatever the browser sends', async () => {
      const result = await placeOrder({
        paymentMethod: PaymentMethod.CASH,
        customerId: 'other-user',
      });

      expect(result.success).toBe(true);
      expect(saved()).not.toHaveProperty('customer');
      expect(mockSyncProfile).toHaveBeenCalledWith(null, expect.any(Object));
    });

    it('links the order, duplicate check and profile sync to the session user', async () => {
      mockGetCurrentUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });
      mockFindProfile.mockImplementation(async ({ where }) =>
        where.id === 'user-1' ? { id: 'user-1' } : null
      );

      const result = await placeOrder({
        paymentMethod: PaymentMethod.CASH,
        customerId: 'other-user',
      });

      expect(result.success).toBe(true);
      expect(saved().customer).toEqual({ connect: { id: 'user-1' } });
      const customerFilters = mockFindFirst.mock.calls
        .map(([query]) => query.where.customer)
        .filter(Boolean);
      expect(customerFilters).toEqual([{ id: 'user-1' }]);
      expect(mockSyncProfile).toHaveBeenCalledWith('user-1', expect.any(Object));
    });

    it('places a guest order for a signed-in user with no profile row', async () => {
      mockGetCurrentUser.mockResolvedValue({ id: 'user-2', email: 'new@example.com' });

      const result = await placeOrder({ paymentMethod: PaymentMethod.CASH });

      expect(result.success).toBe(true);
      expect(saved()).not.toHaveProperty('customer');
      const customerFilters = mockFindFirst.mock.calls
        .map(([query]) => query.where.customer)
        .filter(Boolean);
      expect(customerFilters).toEqual([]);
      expect(mockSyncProfile).toHaveBeenCalledWith(null, expect.any(Object));
    });

    it('places a guest order when the profile lookup fails', async () => {
      mockGetCurrentUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });
      mockFindProfile.mockRejectedValueOnce(new Error('connection reset'));

      const result = await placeOrder({ paymentMethod: PaymentMethod.CASH });

      expect(result.success).toBe(true);
      expect(saved()).not.toHaveProperty('customer');
    });

    it('places a guest order when the session cannot be read', async () => {
      mockGetCurrentUser.mockRejectedValue(new Error('cookies unavailable'));

      const result = await placeOrder({ paymentMethod: PaymentMethod.CASH });

      expect(result.success).toBe(true);
      expect(saved()).not.toHaveProperty('customer');
    });
  });

  describe('delivery fee', () => {
    it('charges the zone fee on a card order, in Square and in the total', async () => {
      const result = await placeOrder({
        deliveryAddress: address('Oakland', '94612'),
        deliveryZone: 'UNKNOWN',
        deliveryFee: 0,
      });

      expect(result.checkoutUrl).toBe('https://square.test/checkout');
      expect(saved().deliveryFee).toBe(75);
      expect(saved().deliveryZone).toBe('EAST_BAY');

      const { lineItems } = mockCreateCheckoutLink.mock.calls[0][0];
      expect(lineItems).toContainEqual({
        name: 'Delivery Fee',
        quantity: '1',
        basePriceMoney: { amount: 7500, currency: 'USD' },
      });
      // 500 items + 75 delivery, 8.25% tax on both, 3.5% convenience fee
      const tax = new Decimal(500)
        .times(0.0825)
        .toDecimalPlaces(2)
        .plus(new Decimal(75).times(0.0825));
      const beforeFee = new Decimal(575).plus(tax);
      const total = beforeFee.plus(beforeFee.times(0.035).toDecimalPlaces(2)).toDecimalPlaces(2);
      expect(saved().totalAmount).toBe(total.toNumber());
    });

    it('charges the zone fee on a cash order with a delivery address', async () => {
      const result = await placeOrder({
        paymentMethod: PaymentMethod.CASH,
        deliveryAddress: address('San Rafael', '94901'),
        deliveryFee: 0,
      });

      expect(result.success).toBe(true);
      expect(saved().deliveryFee).toBe(65);
      expect(saved().deliveryZone).toBe('MARIN_COUNTY');
      expect(saved().metadata.serviceFee).toBe(0);
      expect(mockCreateCheckoutLink).not.toHaveBeenCalled();
    });

    it('saves an unknown zone with no fee when no zone matches, and still places the order', async () => {
      const result = await placeOrder({
        deliveryAddress: address('Sacramento', '95814'),
        deliveryZone: 'EAST_BAY',
        deliveryFee: 50,
      });

      expect(result.success).toBe(true);
      expect(saved().deliveryZone).toBe('UNKNOWN');
      expect(saved().deliveryFee).toBe(0);
      expect(mockCreateCheckoutLink).toHaveBeenCalledTimes(1);
    });

    it('asks the customer to try again when the zone lookup fails, and places no order', async () => {
      mockFindZones.mockRejectedValue(new Error('connection lost'));

      const result = await placeOrder({
        deliveryAddress: address('Oakland', '94612'),
        deliveryFee: 75,
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/try again/i);
      expect(mockCreate).not.toHaveBeenCalled();
      expect(mockCreateCheckoutLink).not.toHaveBeenCalled();
    });

    it('asks the customer to try again when there are no active zones', async () => {
      mockFindZones.mockResolvedValue([]);

      const result = await placeOrder({ deliveryAddress: address('Oakland', '94612') });

      expect(result.success).toBe(false);
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it('still places a pickup order when the zone lookup fails', async () => {
      mockFindZones.mockRejectedValue(new Error('connection lost'));

      const result = await placeOrder({});

      expect(result.success).toBe(true);
      expect(mockCreate).toHaveBeenCalledTimes(1);
    });

    it('does not reject an order below the zone minimum', async () => {
      const result = await placeOrder({
        items: [item(100, 1)],
        totalAmount: 100,
        deliveryAddress: address('Oakland', '94612'),
        deliveryFee: 0,
      });

      expect(result.success).toBe(true);
      expect(saved().deliveryFee).toBe(75);
    });

    it('charges no delivery fee for pickup', async () => {
      await placeOrder({
        paymentMethod: PaymentMethod.CASH,
        deliveryFee: 50,
        deliveryZone: 'EAST_BAY',
      });

      // Pickup orders store no fee and no zone, as they do today
      expect(saved().deliveryFee).toBeUndefined();
      expect(saved().deliveryZone).toBeUndefined();
      expect(saved().metadata.taxAmount).toBe(41.25);
      expect(mockFindZones).not.toHaveBeenCalled();
    });
  });
});
