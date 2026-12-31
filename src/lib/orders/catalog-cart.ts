/**
 * Resolves regular cart lines against the product catalog.
 *
 * The price of every line comes from the database, never from the cart payload: the browser
 * price is only compared, so callers can tell when the cart is older than the catalog.
 * Plain server module on purpose: every export of a server actions file is a public endpoint.
 */

import Decimal from 'decimal.js';
import { prisma } from '@/lib/db';
import { isCateringCategory } from '@/lib/availability/manual-status';
import { resolveStorefrontStatus } from '@/lib/availability/storefront-status';
import type { AvailabilityRule } from '@/types/availability';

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
  | { ok: false; reason: CatalogCartFailure; productIds: string[] }
  | { ok: false; reason: 'unavailable'; productIds: string[]; names: string[] };

interface CatalogAvailability {
  active: boolean;
  isArchived: boolean;
  visibility: string | null;
  itemState: string | null;
  isAvailable: boolean;
  isPreorder: boolean;
  category: { name: string } | null;
  availabilityRules: unknown[];
}

/**
 * Same answer the store gives. Regular products go through the resolver the product page
 * reaches (canAddToCart in src/lib/availability/utils.ts); catering pages only check that the
 * product is active and not archived, so catering products get that check here too.
 */
function canBeBoughtNow(product: CatalogAvailability, now: Date): boolean {
  if (product.category && isCateringCategory(product.category.name)) {
    return product.active && !product.isArchived;
  }
  // Prisma returns ruleType and state as plain strings; the resolver normalizes them.
  const rules = product.availabilityRules as AvailabilityRule[];
  return resolveStorefrontStatus(product, rules, now).purchasable;
}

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

export async function resolveCatalogCart(
  items: CatalogCartItem[],
  now: Date = new Date()
): Promise<CatalogCartResult> {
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
      active: true,
      isArchived: true,
      visibility: true,
      itemState: true,
      isAvailable: true,
      isPreorder: true,
      // Same filter and order as AvailabilityQueries.getProductRules: ties go to the oldest rule.
      availabilityRules: {
        where: { deletedAt: null },
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          productId: true,
          enabled: true,
          priority: true,
          ruleType: true,
          state: true,
          startDate: true,
          endDate: true,
          seasonalConfig: true,
          timeRestrictions: true,
        },
      },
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

  const unavailable = products.filter(
    product => productIds.includes(product.id) && !canBeBoughtNow(product, now)
  );
  if (unavailable.length > 0) {
    return {
      ok: false,
      reason: 'unavailable',
      productIds: unavailable.map(product => product.id),
      names: unavailable.map(product => product.name),
    };
  }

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
