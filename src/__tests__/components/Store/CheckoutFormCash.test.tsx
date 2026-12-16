/**
 * @jest-environment jsdom
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

const mockPush = jest.fn();
const mockRouter = { push: mockPush };
const mockCreateManual = jest.fn();
const mockCreateCheckout = jest.fn();
const mockWarning = jest.fn();

// A real subscription, so clearing the cart re-renders the form as it does in production.
jest.mock('@/store/cart', () => {
  const { create } = jest.requireActual('zustand');
  return {
    useCartStore: create((set: (state: object) => void) => ({
      items: [{ id: 'product-1', name: 'Alfajores', price: 15, quantity: 5 }],
      totalPrice: 75,
      clearCart: () => set({ items: [], totalPrice: 0 }),
    })),
  };
});
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: (...args: unknown[]) => mockWarning(...args),
  },
}));
jest.mock('@/app/actions', () => ({
  createManualPaymentOrder: (...args: unknown[]) => mockCreateManual(...args),
  createOrderAndGenerateCheckoutUrl: (...args: unknown[]) => mockCreateCheckout(...args),
  getShippingRates: jest.fn(),
}));
jest.mock('@/app/actions/duplicate-prevention', () => ({
  checkForDuplicateOrders: jest.fn(async () => ({ success: true, hasPendingOrder: false })),
}));
jest.mock('@/actions/catering', () => ({ saveCateringContactInfo: jest.fn() }));
jest.mock('@/lib/cart-helpers', () => ({
  validateOrderMinimums: jest.fn(async () => ({ isValid: true })),
}));
jest.mock('@/lib/deliveryUtils', () => ({
  calculateDeliveryFeeAction: jest.fn(),
  getDeliveryFeeMessage: jest.fn(),
}));
jest.mock('@/utils/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } }),
    },
  }),
}));
jest.mock('@/components/store/FulfillmentSelector', () => ({ FulfillmentSelector: () => null }));
jest.mock('@/components/store/AddressForm', () => ({ AddressForm: () => null }));
jest.mock('@/components/store/PaymentMethodSelector', () => ({
  PaymentMethodSelector: () => null,
}));
jest.mock('@/components/store/CheckoutSummary', () => ({ CheckoutSummary: () => null }));

import { CheckoutForm } from '@/components/store/CheckoutForm';

describe('CheckoutForm cash pickup', () => {
  beforeEach(() => {
    localStorage.setItem(
      'regularCheckoutData',
      JSON.stringify({
        fulfillmentMethod: 'pickup',
        paymentMethod: 'CASH',
        name: 'Test Customer',
        email: 'customer@example.com',
        phone: '4155550100',
      })
    );
    mockCreateManual.mockResolvedValue({ success: true, orderId: 'order-1', checkoutUrl: null });
    mockCreateCheckout.mockResolvedValue({ success: true, orderId: 'order-1', checkoutUrl: 'x' });
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('places a cash order once and does not report an empty cart afterwards', async () => {
    render(<CheckoutForm initialUserData={null} />);

    const submit = await screen.findByTestId('place-order');
    await waitFor(() => expect(submit).toBeEnabled());
    expect(submit).toHaveTextContent('Place Order');
    await act(async () => {
      fireEvent.click(submit);
    });

    await waitFor(() => expect(localStorage.getItem('regularCheckoutData')).toBeNull());
    expect(mockWarning).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalledWith('/cart');
    expect(mockCreateManual).toHaveBeenCalledTimes(1);
    expect(mockCreateManual.mock.calls[0][0]).toMatchObject({
      paymentMethod: 'CASH',
      fulfillment: { method: 'pickup' },
      items: [{ id: 'product-1', quantity: 5 }],
    });
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });
});
