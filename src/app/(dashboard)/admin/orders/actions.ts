'use server';

import * as labels from '@/app/actions/labels';
import { verifyAdminAccess } from '@/lib/auth/admin-guard';
import type { ShippingLabelResponse } from '@/types/shippo';

/**
 * Shipping label actions for the admin order screen. The work lives in `@/app/actions/labels`,
 * which checkout and webhooks call directly.
 */
export async function purchaseShippingLabel(
  orderId: string,
  shippoRateId: string
): Promise<ShippingLabelResponse> {
  const auth = await verifyAdminAccess();
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  return labels.purchaseShippingLabel(orderId, shippoRateId);
}

export async function refreshAndRetryLabel(orderId: string): Promise<ShippingLabelResponse> {
  const auth = await verifyAdminAccess();
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  return labels.refreshAndRetryLabel(orderId);
}

export async function forceRetryLabelPurchase(
  orderId: string,
  shippoRateId: string
): Promise<ShippingLabelResponse> {
  const auth = await verifyAdminAccess();
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  return labels.forceRetryLabelPurchase(orderId, shippoRateId);
}

export async function releaseLabelLock(
  orderId: string
): Promise<{ success: boolean; message: string }> {
  const auth = await verifyAdminAccess();
  if (!auth.authorized) {
    return { success: false, message: auth.error ?? 'Admin access required' };
  }

  return labels.releaseLabelLock(orderId);
}
