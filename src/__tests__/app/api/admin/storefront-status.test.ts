import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { POST } from '@/app/api/admin/products/[id]/storefront-status/route';
import { prisma } from '@/lib/db-unified';
import { createClient } from '@/utils/supabase/server';
import { ensureUserProfile } from '@/middleware/profile-sync';
import { MANUAL_RULE_NAME, MANUAL_RULE_PRIORITY } from '@/lib/availability/manual-status';

const tx = {
  availabilityRule: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
  product: { update: jest.fn() },
};

jest.mock('@/lib/db-unified', () => ({
  prisma: {
    product: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
}));
// The node setup automocks @prisma/client, which drops the UserRole enum the guard reads.
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(),
  Prisma: {},
  UserRole: { CUSTOMER: 'CUSTOMER', ADMIN: 'ADMIN' },
}));
jest.mock('@/utils/supabase/server');
jest.mock('@/middleware/profile-sync', () => ({ ensureUserProfile: jest.fn() }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

const PRODUCT_ID = '550e8400-e29b-41d4-a716-446655440000';
const ADMIN_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const baseProduct = {
  id: PRODUCT_ID,
  slug: 'pride-alfajores',
  category: { slug: 'alfajores' },
  active: true,
  isArchived: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
};

const getUser = jest.fn();
const findUnique = prisma.product.findUnique as jest.Mock;
const transaction = prisma.$transaction as jest.Mock;

function call(body: unknown, id: string = PRODUCT_ID) {
  const request = new NextRequest(
    `http://localhost:3000/api/admin/products/${id}/storefront-status`,
    { method: 'POST', body: JSON.stringify(body) }
  );
  return POST(request, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  jest.clearAllMocks();
  (createClient as jest.Mock).mockResolvedValue({ auth: { getUser } });
  getUser.mockResolvedValue({ data: { user: { id: ADMIN_ID, email: 'a@b.c' } }, error: null });
  (ensureUserProfile as jest.Mock).mockResolvedValue({
    success: true,
    profile: { id: ADMIN_ID, email: 'a@b.c', role: 'ADMIN' },
  });
  findUnique.mockResolvedValue(baseProduct);
  transaction.mockImplementation(async (cb: (t: typeof tx) => unknown) => cb(tx));
  tx.availabilityRule.findFirst.mockResolvedValue(null);
  tx.availabilityRule.create.mockResolvedValue({ id: 'rule-new' });
  tx.availabilityRule.update.mockResolvedValue({ id: 'rule-1' });
  tx.product.update.mockResolvedValue({});
});

describe('POST /api/admin/products/[id]/storefront-status', () => {
  describe('rejections', () => {
    it('returns 401 without a session and writes nothing', async () => {
      getUser.mockResolvedValue({ data: { user: null }, error: null });
      const res = await call({ status: 'on_sale' });
      expect(res.status).toBe(401);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('returns 403 for a CUSTOMER and writes nothing', async () => {
      (ensureUserProfile as jest.Mock).mockResolvedValue({
        success: true,
        profile: { id: ADMIN_ID, email: 'a@b.c', role: 'CUSTOMER' },
      });
      const res = await call({ status: 'on_sale' });
      expect(res.status).toBe(403);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('returns 400 for an invalid body', async () => {
      const res = await call({ status: 'sold_out' });
      expect(res.status).toBe(400);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('returns 400 when the id is not a UUID', async () => {
      const res = await call({ status: 'on_sale' }, 'not-a-uuid');
      expect(res.status).toBe(400);
      expect(findUnique).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown product', async () => {
      findUnique.mockResolvedValue(null);
      const res = await call({ status: 'on_sale' });
      expect(res.status).toBe(404);
      expect(transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['archived', { isArchived: true }],
      ['inactive', { active: false }],
      ['ARCHIVED in Square', { itemState: 'ARCHIVED' }],
      ['PRIVATE and INACTIVE in Square', { visibility: 'PRIVATE', itemState: 'INACTIVE' }],
    ])('returns 409 for a %s product and writes nothing', async (_label, fields) => {
      findUnique.mockResolvedValue({ ...baseProduct, ...fields });
      const res = await call({ status: 'on_sale' });
      expect(res.status).toBe(409);
      expect(transaction).not.toHaveBeenCalled();
    });
  });

  describe('writes', () => {
    it.each([
      ['on_sale', 'available', true],
      ['show_only', 'view_only', true],
      ['hidden', 'hidden', false],
    ])('%s writes rule state %s and isAvailable %s', async (status, state, isAvailable) => {
      const res = await call({ status });
      expect(res.status).toBe(200);
      expect(tx.availabilityRule.create).toHaveBeenCalledWith({
        data: {
          productId: PRODUCT_ID,
          name: MANUAL_RULE_NAME,
          ruleType: 'date_range',
          state,
          enabled: true,
          priority: MANUAL_RULE_PRIORITY,
          startDate: null,
          endDate: null,
          createdBy: ADMIN_ID,
          updatedBy: ADMIN_ID,
        },
      });
      const productData = tx.product.update.mock.calls[0][0].data;
      expect(productData.isAvailable).toBe(isAvailable);
      if (status === 'hidden') {
        expect(productData).not.toHaveProperty('visibility');
      } else {
        expect(productData.visibility).toBe('PUBLIC');
      }
      expect(revalidatePath).toHaveBeenCalledWith('/products/pride-alfajores');
      expect(revalidatePath).toHaveBeenCalledWith('/products/category/alfajores');
    });

    it('skips the detail path when the product has no slug', async () => {
      findUnique.mockResolvedValue({ ...baseProduct, slug: null });
      const res = await call({ status: 'hidden' });
      expect(res.status).toBe(200);
      const paths = (revalidatePath as jest.Mock).mock.calls.map(([path]) => path);
      expect(paths).toEqual(['/admin/products', '/products', '/products/category/alfajores']);
    });

    it('skips the category path when the category has no slug', async () => {
      findUnique.mockResolvedValue({ ...baseProduct, category: { slug: null } });
      const res = await call({ status: 'hidden' });
      expect(res.status).toBe(200);
      const paths = (revalidatePath as jest.Mock).mock.calls.map(([path]) => path);
      expect(paths).toEqual(['/admin/products', '/products', '/products/pride-alfajores']);
    });

    it('sets a PRIVATE product to PUBLIC on on_sale', async () => {
      findUnique.mockResolvedValue({ ...baseProduct, visibility: 'PRIVATE' });
      const res = await call({ status: 'on_sale' });
      expect(res.status).toBe(200);
      expect(tx.product.update).toHaveBeenCalledWith({
        where: { id: PRODUCT_ID },
        data: { isAvailable: true, visibility: 'PUBLIC' },
      });
    });

    it('updates the existing manual rule instead of creating a second one', async () => {
      tx.availabilityRule.findFirst.mockResolvedValue({ id: 'rule-1' });
      const res = await call({ status: 'show_only' });
      expect(res.status).toBe(200);
      expect(tx.availabilityRule.create).not.toHaveBeenCalled();
      expect(tx.availabilityRule.update).toHaveBeenCalledWith({
        where: { id: 'rule-1' },
        data: expect.objectContaining({ state: 'view_only', updatedBy: ADMIN_ID }),
      });
    });

    it('ignores a soft-deleted manual rule and creates a new one', async () => {
      const res = await call({ status: 'hidden' });
      expect(res.status).toBe(200);
      expect(tx.availabilityRule.findFirst).toHaveBeenCalledWith({
        where: { productId: PRODUCT_ID, name: MANUAL_RULE_NAME, deletedAt: null },
        select: { id: true },
      });
      expect(tx.availabilityRule.create).toHaveBeenCalledTimes(1);
      expect(tx.availabilityRule.update).not.toHaveBeenCalled();
    });
  });
});
