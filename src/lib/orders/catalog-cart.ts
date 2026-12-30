/**
 * Resolves regular cart lines against the product catalog.
 *
 * The price of every line comes from the database, never from the cart payload: the browser
 * price is only compared, so callers can tell when the cart is older than the catalog.
 * Plain server module on purpose: every export of a server actions file is a public endpoint.
 */

import Decimal from 'decimal.js';
import { prisma } from '@/lib/db';

export interface CatalogCartItem {
  id: string;
  price: number;
  quantity: number;
  variantId?: string;
}

export interface CatalogCartLine {
  productId: string;
  variantId?: string;
  quantity: number;
  name: string;
  unitPrice: Decimal;
  clientPriceMatches: boolean;
  category: { name: string } | null;
}

export type CatalogCartFailure = 'quantity' | 'missing' | 'variant';

export type CatalogCartResult =
  | { ok: true; lines: CatalogCartLine[] }
  | { ok: false; reason: CatalogCartFailure; productIds: string[] };

type PriceValue = { toString(): string } | number | string;

const toDecimal = (value: PriceValue) => new Decimal(value.toString());

/**
 * Same number the storefront shows (ProductDetails: `selectedVariant?.price || product.price`):
 * a variant price counts only when it is set and above zero.
 */
function unitPriceFor(productPrice: PriceValue, variantPrice: PriceValue | null | undefined) {
  if (variantPrice !== null && variantPrice !== undefined) {
    const price = toDecimal(variantPrice);
    if (price.greaterThan(0)) return price;
  }
  return toDecimal(productPrice);
}

function failure(reason: CatalogCartFailure, items: CatalogCartItem[]): CatalogCartResult {
  return { ok: false, reason, productIds: [...new Set(items.map(item => item.id))] };
}

const isWholeQuantity = (quantity: number) => Number.isSafeInteger(quantity) && quantity >= 1;

export async function resolveCatalogCart(items: CatalogCartItem[]): Promise<CatalogCartResult> {
  const badQuantity = items.filter(item => !isWholeQuantity(item.quantity));
  if (badQuantity.length > 0) return failure('quantity', badQuantity);

  const productIds = [...new Set(items.map(item => item.id))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      name: true,
      price: true,
      category: { select: { name: true } },
      variants: { select: { id: true, price: true } },
    },
  });
  const productMap = new Map(products.map(product => [product.id, product]));

  const missing = items.filter(item => !productMap.has(item.id));
  if (missing.length > 0) return failure('missing', missing);

  // Variants are read through the product relation, so a variant of another product is not found.
  const foreignVariant = items.filter(
    item =>
      item.variantId &&
      !productMap.get(item.id)!.variants.some(variant => variant.id === item.variantId)
  );
  if (foreignVariant.length > 0) return failure('variant', foreignVariant);

  const lines = items.map(item => {
    const product = productMap.get(item.id)!;
    const variant = item.variantId
      ? product.variants.find(candidate => candidate.id === item.variantId)
      : undefined;
    const unitPrice = unitPriceFor(product.price, variant?.price);

    return {
      productId: item.id,
      ...(item.variantId && { variantId: item.variantId }),
      quantity: item.quantity,
      name: product.name,
      unitPrice,
      clientPriceMatches: new Decimal(item.price).toDecimalPlaces(2).equals(unitPrice),
      category: product.category,
    };
  });

  return { ok: true, lines };
}
