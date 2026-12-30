/**
 * DES-60 Phase 4: Order Creation Race Conditions Tests
 *
 * Tests concurrent order creation operations to ensure:
 * 1. Duplicate order prevention works correctly
 * 2. Request deduplication prevents double-submit
 * 3. Database constraints prevent duplicate records
 *
 * @project DES-60 Phase 4: Concurrent Operations & Race Conditions
 *
 * NOTE: These tests require a real PostgreSQL database.
 * They will be skipped if no database is available.
 */

import { checkForDuplicateOrder } from '@/lib/duplicate-order-prevention';
import { globalDeduplicator } from '@/lib/concurrency/request-deduplicator';
import { getTestPrismaClient } from '../utils/database-test-utils';
import { CartItem } from '@/types/cart';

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

// Use describe.skip if database is not available
const describeWithDb = isDatabaseAvailable() ? describe : describe.skip;

describeWithDb('Order Creation Race Conditions', () => {
  const testCartItems: CartItem[] = [
    {
      id: 'product-1',
      name: 'Alfajor',
      price: 4.5,
      quantity: 10,
      variantId: 'chocolate',
    },
    {
      id: 'product-2',
      name: 'Empanada',
      price: 5.0,
      quantity: 6,
    },
  ];

  const testCustomerInfo = {
    name: 'Test Customer',
    email: 'test@example.com',
    phone: '+1234567890',
    pickupTime: new Date(Date.now() + 86400000).toISOString(), // Tomorrow
  };

  beforeEach(async () => {
    if (skipIfNoDatabase()) return;

    // Clear any pending orders and deduplicator cache
    globalDeduplicator.clearAll();

    // Clean up test orders
    await getPrisma().order.deleteMany({
      where: {
        email: testCustomerInfo.email,
      },
    });

    jest.clearAllMocks();
  });

  afterAll(async () => {
    if (!isDatabaseAvailable()) return;

    // Clean up after all tests
    await getPrisma().order.deleteMany({
      where: {
        email: testCustomerInfo.email,
      },
    });
  });

  describe('Duplicate Order Detection', () => {
    it('should detect duplicate order with same items within 24 hours', async () => {
      // Create first order
      const order = await getPrisma().order.create({
        data: {
          status: 'PENDING',
          paymentStatus: 'PENDING',
          total: 75.0,
          userId: 'test-user-123',
          customerName: testCustomerInfo.name,
          email: testCustomerInfo.email,
          phone: testCustomerInfo.phone,
          pickupTime: new Date(testCustomerInfo.pickupTime),
          items: {
            create: testCartItems.map(item => ({
              productId: item.id,
              variantId: item.variantId,
              quantity: item.quantity,
              price: item.price,
            })),
          },
        },
        include: {
          items: true,
        },
      });

      // Check for duplicate
      const duplicateCheck = await checkForDuplicateOrder(
        'test-user-123',
        testCartItems,
        testCustomerInfo.email
      );

      expect(duplicateCheck.hasPendingOrder).toBe(true);
      expect(duplicateCheck.existingOrderId).toBe(order.id);
      expect(duplicateCheck.existingOrder).toBeDefined();
    });

    it('should not detect duplicate if items are different', async () => {
      // Create first order with different items
      await getPrisma().order.create({
        data: {
          status: 'PENDING',
          paymentStatus: 'PENDING',
          total: 25.0,
          userId: 'test-user-123',
          customerName: testCustomerInfo.name,
          email: testCustomerInfo.email,
          phone: testCustomerInfo.phone,
          pickupTime: new Date(testCustomerInfo.pickupTime),
          items: {
            create: [
              {
                productId: 'product-3',
                quantity: 5,
                price: 5.0,
              },
            ],
          },
        },
      });

      // Check with different cart items
      const duplicateCheck = await checkForDuplicateOrder(
        'test-user-123',
        testCartItems,
        testCustomerInfo.email
      );

      // Should NOT be detected as duplicate (different items)
      expect(duplicateCheck.hasPendingOrder).toBe(false);
    });

    it('should not detect duplicate for completed orders', async () => {
      // Create completed order
      await getPrisma().order.create({
        data: {
          status: 'COMPLETED',
          paymentStatus: 'PAID',
          total: 75.0,
          userId: 'test-user-123',
          customerName: testCustomerInfo.name,
          email: testCustomerInfo.email,
          phone: testCustomerInfo.phone,
          pickupTime: new Date(testCustomerInfo.pickupTime),
          items: {
            create: testCartItems.map(item => ({
              productId: item.id,
              variantId: item.variantId,
              quantity: item.quantity,
              price: item.price,
            })),
          },
        },
      });

      // Check for duplicate
      const duplicateCheck = await checkForDuplicateOrder(
        'test-user-123',
        testCartItems,
        testCustomerInfo.email
      );

      // Should NOT be detected (order is completed, not pending)
      expect(duplicateCheck.hasPendingOrder).toBe(false);
    });

    it('should not detect duplicate for old orders (>24 hours)', async () => {
      // Create old order (25 hours ago)
      const oldDate = new Date(Date.now() - 25 * 60 * 60 * 1000);

      await getPrisma().order.create({
        data: {
          status: 'PENDING',
          paymentStatus: 'PENDING',
          total: 75.0,
          userId: 'test-user-123',
          customerName: testCustomerInfo.name,
          email: testCustomerInfo.email,
          phone: testCustomerInfo.phone,
          pickupTime: new Date(testCustomerInfo.pickupTime),
          createdAt: oldDate,
          items: {
            create: testCartItems.map(item => ({
              productId: item.id,
              variantId: item.variantId,
              quantity: item.quantity,
              price: item.price,
            })),
          },
        },
      });

      // Check for duplicate
      const duplicateCheck = await checkForDuplicateOrder(
        'test-user-123',
        testCartItems,
        testCustomerInfo.email
      );

      // Should NOT be detected (order is too old)
      expect(duplicateCheck.hasPendingOrder).toBe(false);
    });
  });

  describe('Request Deduplication', () => {
    it('should cache in-flight requests and return same promise', async () => {
      const deduplicator = globalDeduplicator;
      let callCount = 0;

      const operation = async () => {
        callCount++;
        await new Promise(resolve => setTimeout(resolve, 100)); // Simulate delay
        return { orderId: 'test-order-123' };
      };

      // Make 5 concurrent calls with same key
      const results = await Promise.all(
        Array.from({ length: 5 }, () => deduplicator.deduplicate('test-order-key', operation))
      );

      // All should return the same result
      results.forEach(result => {
        expect(result.orderId).toBe('test-order-123');
      });

      // Operation should only be called once
      expect(callCount).toBe(1);
    });

    it('should allow retry after TTL expires', async () => {
      const deduplicator = globalDeduplicator;
      let callCount = 0;

      const operation = async () => {
        callCount++;
        return { orderId: `order-${callCount}` };
      };

      // First call
      const result1 = await deduplicator.deduplicate('test-key', operation);
      expect(result1.orderId).toBe('order-1');
      expect(callCount).toBe(1);

      // Wait for TTL to expire (5 seconds)
      await new Promise(resolve => setTimeout(resolve, 5100));

      // Second call should execute again
      const result2 = await deduplicator.deduplicate('test-key', operation);
      expect(result2.orderId).toBe('order-2');
      expect(callCount).toBe(2);
    });

    it('should clear cache on error to allow retry', async () => {
      const deduplicator = globalDeduplicator;
      let attempt = 0;

      const operation = async () => {
        attempt++;
        if (attempt === 1) {
          throw new Error('First attempt failed');
        }
        return { orderId: 'success' };
      };

      // First call fails
      await expect(deduplicator.deduplicate('error-test-key', operation)).rejects.toThrow(
        'First attempt failed'
      );

      // Second call should succeed (cache was cleared on error)
      const result = await deduplicator.deduplicate('error-test-key', operation);
      expect(result.orderId).toBe('success');
      expect(attempt).toBe(2);
    });
  });

  describe('Database Constraint Protection', () => {
    it('should prevent duplicate order items via unique constraint', async () => {
      // Create an order
      const order = await getPrisma().order.create({
        data: {
          status: 'PENDING',
          paymentStatus: 'PENDING',
          total: 50.0,
          userId: 'test-user-123',
          customerName: 'Test',
          email: testCustomerInfo.email,
          phone: testCustomerInfo.phone,
          pickupTime: new Date(),
        },
      });

      // Try to create duplicate order items (same product + variant in same order)
      const createDuplicateItem = async () => {
        return getPrisma().orderItem.create({
          data: {
            orderId: order.id,
            productId: 'product-1',
            variantId: 'chocolate',
            quantity: 5,
            price: 4.5,
          },
        });
      };

      // First creation should succeed
      await expect(createDuplicateItem()).resolves.toBeDefined();

      // Second creation with same product+variant should fail due to unique constraint
      await expect(createDuplicateItem()).rejects.toThrow();
    });

    it('should allow multiple order items with different variants', async () => {
      const order = await getPrisma().order.create({
        data: {
          status: 'PENDING',
          paymentStatus: 'PENDING',
          total: 100.0,
          userId: 'test-user-123',
          customerName: 'Test',
          email: testCustomerInfo.email,
          phone: testCustomerInfo.phone,
          pickupTime: new Date(),
        },
      });

      // Create items with different variants (should all succeed)
      const items = await Promise.all([
        getPrisma().orderItem.create({
          data: {
            orderId: order.id,
            productId: 'product-1',
            variantId: 'chocolate',
            quantity: 5,
            price: 4.5,
          },
        }),
        getPrisma().orderItem.create({
          data: {
            orderId: order.id,
            productId: 'product-1',
            variantId: 'vanilla',
            quantity: 3,
            price: 4.5,
          },
        }),
        getPrisma().orderItem.create({
          data: {
            orderId: order.id,
            productId: 'product-1',
            variantId: null, // No variant
            quantity: 2,
            price: 4.5,
          },
        }),
      ]);

      expect(items.length).toBe(3);
    });
  });
});
