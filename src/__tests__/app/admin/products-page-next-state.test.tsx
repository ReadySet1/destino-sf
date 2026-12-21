/**
 * The products page tells the control what the store shows once the current status ends.
 */
import React from 'react';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';
import { MANUAL_RULE_NAME, MANUAL_RULE_PRIORITY } from '@/lib/availability/manual-status';

const mockGetMultipleProductRules = jest.fn();
const mockFindMany = jest.fn();

jest.mock('@/lib/db', () => ({
  prisma: {
    product: {
      count: jest.fn().mockResolvedValue(2),
      findMany: (...args: unknown[]) => mockFindMany(...args),
    },
    category: { findMany: jest.fn().mockResolvedValue([]) },
  },
}));
jest.mock('@/lib/db/availability-queries', () => ({
  AvailabilityQueries: {
    getMultipleProductRules: (...args: unknown[]) => mockGetMultipleProductRules(...args),
  },
}));
jest.mock('@/components/admin/products/ProductsTable', () => ({ ProductsTable: () => null }));
jest.mock('next/navigation', () => ({ redirect: jest.fn(), useRouter: jest.fn() }));

import ProductsPage from '@/app/(dashboard)/admin/products/page';
import { ProductsTable } from '@/components/admin/products/ProductsTable';

const END = new Date('2099-12-31T06:00:00Z');

const dbProduct = (id: string) => ({
  id,
  name: id,
  price: 10,
  description: null,
  images: [],
  category: { id: 'c', name: 'ALFAJORES' },
  featured: false,
  active: true,
  isArchived: false,
  isAvailable: true,
  isPreorder: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  variants: [],
});

const rule = (overrides: Partial<AvailabilityRule>): AvailabilityRule => ({
  productId: 'with-end',
  name: 'rule',
  enabled: true,
  priority: 0,
  ruleType: RuleType.DATE_RANGE,
  state: AvailabilityState.VIEW_ONLY,
  overrideSquare: true,
  ...overrides,
});

type Element = { type?: unknown; props?: { children?: unknown; [key: string]: unknown } };

function findProps(node: unknown, type: unknown): Record<string, unknown> | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findProps(child, type);
      if (found) return found;
    }
    return undefined;
  }
  const element = node as Element;
  if (element.type === type) return element.props;
  return findProps(element.props?.children, type);
}

describe('ProductsPage next storefront state', () => {
  it('resolves the state right after until and passes it apart from the status', async () => {
    mockFindMany.mockResolvedValue([dbProduct('with-end'), dbProduct('open-ended')]);
    mockGetMultipleProductRules.mockResolvedValue(
      new Map([
        ['with-end', [rule({ endDate: END })]],
        ['open-ended', [rule({ productId: 'open-ended' })]],
      ])
    );

    const page = await ProductsPage({ searchParams: Promise.resolve({}) });
    const { products } = findProps(page, ProductsTable) as {
      products: Array<{
        id: string;
        storefrontStatus: { state: string };
        storefrontNextState?: string;
      }>;
    };
    const byId = new Map(products.map(p => [p.id, p]));

    expect(byId.get('with-end')?.storefrontStatus.state).toBe(AvailabilityState.VIEW_ONLY);
    expect(byId.get('with-end')?.storefrontNextState).toBe(AvailabilityState.AVAILABLE);
    expect(byId.get('open-ended')?.storefrontNextState).toBeUndefined();
  });
});

describe('ProductsPage manual status over other rules', () => {
  const manual = (productId: string) =>
    rule({
      productId,
      name: MANUAL_RULE_NAME,
      priority: MANUAL_RULE_PRIORITY,
      state: AvailabilityState.HIDDEN,
    });
  const other = (productId: string, overrides: Partial<AvailabilityRule> = {}) =>
    rule({ productId, name: 'Holiday season', priority: 10, ...overrides });

  it('flags only the rows where the manual status wins over another rule', async () => {
    mockFindMany.mockResolvedValue([
      dbProduct('covering'),
      dbProduct('covering-disabled'),
      dbProduct('manual-only'),
      dbProduct('older-tie'),
      { ...dbProduct('private'), visibility: 'PRIVATE' },
      dbProduct('no-manual'),
    ]);
    mockGetMultipleProductRules.mockResolvedValue(
      new Map([
        ['covering', [manual('covering'), other('covering')]],
        [
          'covering-disabled',
          [manual('covering-disabled'), other('covering-disabled', { enabled: false })],
        ],
        ['manual-only', [manual('manual-only')]],
        // Same priority, the older rule comes first and wins.
        [
          'older-tie',
          [other('older-tie', { priority: MANUAL_RULE_PRIORITY }), manual('older-tie')],
        ],
        // PRIVATE hides the product before any rule is read.
        ['private', [manual('private'), other('private')]],
        ['no-manual', [other('no-manual')]],
      ])
    );

    const page = await ProductsPage({ searchParams: Promise.resolve({}) });
    const { products } = findProps(page, ProductsTable) as {
      products: Array<{ id: string; storefrontCoversRules: boolean }>;
    };
    const flags = Object.fromEntries(products.map(p => [p.id, p.storefrontCoversRules]));

    expect(flags).toEqual({
      covering: true,
      'covering-disabled': true,
      'manual-only': false,
      'older-tie': false,
      private: false,
      'no-manual': false,
    });
  });
});
