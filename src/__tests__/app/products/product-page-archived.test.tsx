/**
 * An archived product whose `active` flag a sync set back to true is hidden by the listing.
 * Its detail page must not sell it either, so the page passes `isArchived` to the resolver.
 */
import { render } from '@testing-library/react';
import { canAddToCart, shouldRenderProduct } from '@/lib/availability/utils';
import type { Product } from '@/types/product';

const mockFindFirst = jest.fn();
const mockProductDetails = jest.fn((_props: { product: Product }) => null);

jest.mock('@/lib/db', () => ({
  prisma: { product: { findFirst: (...args: unknown[]) => mockFindFirst(...args) } },
}));

jest.mock('@/lib/db/availability-queries', () => ({
  AvailabilityQueries: { getProductRules: jest.fn().mockResolvedValue([]) },
}));

jest.mock('@/components/products/ProductDetails', () => ({
  __esModule: true,
  default: (props: { product: Product }) => mockProductDetails(props),
}));

jest.mock('@/components/products/CategoryHeader', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/components/seo/Breadcrumbs', () => ({ Breadcrumbs: () => null }));

jest.mock('next/navigation', () => ({ redirect: jest.fn(), notFound: jest.fn() }));

jest.mock('@/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

import ProductPage from '@/app/(store)/products/[slug]/page';

const NOW = new Date('2026-08-01T12:00:00Z');

const dbProduct = {
  id: '00000000-0000-4000-8000-000000000001',
  squareId: 'sq',
  name: 'Archived alfajor',
  description: null,
  price: 10,
  images: [],
  slug: 'archived-alfajor',
  categoryId: 'c',
  category: null,
  variants: [],
  featured: false,
  active: true,
  isArchived: true,
  createdAt: NOW,
  updatedAt: NOW,
  productType: null,
  isAvailable: true,
  isPreorder: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  preorderStartDate: null,
  preorderEndDate: null,
  availabilityStart: null,
  availabilityEnd: null,
};

describe('ProductPage with an archived product', () => {
  it('passes isArchived so the product is neither shown nor sold', async () => {
    mockFindFirst.mockResolvedValue(dbProduct);

    render(await ProductPage({ params: Promise.resolve({ slug: 'archived-alfajor' }) }));

    const { product } = mockProductDetails.mock.calls[0][0];
    expect(product.isArchived).toBe(true);
    expect(shouldRenderProduct(product)).toBe(false);
    expect(canAddToCart(product)).toBe(false);
  });
});
