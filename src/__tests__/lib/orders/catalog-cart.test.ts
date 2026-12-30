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

const PLATTER = '66666666-6666-4666-8666-666666666666';
const NOW = new Date('2026-12-21T18:00:00Z');

// On sale, with no rules: what the store shows for a product the owner has not touched.
const onSale = {
  active: true,
  isArchived: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  isAvailable: true,
  isPreorder: false,
  availabilityRules: [] as unknown[],
};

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
    ...onSale,
  },
  {
    id: EMPANADAS,
    name: 'Empanadas',
    price: 12.99,
    category: { name: 'EMPANADAS' },
    variants: [],
    ...onSale,
  },
];

const rule = (state: string, extra: Record<string, unknown> = {}) => ({
  id: `rule-${state}`,
  productId: EMPANADAS,
  name: `Rule ${state}`,
  enabled: true,
  priority: 10,
  ruleType: 'custom',
  state,
  startDate: null,
  endDate: null,
  seasonalConfig: null,
  timeRestrictions: null,
  ...extra,
});

// The catalog with Empanadas changed, for the availability tests.
const withEmpanadas = (changes: Record<string, unknown>) =>
  prisma.product.findMany.mockResolvedValue([catalog[0], { ...catalog[1], ...changes }]);

const empanadasRefused = {
  ok: false,
  reason: 'unavailable',
  productIds: [EMPANADAS],
  names: ['Empanadas'],
};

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
    const query = prisma.product.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ id: { in: [ALFAJORES, EMPANADAS] } });
    expect(query.select.availabilityRules).toMatchObject({
      where: { deletedAt: null },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    });
  });

  describe('only products that can be bought now', () => {
    const empanadas = [item(EMPANADAS, 12.99, 2)];

    it('pre-order products can be ordered', async () => {
      withEmpanadas({ isPreorder: true, availabilityRules: [rule('pre_order')] });

      const result = await resolveCatalogCart(empanadas, NOW);

      expect(result.ok).toBe(true);
    });

    it('show-only products cannot be ordered', async () => {
      withEmpanadas({ availabilityRules: [rule('view_only')] });

      expect(await resolveCatalogCart(empanadas, NOW)).toEqual(empanadasRefused);
    });

    it.each([
      ['a hidden rule', { availabilityRules: [rule('hidden')] }],
      ['the hidden flag', { isAvailable: false }],
      ['archiving', { isArchived: true }],
      ['private visibility', { visibility: 'PRIVATE' }],
    ])('hidden and archived products cannot be ordered (%s)', async (_label, changes) => {
      withEmpanadas(changes);

      expect(await resolveCatalogCart(empanadas, NOW)).toEqual(empanadasRefused);
    });

    it.each([
      ['inactive', { active: false }],
      ['item state INACTIVE', { itemState: 'INACTIVE' }],
    ])('inactive products cannot be ordered (%s)', async (_label, changes) => {
      withEmpanadas(changes);

      expect(await resolveCatalogCart(empanadas, NOW)).toEqual(empanadasRefused);
    });

    it('manual status wins over scheduled rules', async () => {
      const season = rule('available', {
        id: 'season',
        ruleType: 'date_range',
        startDate: new Date('2026-12-01T00:00:00Z'),
        endDate: new Date('2026-12-31T00:00:00Z'),
      });
      const showOnly = rule('view_only', {
        id: 'manual',
        name: 'Manual status (products table)',
        priority: 1000,
      });
      withEmpanadas({ availabilityRules: [season, showOnly] });

      expect(await resolveCatalogCart(empanadas, NOW)).toEqual(empanadasRefused);
    });

    it('a rule that has ended no longer decides', async () => {
      withEmpanadas({
        availabilityRules: [
          rule('view_only', {
            ruleType: 'date_range',
            startDate: new Date('2026-11-01T00:00:00Z'),
            endDate: new Date('2026-11-30T00:00:00Z'),
          }),
        ],
      });

      const result = await resolveCatalogCart(empanadas, NOW);

      expect(result.ok).toBe(true);
    });

    it('catering products follow the catering menu rule', async () => {
      const platter = {
        ...catalog[1],
        id: PLATTER,
        name: 'Appetizer Platter',
        category: { name: 'CATERING- APPETIZERS' },
        isAvailable: false,
        availabilityRules: [rule('view_only', { productId: PLATTER })],
      };
      const cart = [item(PLATTER, 12.99)];
      const refused = { ...empanadasRefused, productIds: [PLATTER], names: ['Appetizer Platter'] };

      // The catering menu ignores manual status and rules: active and not archived is enough.
      prisma.product.findMany.mockResolvedValue([platter]);
      expect((await resolveCatalogCart(cart, NOW)).ok).toBe(true);

      prisma.product.findMany.mockResolvedValue([{ ...platter, active: false }]);
      expect(await resolveCatalogCart(cart, NOW)).toEqual(refused);

      prisma.product.findMany.mockResolvedValue([{ ...platter, isArchived: true }]);
      expect(await resolveCatalogCart(cart, NOW)).toEqual(refused);
    });

    it('availability is judged at the time the order is placed', async () => {
      withEmpanadas({
        availabilityRules: [
          rule('view_only', {
            ruleType: 'date_range',
            startDate: new Date('2026-12-25T00:00:00Z'),
            endDate: null,
          }),
        ],
      });

      expect((await resolveCatalogCart(empanadas, NOW)).ok).toBe(true);
      expect(await resolveCatalogCart(empanadas, new Date('2026-12-26T00:00:00Z'))).toEqual(
        empanadasRefused
      );
    });

    it('the customer is told which items cannot be ordered', async () => {
      withEmpanadas({ availabilityRules: [rule('view_only')] });

      const result = await resolveCatalogCart([item(ALFAJORES, 15), item(EMPANADAS, 12.99)], NOW);

      // Only the refused product, named as the catalog names it.
      expect(result).toEqual(empanadasRefused);
    });
  });
});
