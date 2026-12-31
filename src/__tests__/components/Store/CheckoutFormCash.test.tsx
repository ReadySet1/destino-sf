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
const mockCheckDuplicates = jest.fn();

// A real subscription, so clearing the cart re-renders the form as it does in production.
jest.mock('@/store/cart', () => {
  const { create } = jest.requireActual('zustand');
  return {
    useCartStore: create((set: (state: object) => void) => ({
      items: [{ id: 'product-1', name: 'Alfajores', price: 15, quantity: 5 }],
      totalPrice: 75,
      clearCart: () => set({ items: [], totalPrice: 0 }),
      updatePrices: (changes: { id: string; price: number }[]) =>
        set({
          items: [{ id: 'product-1', name: 'Alfajores', price: changes[0].price, quantity: 5 }],
          totalPrice: changes[0].price * 5,
        }),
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
  checkForDuplicateOrders: (...args: unknown[]) => mockCheckDuplicates(...args),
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
import { useCartStore } from '@/store/cart';

describe('CheckoutForm cash pickup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The store is shared across tests, and placing an order clears it
    useCartStore.setState({
      items: [{ id: 'product-1', name: 'Alfajores', price: 15, quantity: 5 }],
      totalPrice: 75,
    });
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
    mockCheckDuplicates.mockResolvedValue({ success: true, hasDuplicate: false });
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

  it('stops when prices changed, shows the new prices and places the order on the next try', async () => {
    const message = 'Prices in your cart have changed.';
    mockCreateManual.mockResolvedValueOnce({
      success: false,
      error: message,
      orderId: null,
      checkoutUrl: null,
      priceChanges: [{ id: 'product-1', price: 16 }],
    });
    render(<CheckoutForm initialUserData={null} />);

    const submit = await screen.findByTestId('place-order');
    await waitFor(() => expect(submit).toBeEnabled());
    await act(async () => {
      fireEvent.click(submit);
    });

    await waitFor(() => expect(useCartStore.getState().totalPrice).toBe(80));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    expect(localStorage.getItem('regularCheckoutData')).not.toBeNull();

    await waitFor(() => expect(submit).toBeEnabled());
    await act(async () => {
      fireEvent.click(submit);
    });

    await waitFor(() => expect(mockCreateManual).toHaveBeenCalledTimes(2));
    expect(mockCreateManual.mock.calls[1][0]).toMatchObject({
      items: [{ id: 'product-1', price: 16, quantity: 5 }],
    });
    await waitFor(() => expect(localStorage.getItem('regularCheckoutData')).toBeNull());
  });

  it('tells a guest a pending order may exist and still lets them order', async () => {
    // A guest gets no order details, only that a pending order may exist
    mockCheckDuplicates.mockResolvedValue({ success: true, hasDuplicate: true });
    render(<CheckoutForm initialUserData={null} />);

    const submit = await screen.findByTestId('place-order');
    await waitFor(() => expect(submit).toBeEnabled());
    await act(async () => {
      fireEvent.click(submit);
    });

    expect(
      await screen.findByText(
        'You may already have a pending order with these items. If you did not finish it, you can place a new one.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Pending Order Found')).not.toBeInTheDocument();
    expect(mockCreateManual).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create New Order' }));
    });

    await waitFor(() => expect(mockCreateManual).toHaveBeenCalledTimes(1));
    expect(mockCreateManual.mock.calls[0][0]).toMatchObject({
      paymentMethod: 'CASH',
      fulfillment: { method: 'pickup' },
      items: [{ id: 'product-1', quantity: 5 }],
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/orders/order-1'));
    expect(mockPush).not.toHaveBeenCalledWith('/orders/undefined');
  });
});
