/**
 * @jest-environment node
 */
import { replaceProductVariants, variantsKeepingIds } from '@/lib/square/variant-sync';

const SMALL = { squareVariantId: 'SQ-SMALL', name: 'Small', price: 18.5 };
const LARGE = { squareVariantId: 'SQ-LARGE', name: 'Large', price: 30 };

describe('variantsKeepingIds (nested write for product.update)', () => {
  it('updates the variants Square still has, in place, so their ids stay', () => {
    const write = variantsKeepingIds([SMALL, LARGE]);

    expect(write.upsert).toEqual([
      {
        where: { squareVariantId: 'SQ-SMALL' },
        update: { name: 'Small', price: 18.5 },
        create: SMALL,
      },
      {
        where: { squareVariantId: 'SQ-LARGE' },
        update: { name: 'Large', price: 30 },
        create: LARGE,
      },
    ]);
    expect(write.create).toBeUndefined();
  });

  it('deletes only the variants Square no longer has', () => {
    expect(variantsKeepingIds([SMALL, LARGE]).deleteMany).toEqual({
      OR: [{ squareVariantId: null }, { squareVariantId: { notIn: ['SQ-SMALL', 'SQ-LARGE'] } }],
    });
  });

  it('removes every variant when Square sends none', () => {
    const write = variantsKeepingIds([]);

    expect(write.deleteMany).toEqual({
      OR: [{ squareVariantId: null }, { squareVariantId: { notIn: [] } }],
    });
    expect(write.upsert).toEqual([]);
  });

  it('creates a variant that has no Square id, as before', () => {
    const unkeyed = { name: 'Regular', price: null };

    const write = variantsKeepingIds([SMALL, unkeyed]);

    expect(write.create).toEqual([unkeyed]);
    expect(write.upsert).toHaveLength(1);
  });
});

describe('replaceProductVariants', () => {
  const db = { variant: { deleteMany: jest.fn(), upsert: jest.fn() } };

  beforeEach(() => jest.clearAllMocks());

  it('keeps the rows Square still has and moves nothing else', async () => {
    await replaceProductVariants(db, 'product-1', [SMALL, LARGE]);

    expect(db.variant.deleteMany).toHaveBeenCalledTimes(1);
    expect(db.variant.deleteMany).toHaveBeenCalledWith({
      where: {
        productId: 'product-1',
        OR: [{ squareVariantId: null }, { squareVariantId: { notIn: ['SQ-SMALL', 'SQ-LARGE'] } }],
      },
    });
    expect(db.variant.upsert.mock.calls.map(call => call[0])).toEqual([
      {
        where: { squareVariantId: 'SQ-SMALL' },
        update: { name: 'Small', price: 18.5, productId: 'product-1' },
        create: { ...SMALL, productId: 'product-1' },
      },
      {
        where: { squareVariantId: 'SQ-LARGE' },
        update: { name: 'Large', price: 30, productId: 'product-1' },
        create: { ...LARGE, productId: 'product-1' },
      },
    ]);
  });
});
