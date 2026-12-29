import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { DELETE, POST } from '@/app/api/admin/products/[id]/storefront-status/route';
import { prisma } from '@/lib/db-unified';
import { createClient } from '@/utils/supabase/server';
import { ensureUserProfile } from '@/middleware/profile-sync';
import { MANUAL_RULE_NAME, MANUAL_RULE_PRIORITY } from '@/lib/availability/manual-status';
import { RuleType } from '@/types/availability';

const tx = {
  $queryRaw: jest.fn(),
  availabilityRule: {
    findFirst: jest.fn(),
    update: jest.fn(),
    create: jest.fn(),
    count: jest.fn(),
    updateMany: jest.fn(),
    findMany: jest.fn(),
  },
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
  category: { name: 'ALFAJORES', slug: 'alfajores' },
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

function callDelete(id: string = PRODUCT_ID) {
  const request = new NextRequest(
    `http://localhost:3000/api/admin/products/${id}/storefront-status`,
    { method: 'DELETE' }
  );
  return DELETE(request, { params: Promise.resolve({ id }) });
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
  tx.$queryRaw.mockResolvedValue([{ id: PRODUCT_ID }]);
  tx.availabilityRule.count.mockResolvedValue(0);
  tx.availabilityRule.findFirst.mockResolvedValue(null);
  tx.availabilityRule.create.mockResolvedValue({ id: 'rule-new' });
  tx.availabilityRule.update.mockResolvedValue({ id: 'rule-1' });
  tx.availabilityRule.updateMany.mockResolvedValue({ count: 1 });
  // One open-ended scheduled rule under the manual one, so DELETE has dates to go back to.
  tx.availabilityRule.findMany.mockResolvedValue([
    { ruleType: RuleType.DATE_RANGE, endDate: null },
  ]);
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

    // Catering pages only check `active`, so a manual status would have no effect there.
    it.each(['CATERING', 'CATERING- APPETIZERS', 'catering-buffet'])(
      'returns 409 for a product in the %s category and writes nothing',
      async name => {
        findUnique.mockResolvedValue({ ...baseProduct, category: { name, slug: 'c' } });
        const res = await call({ status: 'hidden' });
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ reason: 'catering' });
        expect(transaction).not.toHaveBeenCalled();
      }
    );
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
      findUnique.mockResolvedValue({ ...baseProduct, category: { name: 'ALFAJORES', slug: null } });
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
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      expect(tx.availabilityRule.create).toHaveBeenCalledTimes(1);
      expect(tx.availabilityRule.update).not.toHaveBeenCalled();
    });
  });

  // With other rules the product flags belong to them: deleting the manual rule later must
  // bring back the original isAvailable (for example off-season = false).
  describe('when the product has other rules', () => {
    beforeEach(() => tx.availabilityRule.count.mockResolvedValue(1));

    it('counts only live rules other than the manual one', async () => {
      await call({ status: 'hidden' });
      expect(tx.availabilityRule.count).toHaveBeenCalledWith({
        where: { productId: PRODUCT_ID, deletedAt: null, NOT: { name: MANUAL_RULE_NAME } },
      });
    });

    it('on_sale writes visibility but keeps isAvailable', async () => {
      const res = await call({ status: 'on_sale' });
      expect(res.status).toBe(200);
      expect(tx.product.update).toHaveBeenCalledWith({
        where: { id: PRODUCT_ID },
        data: { visibility: 'PUBLIC' },
      });
    });

    it('hidden leaves the product row untouched', async () => {
      const res = await call({ status: 'hidden' });
      expect(res.status).toBe(200);
      expect(tx.product.update).not.toHaveBeenCalled();
      expect(tx.availabilityRule.create).toHaveBeenCalledTimes(1);
    });
  });

  // Two saves at once must not both miss the manual rule and create two.
  describe('concurrent saves', () => {
    const lockQuery = () => {
      const [strings, ...values] = tx.$queryRaw.mock.calls[0];
      return { sql: (strings as string[]).join('?'), values };
    };

    it('locks the product row before looking up the manual rule', async () => {
      await call({ status: 'show_only' });
      const { sql, values } = lockQuery();
      expect(sql).toMatch(/FROM products WHERE id = \?::uuid FOR UPDATE$/);
      expect(sql).not.toMatch(/NOWAIT|SKIP LOCKED/);
      expect(values).toEqual([PRODUCT_ID]);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.availabilityRule.findFirst.mock.invocationCallOrder[0]
      );
    });

    it('still locks when there is nothing to write on the product', async () => {
      tx.availabilityRule.count.mockResolvedValue(1);
      await call({ status: 'hidden' });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.product.update).not.toHaveBeenCalled();
    });
  });
});

describe('DELETE /api/admin/products/[id]/storefront-status', () => {
  describe('rejections', () => {
    it('returns 401 without a session and writes nothing', async () => {
      getUser.mockResolvedValue({ data: { user: null }, error: null });
      const res = await callDelete();
      expect(res.status).toBe(401);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('returns 403 for a CUSTOMER and writes nothing', async () => {
      (ensureUserProfile as jest.Mock).mockResolvedValue({
        success: true,
        profile: { id: ADMIN_ID, email: 'a@b.c', role: 'CUSTOMER' },
      });
      const res = await callDelete();
      expect(res.status).toBe(403);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('returns 400 when the id is not a UUID', async () => {
      const res = await callDelete('not-a-uuid');
      expect(res.status).toBe(400);
      expect(findUnique).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown product', async () => {
      findUnique.mockResolvedValue(null);
      const res = await callDelete();
      expect(res.status).toBe(404);
      expect(transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['archived', { isArchived: true }],
      ['inactive', { active: false }],
      ['ARCHIVED in Square', { itemState: 'ARCHIVED' }],
    ])('returns 409 for a %s product and writes nothing', async (_label, fields) => {
      findUnique.mockResolvedValue({ ...baseProduct, ...fields });
      const res = await callDelete();
      expect(res.status).toBe(409);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('returns 409 for a catering product and writes nothing', async () => {
      findUnique.mockResolvedValue({ ...baseProduct, category: { name: 'CATERING', slug: 'c' } });
      const res = await callDelete();
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ reason: 'catering' });
      expect(transaction).not.toHaveBeenCalled();
    });
  });

  describe('writes', () => {
    it('soft-deletes and disables the live manual rules of the product', async () => {
      const res = await callDelete();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, removed: 1 });
      expect(tx.availabilityRule.updateMany).toHaveBeenCalledWith({
        where: { productId: PRODUCT_ID, name: MANUAL_RULE_NAME, deletedAt: null },
        data: { deletedAt: expect.any(Date), enabled: false, updatedBy: ADMIN_ID },
      });
    });

    it('locks the product row before removing the manual rule', async () => {
      await callDelete();
      const [strings, ...values] = tx.$queryRaw.mock.calls[0];
      expect((strings as string[]).join('?')).toMatch(
        /FROM products WHERE id = \?::uuid FOR UPDATE$/
      );
      expect(values).toEqual([PRODUCT_ID]);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.availabilityRule.updateMany.mock.invocationCallOrder[0]
      );
    });

    // The product flags are left as they are, so the other rules decide again.
    it('leaves isAvailable and visibility untouched', async () => {
      const res = await callDelete();
      expect(res.status).toBe(200);
      expect(tx.product.update).not.toHaveBeenCalled();
      expect(tx.availabilityRule.create).not.toHaveBeenCalled();
      expect(tx.availabilityRule.update).not.toHaveBeenCalled();
    });

    // Current behavior: a PRIVATE product stays PRIVATE after the manual rule is removed.
    it('keeps a PRIVATE product PRIVATE', async () => {
      findUnique.mockResolvedValue({ ...baseProduct, visibility: 'PRIVATE' });
      const res = await callDelete();
      expect(res.status).toBe(200);
      expect(tx.availabilityRule.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.product.update).not.toHaveBeenCalled();
    });

    it('returns 200 when the product has no manual rule', async () => {
      tx.availabilityRule.updateMany.mockResolvedValue({ count: 0 });
      const res = await callDelete();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, removed: 0 });
      expect(tx.product.update).not.toHaveBeenCalled();
    });

    it('revalidates the same paths as a status change', async () => {
      await callDelete();
      const paths = (revalidatePath as jest.Mock).mock.calls.map(([path]) => path);
      expect(paths).toEqual([
        '/admin/products',
        '/products',
        '/products/pride-alfajores',
        '/products/category/alfajores',
      ]);
    });

    it('returns 500 when the write fails', async () => {
      transaction.mockRejectedValue(new Error('db down'));
      const res = await callDelete();
      expect(res.status).toBe(500);
      expect(revalidatePath).not.toHaveBeenCalled();
    });
  });

  // Without a rule that still has dates ahead, removing the manual status would hand the
  // product to its flags and could put it on sale without the admin deciding it.
  describe('scheduled dates under the manual status', () => {
    const END = new Date('2026-12-31T06:00:00.000Z');
    const DAY = 86_400_000;
    const dateRange = (startDate: Date | null, endDate: Date | null) => ({
      ruleType: RuleType.DATE_RANGE,
      startDate,
      endDate,
    });

    afterEach(() => jest.useRealTimers());

    const expectRefused = async (res: Response) => {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ success: false, reason: 'no_scheduled_dates' });
      expect(tx.availabilityRule.updateMany).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    };

    const expectRemoved = async (res: Response) => {
      expect(res.status).toBe(200);
      expect(tx.availabilityRule.updateMany).toHaveBeenCalledTimes(1);
    };

    it('returns 409 and keeps the manual rule when every other rule has ended', async () => {
      jest.useFakeTimers({ now: new Date(END.getTime() + DAY), advanceTimers: true });
      tx.availabilityRule.findMany.mockResolvedValue([dateRange(null, END)]);
      await expectRefused(await callDelete());
      expect(tx.availabilityRule.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            productId: PRODUCT_ID,
            deletedAt: null,
            enabled: true,
            NOT: { name: MANUAL_RULE_NAME },
          },
        })
      );
    });

    it('returns 409 when the product has no other enabled rule', async () => {
      tx.availabilityRule.findMany.mockResolvedValue([]);
      await expectRefused(await callDelete());
    });

    it('removes the manual rule when another rule is in effect', async () => {
      jest.useFakeTimers({ now: new Date(END.getTime() - DAY), advanceTimers: true });
      tx.availabilityRule.findMany.mockResolvedValue([
        dateRange(new Date(END.getTime() - 2 * DAY), END),
      ]);
      await expectRemoved(await callDelete());
    });

    it('removes the manual rule when another rule starts in the future', async () => {
      jest.useFakeTimers({ now: new Date(END.getTime() - 3 * DAY), advanceTimers: true });
      tx.availabilityRule.findMany.mockResolvedValue([
        dateRange(new Date(END.getTime() - 2 * DAY), END),
      ]);
      await expectRemoved(await callDelete());
    });

    it('removes the manual rule at the exact instant the other rule ends', async () => {
      jest.useFakeTimers({ now: END, advanceTimers: true });
      tx.availabilityRule.findMany.mockResolvedValue([dateRange(null, END)]);
      await expectRemoved(await callDelete());
    });

    it('returns 409 one millisecond after the other rule ends', async () => {
      jest.useFakeTimers({ now: new Date(END.getTime() + 1), advanceTimers: true });
      tx.availabilityRule.findMany.mockResolvedValue([dateRange(null, END)]);
      await expectRefused(await callDelete());
    });
  });
});
