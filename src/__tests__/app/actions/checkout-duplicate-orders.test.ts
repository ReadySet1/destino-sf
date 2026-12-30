/**
 * The duplicate order check before checkout.
 *
 * A signed-in customer is checked by their session, never by an email the browser sends. A guest
 * only learns whether a pending order may exist: no order details, and nothing is changed.
 */

const mockGetUser = jest.fn();
const mockHandle = jest.fn();
const mockCheck = jest.fn();
const mockCleanup = jest.fn();

jest.mock('@/utils/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: () => mockGetUser() } }),
}));
jest.mock('@/lib/duplicate-order-prevention', () => ({
  handleDuplicateOrderPrevention: (...args: unknown[]) => mockHandle(...args),
  checkForDuplicateOrder: (...args: unknown[]) => mockCheck(...args),
  cleanupOldPendingOrders: (...args: unknown[]) => mockCleanup(...args),
}));

import { checkForDuplicateOrders } from '@/app/actions/duplicate-prevention';
import type { CartItem } from '@/types/cart';

const items = [{ id: 'product-1', name: 'Alfajores', price: 15, quantity: 5 }] as CartItem[];

const existingOrder = {
  id: 'order-1',
  total: 75,
  createdAt: new Date('2026-12-28T10:00:00Z'),
  paymentUrl: 'https://pay.example/order-1',
  retryCount: 0,
};
const match = { hasPendingOrder: true, existingOrderId: 'order-1', existingOrder };

const signIn = (user: { id: string; email: string } | null) =>
  mockGetUser.mockResolvedValue({ data: { user } });

beforeEach(() => {
  jest.clearAllMocks();
  mockHandle.mockResolvedValue(match);
  mockCheck.mockResolvedValue(match);
});

describe('checkForDuplicateOrders', () => {
  describe('guest', () => {
    beforeEach(() => signIn(null));

    it('says a pending order may exist, without its details', async () => {
      const result = await checkForDuplicateOrders(items, 'customer@example.com');

      expect(result).toStrictEqual({ success: true, hasDuplicate: true });
    });

    it('only reads, and never cancels old orders', async () => {
      await checkForDuplicateOrders(items, 'customer@example.com');

      expect(mockCheck).toHaveBeenCalledWith(null, items, 'customer@example.com');
      expect(mockHandle).not.toHaveBeenCalled();
      expect(mockCleanup).not.toHaveBeenCalled();
    });

    it('checks nothing without an email', async () => {
      const result = await checkForDuplicateOrders(items);

      expect(result).toStrictEqual({ success: true, hasDuplicate: false });
      expect(mockCheck).not.toHaveBeenCalled();
      expect(mockHandle).not.toHaveBeenCalled();
    });
  });

  describe('signed in', () => {
    beforeEach(() => signIn({ id: 'user-1', email: 'user@example.com' }));

    it('uses the session email, not the one sent by the browser', async () => {
      const result = await checkForDuplicateOrders(items, 'other@example.com');

      expect(mockHandle).toHaveBeenCalledWith('user-1', items, 'user@example.com');
      expect(result).toStrictEqual({ success: true, hasDuplicate: true, existingOrder });
    });
  });
});
