// The real store, without the localStorage layer.
jest.mock('zustand/middleware', () => ({
  persist: (fn: unknown) => fn,
}));

import { useCartStore } from '@/store/useCartStore';

const SIX_PACK = 'variant-six-pack';

describe('cart store updatePrices', () => {
  beforeEach(() => {
    useCartStore.getState().clearCart();
    useCartStore.getState().addItem({ id: 'empanadas', name: 'Empanadas', price: 10, quantity: 2 });
    useCartStore.getState().addItem({
      id: 'alfajores',
      name: 'Alfajores - Six pack',
      price: 15,
      quantity: 1,
      variantId: SIX_PACK,
    });
    useCartStore.getState().addItem({ id: 'alfajores', name: 'Alfajores', price: 15, quantity: 3 });
  });

  it('replaces the price of the matching lines and recomputes the total', () => {
    useCartStore.getState().updatePrices([
      { id: 'empanadas', price: 12.99 },
      { id: 'alfajores', variantId: SIX_PACK, price: 18.5 },
    ]);

    const { items, totalPrice, totalItems } = useCartStore.getState();
    expect(items.map(item => item.price)).toEqual([12.99, 18.5, 15]);
    expect(items.map(item => item.quantity)).toEqual([2, 1, 3]);
    expect(totalPrice).toBeCloseTo(12.99 * 2 + 18.5 + 15 * 3, 2);
    expect(totalItems).toBe(6);
  });

  it('ignores a change for a line that is not in the cart', () => {
    useCartStore.getState().updatePrices([{ id: 'empanadas', variantId: SIX_PACK, price: 99 }]);

    expect(useCartStore.getState().totalPrice).toBe(10 * 2 + 15 + 15 * 3);
  });
});
