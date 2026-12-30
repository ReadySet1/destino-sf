/**
 * GET /api/orders/[orderId] serves the signed-in owner of the order and admins.
 */

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/orders/[orderId]/route';

const mockGetUser = jest.fn();
const mockEnsureUserProfile = jest.fn();
const mockGetOrderById = jest.fn();

jest.mock('@/utils/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: () => mockGetUser() } }),
}));
// The real admin guard runs; only the role enum and the profile it reads are mocked.
jest.mock('@prisma/client', () => ({ UserRole: { ADMIN: 'ADMIN', CUSTOMER: 'CUSTOMER' } }));
jest.mock('@/middleware/profile-sync', () => ({
  ensureUserProfile: (...args: unknown[]) => mockEnsureUserProfile(...args),
}));
jest.mock('@/lib/order-lookup', () => ({
  getOrderById: (...args: unknown[]) => mockGetOrderById(...args),
}));
jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OWNER_ID = '550e8400-e29b-41d4-a716-446655440001';
const OTHER_ID = '550e8400-e29b-41d4-a716-446655440002';

const order = {
  id: ORDER_ID,
  userId: OWNER_ID as string | null,
  customerName: 'Test Customer',
  customerEmail: 'customer@example.com',
  items: [],
};

const signIn = (id: string, role = 'CUSTOMER') => {
  mockGetUser.mockResolvedValue({ data: { user: { id, email: 'user@example.com' } }, error: null });
  mockEnsureUserProfile.mockResolvedValue({
    success: true,
    profile: { id, email: 'user@example.com', role, name: null },
  });
};

const lookup = async (orderId = ORDER_ID) => {
  const response = await GET(new NextRequest(`http://localhost:3000/api/orders/${orderId}`), {
    params: Promise.resolve({ orderId }),
  });
  return { status: response.status, body: await response.json() };
};

const NOT_FOUND = { status: 404, body: { success: false, error: 'Order not found' } };

describe('GET /api/orders/[orderId]', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetOrderById.mockResolvedValue(order);
  });

  it('returns 401 without a session and does not read the order', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    const result = await lookup();

    expect(result).toEqual({
      status: 401,
      body: { success: false, error: 'Authentication required' },
    });
    expect(mockGetOrderById).not.toHaveBeenCalled();
  });

  it('returns the order to its owner', async () => {
    signIn(OWNER_ID);

    expect(await lookup()).toEqual({ status: 200, body: { success: true, order } });
  });

  it('returns the order to an admin', async () => {
    signIn(OTHER_ID, 'ADMIN');

    expect(await lookup()).toEqual({ status: 200, body: { success: true, order } });
  });

  it('gives another customer the same response as an unknown id', async () => {
    signIn(OTHER_ID);
    const existing = await lookup();

    mockGetOrderById.mockResolvedValue(null);
    const unknown = await lookup();

    expect(existing).toEqual(NOT_FOUND);
    expect(unknown).toEqual(NOT_FOUND);
  });

  it('returns 404 to a customer for an order without an account', async () => {
    signIn(OTHER_ID);
    mockGetOrderById.mockResolvedValue({ ...order, userId: null });

    expect(await lookup()).toEqual(NOT_FOUND);
  });

  it('returns 404 to an admin for an unknown id', async () => {
    signIn(OTHER_ID, 'ADMIN');
    mockGetOrderById.mockResolvedValue(null);

    expect(await lookup()).toEqual(NOT_FOUND);
  });

  it('keeps lookup error details out of the customer response', async () => {
    signIn(OWNER_ID);
    mockGetOrderById.mockResolvedValue({ success: false, error: 'internal detail' });

    expect(await lookup()).toEqual(NOT_FOUND);
  });

  it('returns 400 for a malformed id', async () => {
    signIn(OWNER_ID);

    expect((await lookup('not-a-uuid')).status).toBe(400);
    expect(mockGetOrderById).not.toHaveBeenCalled();
  });
});
