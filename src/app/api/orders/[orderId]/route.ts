import { NextRequest, NextResponse } from 'next/server';
import { getOrderById } from '@/lib/order-lookup';
import { verifyAdminAccess } from '@/lib/auth/admin-guard';
import { logger } from '@/utils/logger';
import { createClient } from '@/utils/supabase/server';

/**
 * Retrieves order details by ID, for the order's owner or an admin
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      );
    }

    const { orderId } = await params;

    // Validate UUID format before processing
    const isValidUUID = (uuid: string): boolean => {
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      return uuidRegex.test(uuid);
    };

    if (!isValidUUID(orderId)) {
      logger.warn(`Invalid UUID format for orderId: ${orderId}`);
      return NextResponse.json(
        { success: false, error: 'Invalid order ID format' },
        { status: 400 }
      );
    }

    logger.info(`Fetching order details for order: ${orderId}`);

    const result = await getOrderById(orderId);

    // Runs before the not-found handling so every other customer gets the same response
    const isOwner = !!result && 'userId' in result && result.userId === user.id;
    if (!isOwner && !(await verifyAdminAccess()).authorized) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    // Handle the different return types from getOrderById
    if (!result) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    // Check if it's an error object
    if (typeof result === 'object' && 'success' in result && !result.success) {
      return NextResponse.json(
        { success: false, error: result.error || 'Order not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, order: result });
  } catch (error) {
    logger.error('Error retrieving order details:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to retrieve order details',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
