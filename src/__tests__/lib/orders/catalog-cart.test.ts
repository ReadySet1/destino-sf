/**
 * @jest-environment node
 */
const prisma = { product: { findMany: jest.fn() } };

jest.mock('@/lib/db', () => ({ prisma }));

import { resolveCatalogCart } from '@/lib/orders/catalog-cart';

const ALFAJORES = '11111111-1111-4111-8111-111111111111';
const EMPANADAS = '22222222-2222-4222-8222-222222222222';
const SIX_PACK = '33333333-3333-4333-8333-333333333333';
const DOZEN = '44444444-4444-4444-8444-444444444444';

const catalog = [
  {
    id: ALFAJORES,
    name: 'Alfajores',
    price: 15,
    category: { name: 'ALFAJORES' },
    variants: [
      { id: SIX_PACK, price: 18.5 },
      { id: DOZEN, price: null },
    ],
  },
  {
    id: EMPANADAS,
    name: 'Empanadas',
    price: 12.99,
    category: { name: 'EMPANADAS' },
    variants: [],
  },
];

const item = (id: string, price: number, quantity = 1, variantId?: string) => ({
  id,
  price,
  quantity,
  ...(variantId && { variantId }),
});

describe('resolveCatalogCart', () => {
  beforeEach(() => {
    prisma.product.findMany.mockReset();
    prisma.product.findMany.mockResolvedValue(catalog);
  });

  it('uses the product price from the catalog', async () => {
    const result = await resolveCatalogCart([item(EMPANADAS, 10, 3)]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ productId: EMPANADAS, quantity: 3, name: 'Empanadas' });
    expect(result.lines[0].unitPrice.toFixed(2)).toBe('12.99');
  });

  it('uses the variant price when the variant has one', async () => {
    const result = await resolveCatalogCart([item(ALFAJORES, 15, 1, SIX_PACK)]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines[0]).toMatchObject({ productId: ALFAJORES, variantId: SIX_PACK });
    expect(result.lines[0].unitPrice.toFixed(2)).toBe('18.50');
  });

  it('falls back to the product price when the variant has no price', async () => {
    const result = await resolveCatalogCart([item(ALFAJORES, 15, 1, DOZEN)]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines[0].unitPrice.toFixed(2)).toBe('15.00');
  });

  it('a variant price of zero counts as no price', async () => {
    prisma.product.findMany.mockResolvedValue([
      { ...catalog[0], variants: [{ id: SIX_PACK, price: 0 }] },
    ]);

    const result = await resolveCatalogCart([item(ALFAJORES, 15, 1, SIX_PACK)]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines[0].unitPrice.toFixed(2)).toBe('15.00');
  });

  it('accepts only variants of the same product', async () => {
    const result = await resolveCatalogCart([item(EMPANADAS, 18.5, 1, SIX_PACK)]);

    expect(result).toEqual({ ok: false, reason: 'variant', productIds: [EMPANADAS] });
  });

  it('reports products missing from the catalog', async () => {
    const gone = '55555555-5555-4555-8555-555555555555';

    const result = await resolveCatalogCart([item(EMPANADAS, 12.99), item(gone, 5)]);

    expect(result).toEqual({ ok: false, reason: 'missing', productIds: [gone] });
  });

  it.each([1.5, 0, -1, NaN])('quantity must be a positive whole number (%p)', async quantity => {
    const result = await resolveCatalogCart([item(EMPANADAS, 12.99, quantity)]);

    expect(result).toEqual({ ok: false, reason: 'quantity', productIds: [EMPANADAS] });
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('marks whether the cart price matches the catalog', async () => {
    const result = await resolveCatalogCart([item(EMPANADAS, 12.99), item(ALFAJORES, 14)]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines.map(line => line.clientPriceMatches)).toEqual([true, false]);
  });

  it('reads the catalog once for the whole cart', async () => {
    await resolveCatalogCart([
      item(ALFAJORES, 15, 1),
      item(ALFAJORES, 18.5, 2, SIX_PACK),
      item(EMPANADAS, 12.99, 4),
    ]);

    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({
      id: { in: [ALFAJORES, EMPANADAS] },
    });
  });
});
