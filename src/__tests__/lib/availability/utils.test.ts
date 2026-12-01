import { AvailabilityEngine } from '@/lib/availability/engine';
import {
  canAddToCart,
  getEffectiveAvailabilityState,
  shouldRenderProduct,
} from '@/lib/availability/utils';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';
import type { Product } from '@/types/product';

jest.mock('@/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const NOW = new Date('2026-08-01T12:00:00Z');

const rule = (overrides: Partial<AvailabilityRule>): AvailabilityRule => ({
  productId: '00000000-0000-4000-8000-000000000001',
  name: 'rule',
  enabled: true,
  priority: 0,
  ruleType: RuleType.DATE_RANGE,
  state: AvailabilityState.AVAILABLE,
  overrideSquare: true,
  ...overrides,
});

const product = (overrides: Partial<Product>): Product => ({
  id: '00000000-0000-4000-8000-000000000001',
  squareId: 'sq',
  name: 'Seasonal alfajor',
  price: 10,
  images: [],
  slug: 'seasonal-alfajor',
  categoryId: 'c',
  featured: false,
  active: true,
  createdAt: NOW,
  updatedAt: NOW,
  isAvailable: true,
  isPreorder: false,
  visibility: 'PUBLIC',
  itemState: 'ACTIVE',
  ...overrides,
});

// Mirrors how src/app/(store)/products/[slug]/page.tsx builds evaluatedAvailability.
async function asDetailPageBuildsIt(base: Product, rules: AvailabilityRule[]): Promise<Product> {
  const evaluation = await AvailabilityEngine.evaluateProduct(base.id, rules, NOW);
  return {
    ...base,
    evaluatedAvailability: {
      currentState: String(evaluation.currentState),
      appliedRulesCount: evaluation.appliedRules.length,
    },
  };
}

describe('availability utils on the detail page path', () => {
  it('hides a product whose season ended and isAvailable is false', async () => {
    const p = await asDetailPageBuildsIt(product({ isAvailable: false }), [
      rule({ endDate: new Date('2026-07-07T00:00:00Z') }),
    ]);

    expect(shouldRenderProduct(p)).toBe(false);
    expect(canAddToCart(p)).toBe(false);
  });

  it('hides isAvailable:false + isPreorder:true with no rule, matching the listing', async () => {
    const p = await asDetailPageBuildsIt(product({ isAvailable: false, isPreorder: true }), []);

    expect(shouldRenderProduct(p)).toBe(false);
  });

  it('hides a PRIVATE product even when an available rule applies', async () => {
    const p = await asDetailPageBuildsIt(product({ visibility: 'PRIVATE' }), [rule({})]);

    expect(shouldRenderProduct(p)).toBe(false);
    expect(canAddToCart(p)).toBe(false);
  });

  it('still trusts an applied rule state', async () => {
    const p = await asDetailPageBuildsIt(product({}), [
      rule({ state: AvailabilityState.VIEW_ONLY, endDate: new Date('2026-09-01T00:00:00Z') }),
    ]);

    expect(getEffectiveAvailabilityState(p)).toBe(AvailabilityState.VIEW_ONLY);
    expect(canAddToCart(p)).toBe(false);
  });
});
