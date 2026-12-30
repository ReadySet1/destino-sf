/**
 * DES-60 Phase 4: Checkout Flow Concurrency Integration Test
 *
 * Tests concurrent payments via /api/checkout/payment:
 * 1. Create pending orders in the database
 * 2. Process payments for all of them at the same time
 * 3. Verify every order is paid and processing
 *
 * @project DES-60 Phase 4: Concurrent Operations & Race Conditions
 *
 * NOTE: These tests require a real PostgreSQL database.
 * They will be skipped if no database is available.
 */

import { NextRequest } from 'next/server';
import { POST as paymentHandler } from '@/app/api/checkout/payment/route';
import { getTestPrismaClient } from '../utils/database-test-utils';

// Extend global type for database availability check
declare global {
  // eslint-disable-next-line no-var
  var __DATABASE_AVAILABLE__: (() => boolean) | undefined;
}

// Check if database is available (set by jest.setup.integration.js)
const isDatabaseAvailable = (): boolean => {
  return typeof global.__DATABASE_AVAILABLE__ === 'function' && global.__DATABASE_AVAILABLE__();
};

// Skip helper for tests that require database
const skipIfNoDatabase = () => {
  if (!isDatabaseAvailable()) {
    console.log('⚠️ Skipping test: Database not available');
    return true;
  }
  return false;
};

// Helper to get prisma client - calls getTestPrismaClient() each time
// This ensures we get the properly initialized client after beforeAll runs
const getPrisma = () => getTestPrismaClient();

// Mock Square services
const mockCreatePayment = jest.fn();

jest.mock('@/lib/square/orders', () => ({
  createPayment: (...args: any[]) => mockCreatePayment(...args),
}));

// Mock rate limiting
jest.mock('@/middleware/rate-limit', () => ({
  applyStrictRateLimit: jest.fn().mockResolvedValue(null),
}));

// Mock validation middleware
jest.mock('@/middleware/api-validator', () => ({
  withValidation: (handler: any) => handler,
}));

// Use describe.skip if database is not available
const describeWithDb = isDatabaseAvailable() ? describe : describe.skip;

describeWithDb('Checkout Flow Concurrency Integration Test', () => {
  const testCustomerInfo = {
    name: 'Concurrent Test User',
    email: 'concurrent-flow@example.com',
    phone: '+1555123456',
    pickupTime: new Date(Date.now() + 86400000).toISOString(),
  };

  beforeEach(async () => {
    if (skipIfNoDatabase()) return;

    jest.clearAllMocks();

    // Reset mocks to success
    mockCreatePayment.mockImplementation(async (sourceId, orderId, amount) => ({
      id: `payment-${Date.now()}-${Math.random()}`,
      status: 'COMPLETED',
      orderId,
      amount,
    }));

    // Clean up test data
    await getPrisma().order.deleteMany({
      where: {
        email: testCustomerInfo.email,
      },
    });
  });

  afterEach(async () => {
    if (!isDatabaseAvailable()) return;

    // Clean up after each test
    await getPrisma().order.deleteMany({
      where: {
        email: testCustomerInfo.email,
      },
    });
  });

  afterAll(async () => {
    // Database disconnection handled by jest.setup.integration.js
  });

  describe('Multiple Concurrent Users', () => {
    it('should handle 10 concurrent users paying for their orders', async () => {
      // First, create 10 orders
      const users = Array.from({ length: 10 }, (_, i) => ({
        customerInfo: {
          ...testCustomerInfo,
          email: `payment-user-${i}@example.com`,
          name: `Payment User ${i}`,
        },
        items: [
          {
            id: 'product-empanada',
            name: 'Empanada',
            price: 5.0,
            quantity: 5,
          },
        ],
      }));

      const orders = await Promise.all(
        users.map(user =>
          getPrisma().order.create({
            data: {
              status: 'PENDING',
              paymentStatus: 'PENDING',
              total: 25.0,
              squareOrderId: `square-${Date.now()}-${Math.random()}`,
              customerName: user.customerInfo.name,
              email: user.customerInfo.email,
              phone: user.customerInfo.phone,
              pickupTime: new Date(user.customerInfo.pickupTime),
              version: 1,
            },
          })
        )
      );

      // All users pay concurrently
      const paymentRequests = orders.map(
        order =>
          new NextRequest('http://localhost:3000/api/checkout/payment', {
            method: 'POST',
            body: JSON.stringify({
              sourceId: 'card-token-test',
              orderId: order.id,
              amount: 2500, // $25.00
            }),
          })
      );

      const startTime = Date.now();
      const responses = await Promise.all(paymentRequests.map(req => paymentHandler(req)));
      const duration = Date.now() - startTime;

      // All should succeed
      const successCount = responses.filter(r => r.status === 200).length;
      expect(successCount).toBe(10);

      // Should complete in reasonable time
      expect(duration).toBeLessThan(10000);

      // Verify all payments were processed
      expect(mockCreatePayment).toHaveBeenCalledTimes(10);

      // Verify all orders were updated
      const updatedOrders = await getPrisma().order.findMany({
        where: { id: { in: orders.map(o => o.id) } },
      });

      updatedOrders.forEach(order => {
        expect(order.paymentStatus).toBe('PAID');
        expect(order.status).toBe('PROCESSING');
      });

      // Clean up
      await getPrisma().order.deleteMany({
        where: {
          email: { startsWith: 'payment-user-', endsWith: '@example.com' },
        },
      });
    });
  });
});
