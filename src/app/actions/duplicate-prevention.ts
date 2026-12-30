'use server';

import {
  checkForDuplicateOrder,
  handleDuplicateOrderPrevention,
} from '@/lib/duplicate-order-prevention';
import { CartItem } from '@/types/cart';
import { createClient } from '@/utils/supabase/server';

export interface DuplicateCheckResult {
  success: boolean;
  hasDuplicate: boolean;
  existingOrder?: {
    id: string;
    total: number;
    createdAt: Date;
    paymentUrl?: string;
    paymentUrlExpiresAt?: Date;
    retryCount: number;
  };
  error?: string;
}

/**
 * Server action to check for duplicate orders before checkout.
 *
 * Signed in: checked by the session's user and email; the order details are returned.
 * Guest: only says whether a pending order may exist for that email, with no details, and
 * changes nothing.
 * @param cartItems - Items in the current cart
 * @param email - Customer email, used only for guests
 */
export async function checkForDuplicateOrders(
  cartItems: CartItem[],
  email?: string
): Promise<DuplicateCheckResult> {
  try {
    // Get current user if logged in
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const duplicateCheck = await handleDuplicateOrderPrevention(user.id, cartItems, user.email);

      return {
        success: true,
        hasDuplicate: duplicateCheck.hasPendingOrder,
        existingOrder: duplicateCheck.existingOrder,
      };
    }

    if (!email) {
      return {
        success: true,
        hasDuplicate: false,
      };
    }

    const guestCheck = await checkForDuplicateOrder(null, cartItems, email);

    return {
      success: true,
      hasDuplicate: guestCheck.hasPendingOrder,
    };
  } catch (error) {
    console.error('Error checking for duplicate orders:', error);
    return {
      success: false,
      hasDuplicate: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred',
    };
  }
}
