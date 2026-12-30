import { prisma } from '@/lib/db';

/**
 * Retrieves comprehensive order details by ID for display purposes.
 *
 * No access check here: callers decide who may see the order
 * (see `src/app/api/orders/[orderId]/route.ts`, owner or admin only).
 */
export async function getOrderById(orderId: string) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: {
          include: {
            product: true,
            variant: true,
          },
        },
      },
    });

    if (!order) {
      return null;
    }

    // Construct the response object with proper decimal conversion
    const responseOrder = {
      id: order.id,
      status: order.status,
      customerName: order.customerName,
      customerEmail: order.email,
      customerPhone: order.phone,
      fulfillmentMethod: order.fulfillmentType,
      subtotal: { toNumber: () => Number(order.total) },
      taxAmount: { toNumber: () => Number(order.taxAmount) },
      total: { toNumber: () => Number(order.total) },
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      userId: order.userId,
      items: order.items.map(item => ({
        id: item.id,
        quantity: item.quantity,
        price: { toNumber: () => Number(item.price) },
        product: { name: item.product.name },
        variant: item.variant ? { name: item.variant.name } : null,
      })),
    };

    return responseOrder;
  } catch (error) {
    console.error('Error retrieving order:', error);
    const message = error instanceof Error ? error.message : 'Failed to retrieve order';
    return { success: false, error: message };
  }
}
