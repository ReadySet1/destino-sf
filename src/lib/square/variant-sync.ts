/**
 * Writes a product's variants from Square without changing the ids of the ones that stay.
 *
 * A cart line and an order item point at a variant by its id. Deleting and recreating every
 * variant on each sync gave them all new ids, so a cart filled before a sync no longer matched
 * the catalog at checkout. The Square variation id is the stable key (unique in `variants`).
 */

import type { Prisma } from '@prisma/client';

type VariantRow = Prisma.VariantCreateWithoutProductInput;
type KeyedVariantRow = VariantRow & { squareVariantId: string };

const hasSquareId = (variant: VariantRow): variant is KeyedVariantRow =>
  typeof variant.squareVariantId === 'string' && variant.squareVariantId.length > 0;

// NOT IN never matches a NULL, so rows without a Square id are named on their own.
const noLongerInSquare = (squareVariantIds: string[]) => ({
  OR: [{ squareVariantId: null }, { squareVariantId: { notIn: squareVariantIds } }],
});

/** The `variants` part of a `prisma.product.update`. */
export function variantsKeepingIds(
  variants: VariantRow[]
): Prisma.VariantUpdateManyWithoutProductNestedInput {
  const keyed = variants.filter(hasSquareId);
  const unkeyed = variants.filter(variant => !hasSquareId(variant));

  return {
    deleteMany: noLongerInSquare(keyed.map(variant => variant.squareVariantId)),
    upsert: keyed.map(variant => ({
      where: { squareVariantId: variant.squareVariantId },
      update: { name: variant.name, price: variant.price ?? null },
      create: variant,
    })),
    ...(unkeyed.length > 0 && { create: unkeyed }),
  };
}

export interface SquareVariantRow {
  squareVariantId: string;
  name: string;
  price: Prisma.Decimal | number | null;
}

interface VariantWriter {
  variant: {
    deleteMany(args: { where: Prisma.VariantWhereInput }): Promise<unknown>;
    upsert(args: Prisma.VariantUpsertArgs): Promise<unknown>;
  };
}

/** Same result for code that writes variants apart from the product. */
export async function replaceProductVariants(
  db: VariantWriter,
  productId: string,
  variants: SquareVariantRow[]
): Promise<void> {
  await db.variant.deleteMany({
    where: {
      productId,
      ...noLongerInSquare(variants.map(variant => variant.squareVariantId)),
    },
  });

  for (const variant of variants) {
    await db.variant.upsert({
      where: { squareVariantId: variant.squareVariantId },
      update: { name: variant.name, price: variant.price, productId },
      create: { ...variant, productId },
    });
  }
}
