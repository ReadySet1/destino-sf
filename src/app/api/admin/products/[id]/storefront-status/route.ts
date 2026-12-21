/**
 * POST /api/admin/products/[id]/storefront-status
 * Sets the manual storefront status (on_sale, show_only, hidden) of one product.
 */

import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@/lib/db-unified';
import { verifyAdminAccess } from '@/lib/auth/admin-guard';
import { resolveStorefrontStatus } from '@/lib/availability/storefront-status';
import { RuleType } from '@/types/availability';
import {
  MANUAL_RULE_NAME,
  MANUAL_RULE_PRIORITY,
  MANUAL_STATUSES,
  MANUAL_STATUS_MAP,
} from '@/lib/availability/manual-status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string().uuid() });
const bodySchema = z.object({ status: z.enum(MANUAL_STATUSES) });

// Same rule as isCateringCategory in src/lib/square/sync.ts, without importing the Square client.
function isCateringCategory(name: string): boolean {
  const normalized = name.trim().toUpperCase();
  return normalized === 'CATERING' || normalized.startsWith('CATERING-');
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const adminCheck = await verifyAdminAccess();
  if (!adminCheck.authorized || !adminCheck.user) {
    return NextResponse.json(
      { success: false, error: adminCheck.error },
      { status: adminCheck.statusCode ?? 401 }
    );
  }
  const userId = adminCheck.user.id;

  const parsedParams = paramsSchema.safeParse(await params);
  if (!parsedParams.success) {
    return NextResponse.json({ success: false, error: 'Invalid product id' }, { status: 400 });
  }
  const productId = parsedParams.data.id;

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

    revalidatePath('/admin/products');
    revalidatePath('/products');
    // Without a slug the id URL only redirects, so there is no cached page to refresh.
    if (product.slug) revalidatePath(`/products/${product.slug}`);
    if (product.category.slug) revalidatePath(`/products/category/${product.category.slug}`);

    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error('Failed to set storefront status', { productId, status, error });
    return NextResponse.json(
      { success: false, error: 'Failed to set storefront status' },
      { status: 500 }
    );
  }
}
