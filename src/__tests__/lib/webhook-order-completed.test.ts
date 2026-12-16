/**
 * @jest-environment node
 */
const prisma = { order: { findUnique: jest.fn(), update: jest.fn() } };
const sendOrderStatusChangeAlert = jest.fn();

jest.mock('@/lib/db-unified', () => ({
  prisma,
  withRetry: (operation: () => Promise<unknown>) => operation(),
}));
jest.mock('@/lib/db-utils', () => ({ safeQuery: jest.fn(), safeTransaction: jest.fn() }));
jest.mock('@/lib/alerts', () => ({
  AlertService: jest.fn(() => ({ sendOrderStatusChangeAlert })),
}));
jest.mock('@/lib/error-monitoring', () => ({ errorMonitor: {} }));
jest.mock('@/app/actions/labels', () => ({ purchaseShippingLabel: jest.fn() }));
jest.mock('@/lib/email', () => ({ sendOrderConfirmationEmail: jest.fn() }));

import { handleOrderUpdated } from '@/lib/webhook-handlers';

const orderUpdated = (state: string) => ({
  merchant_id: 'merchant',
  type: 'order.updated',
  event_id: 'event-1',
  created_at: '2026-12-21T18:00:00Z',
  data: { type: 'order', id: 'sq-1', object: { order_updated: { state } } },
});

describe('handleOrderUpdated', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    prisma.order.update.mockResolvedValue({});
  });

  afterEach(() => jest.restoreAllMocks());

  const existing = (fulfillmentType: string) =>
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      status: 'PROCESSING',
      fulfillmentType,
      items: [],
    });

  it('does not complete a local delivery when Square closes the paid order', async () => {
    existing('local_delivery');

    await handleOrderUpdated(orderUpdated('COMPLETED'));

    expect(prisma.order.update).toHaveBeenCalledTimes(1);
    expect(prisma.order.update.mock.calls[0][0].data.status).toBeUndefined();
    expect(sendOrderStatusChangeAlert).not.toHaveBeenCalled();
  });

  it('still cancels a local delivery that Square cancels', async () => {
    existing('local_delivery');

    await handleOrderUpdated(orderUpdated('CANCELED'));

    expect(prisma.order.update.mock.calls[0][0].data.status).toBe('CANCELLED');
  });

  it.each(['pickup', 'nationwide_shipping'])('still completes %s orders', async type => {
    existing(type);

    await handleOrderUpdated(orderUpdated('COMPLETED'));

    expect(prisma.order.update.mock.calls[0][0].data.status).toBe('COMPLETED');
    expect(sendOrderStatusChangeAlert).toHaveBeenCalledTimes(1);
  });
});
