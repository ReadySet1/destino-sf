/**
 * POST /api/admin/products/[id]/storefront-status
 * Sets the manual storefront status (on_sale, show_only, hidden) of one product.
 *
 * DELETE /api/admin/products/[id]/storefront-status
 * Removes that manual status, so the product's other rules and flags decide again.
 * Refused with 409 when no other enabled rule has dates ahead: the flags alone would decide,
 * which can put the product on sale without the admin choosing it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@/lib/db-unified';
import { verifyAdminAccess } from '@/lib/auth/admin-guard';
import { resolveStorefrontStatus } from '@/lib/availability/storefront-status';
import { RuleType } from '@/types/availability';
import {
  hasEnded,
  isCateringCategory,
  MANUAL_RULE_NAME,
  MANUAL_RULE_PRIORITY,
  MANUAL_STATUSES,
  MANUAL_STATUS_MAP,
} from '@/lib/availability/manual-status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string().uuid() });
const bodySchema = z.object({ status: z.enum(MANUAL_STATUSES) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(params);
  if (auth instanceof NextResponse) return auth;
  const { userId, productId } = auth;

  const parsedBody = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    return NextResponse.json(
      { success: false, error: 'Invalid body', details: parsedBody.error.flatten() },
      { status: 400 }
    );
  }
  const { status } = parsedBody.data;
  const effect = MANUAL_STATUS_MAP[status];

  try {
    const product = await findEditableProduct(productId);
    if (product instanceof NextResponse) return product;

    await prisma.$transaction(async tx => {
      // Explicit row lock: a concurrent save waits here instead of also missing the manual
      // rule. It cannot rely on the product update below, which is sometimes skipped.
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;

      const otherRules = await tx.availabilityRule.count({
        where: { productId, deletedAt: null, NOT: { name: MANUAL_RULE_NAME } },
      });

      const existing = await tx.availabilityRule.findFirst({
        where: { productId, name: MANUAL_RULE_NAME, deletedAt: null },
        // Oldest first, the same tie-break the storefront queries use.
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });

      const ruleData = {
        ruleType: RuleType.DATE_RANGE,
        state: effect.ruleState,
        enabled: true,
        priority: MANUAL_RULE_PRIORITY,
        // PR 3 will store the optional end date here; until then the rule is open-ended.
        startDate: null,
        endDate: null,
        updatedBy: userId,
      };

      if (existing) {
        await tx.availabilityRule.update({ where: { id: existing.id }, data: ruleData });
      } else {
        await tx.availabilityRule.create({
          data: { productId, name: MANUAL_RULE_NAME, ...ruleData, createdBy: userId },
        });
      }

      // With other rules, isAvailable stays theirs, so removing the manual rule restores it.
      const productData = {
        ...(otherRules === 0 && { isAvailable: effect.isAvailable }),
        ...(effect.visibility && { visibility: effect.visibility }),
      };
      if (Object.keys(productData).length > 0) {
        await tx.product.update({ where: { id: productId }, data: productData });
      }
    });

    revalidateProductPaths(product);

    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error('Failed to set storefront status', { productId, status, error });
    return NextResponse.json(
      { success: false, error: 'Failed to set storefront status' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authorize(params);
  if (auth instanceof NextResponse) return auth;
  const { userId, productId } = auth;

  try {
    const product = await findEditableProduct(productId);
    if (product instanceof NextResponse) return product;

    const removed = await prisma.$transaction(async tx => {
      // Same row lock as POST, so a concurrent save cannot recreate the rule mid-removal.
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;

      // Same test as coversOtherRules, which decides whether the admin offers this action.
      const otherRules = await tx.availabilityRule.findMany({
        where: { productId, deletedAt: null, enabled: true, NOT: { name: MANUAL_RULE_NAME } },
        select: { ruleType: true, endDate: true },
      });
      const now = new Date();
      if (!otherRules.some(rule => !hasEnded(rule, now))) return null;

      // Soft delete and disable: rule queries skip rows with deletedAt, and jobs that
      // select rules by `enabled` skip it too.
      // The product flags stay as they are, so the other rules decide again.
      const { count } = await tx.availabilityRule.updateMany({
        where: { productId, name: MANUAL_RULE_NAME, deletedAt: null },
        data: { deletedAt: new Date(), enabled: false, updatedBy: userId },
      });
      return count;
    });

    if (removed === null) {
      return NextResponse.json(
        {
          success: false,
          error: 'No scheduled dates to go back to',
          reason: 'no_scheduled_dates',
        },
        { status: 409 }
      );
    }

    revalidateProductPaths(product);

    return NextResponse.json({ success: true, removed });
  } catch (error) {
    console.error('Failed to remove the manual storefront status', { productId, error });
    return NextResponse.json(
      { success: false, error: 'Failed to remove the manual storefront status' },
      { status: 500 }
    );
  }
}

/** Admin session and a valid product id, or the error response to return. */
async function authorize(
  params: Promise<{ id: string }>
): Promise<NextResponse | { userId: string; productId: string }> {
  const adminCheck = await verifyAdminAccess();
  if (!adminCheck.authorized || !adminCheck.user) {
    return NextResponse.json(
      { success: false, error: adminCheck.error },
      { status: adminCheck.statusCode ?? 401 }
    );
  }

  const parsedParams = paramsSchema.safeParse(await params);
  if (!parsedParams.success) {
    return NextResponse.json({ success: false, error: 'Invalid product id' }, { status: 400 });
  }

  return { userId: adminCheck.user.id, productId: parsedParams.data.id };
}

/** The product when its manual status can be changed, or the error response to return. */
async function findEditableProduct(productId: string) {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      slug: true,
      category: { select: { name: true, slug: true } },
      active: true,
      isArchived: true,
      visibility: true,
      itemState: true,
    },
  });
  if (!product) {
    return NextResponse.json({ success: false, error: 'Product not found' }, { status: 404 });
  }

  const lock = resolveStorefrontStatus(product, []);
  if (lock.locked) {
    return NextResponse.json(
      { success: false, error: 'Product is locked by Square or archiving', reason: lock.reason },
      { status: 409 }
    );
  }

  // Catering pages only check `active`, so a manual status would have no effect there.
  if (isCateringCategory(product.category.name)) {
    return NextResponse.json(
      { success: false, error: 'Catering items are managed in Square', reason: 'catering' },
      { status: 409 }
    );
  }

  return product;
}

function revalidateProductPaths(product: {
  slug: string | null;
  category: { slug: string | null };
}) {
  revalidatePath('/admin/products');
  revalidatePath('/products');
  // Without a slug the id URL only redirects, so there is no cached page to refresh.
  if (product.slug) revalidatePath(`/products/${product.slug}`);
  if (product.category.slug) revalidatePath(`/products/category/${product.category.slug}`);
}
