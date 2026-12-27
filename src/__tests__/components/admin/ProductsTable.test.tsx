/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ProductsTable } from '@/components/admin/products/ProductsTable';
import type { StorefrontStatus } from '@/lib/availability/storefront-status';
import { AvailabilityState } from '@/types/availability';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
}));
jest.mock('next/image', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/app/(dashboard)/admin/products/components/CategorySelect', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/admin/products/BulkRuleActions', () => ({ BulkRuleActions: () => null }));

const status: StorefrontStatus = {
  state: AvailabilityState.AVAILABLE,
  visible: true,
  purchasable: true,
  reason: 'available',
  locked: false,
};

const product = (id: string, name: string, categoryName: string) => ({
  id,
  name,
  price: 10,
  description: null,
  images: [],
  category: { id: `c-${id}`, name: categoryName },
  featured: false,
  active: true,
  variants: [],
  storefrontStatus: status,
});

const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('ProductsTable storefront status column', () => {
  beforeEach(() => {
    render(
      <ProductsTable
        products={[
          product('p1', 'Lunch box', 'CATERING- BOXED LUNCH ENTREES'),
          product('p2', 'Alfajor', 'ALFAJORES'),
        ]}
        categories={[]}
      />
    );
  });

  it('shows a Square note instead of the control on a catering row', () => {
    const catering = within(row('Lunch box'));
    expect(catering.getByText('Catering item, change it in Square')).toBeInTheDocument();
    expect(catering.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(catering.queryByRole('link', { name: /advanced rules/i })).not.toBeInTheDocument();
  });

  it('keeps the control and the advanced rules link on other rows', () => {
    const regular = within(row('Alfajor'));
    expect(regular.getByRole('radiogroup')).toBeInTheDocument();
    expect(regular.getByRole('link', { name: /advanced rules/i })).toBeInTheDocument();
    expect(regular.queryByText('Catering item, change it in Square')).not.toBeInTheDocument();
  });
});

describe('ProductsTable next state', () => {
  it('passes the next state to the control', () => {
    render(
      <ProductsTable
        products={[
          {
            ...product('p3', 'Panettone', 'ALFAJORES'),
            storefrontStatus: {
              ...status,
              state: AvailabilityState.VIEW_ONLY,
              purchasable: false,
              reason: 'rule',
              until: new Date('2026-12-31T06:00:00Z'),
            },
            storefrontNextState: AvailabilityState.AVAILABLE,
          },
        ]}
        categories={[]}
      />
    );
    expect(within(row('Panettone')).getByText(/, then On sale$/)).toBeInTheDocument();
  });
});
