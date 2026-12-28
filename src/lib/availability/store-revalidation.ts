import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db-unified';
import { logger } from '@/utils/logger';

/** Store list pages, refreshed once per change. */
const STORE_LIST_PATHS = ['/products', '/menu'];

/**
 * Refreshes the admin and store pages that show these products' availability.
 * Store pages are cached by slug, so the slugs are read in one query.
 * Never throws: the rule change is already saved, so a failed refresh only logs a warning.
 */
export async function revalidateAvailabilityPaths(productIds: string[]): Promise<void> {
  const ids = [...new Set(productIds)];

  safeRevalidate('/admin/products');
  safeRevalidate('/admin/products/availability');
  ids.forEach(id => safeRevalidate(`/admin/products/availability/${id}`));

  if (ids.length > 0) {
    try {
      const products = await prisma.product.findMany({
        where: { id: { in: ids } },
        select: { slug: true, category: { select: { slug: true } } },
      });
      // Without a slug the product has no cached store page to refresh.
      const productSlugs = new Set(products.map(p => p.slug).filter(Boolean));
      const categorySlugs = new Set(products.map(p => p.category?.slug).filter(Boolean));
      productSlugs.forEach(slug => safeRevalidate(`/products/${slug}`));
      categorySlugs.forEach(slug => safeRevalidate(`/products/category/${slug}`));
    } catch (error) {
      logger.warn('Could not read product slugs for page refresh', {
        productIds: ids,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  STORE_LIST_PATHS.forEach(safeRevalidate);
}

function safeRevalidate(path: string): void {
  try {
    revalidatePath(path);
  } catch (error) {
    logger.warn('Store page refresh failed', {
      path,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}
