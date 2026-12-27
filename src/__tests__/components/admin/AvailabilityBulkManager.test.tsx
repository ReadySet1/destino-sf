import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AvailabilityBulkManager } from '@/app/(dashboard)/admin/products/availability/bulk/components/AvailabilityBulkManager';
import { MANUAL_RULE_NAME, MANUAL_RULE_PRIORITY } from '@/lib/availability/manual-status';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock('@/actions/availability', () => ({ bulkUpdateAvailability: jest.fn() }));

// Radix Select only renders its items once opened; a flat list keeps the options readable.
jest.mock('@/components/ui/select', () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <div role="listbox">{children}</div>
  ),
  SelectItem: ({ children, value }: { children: React.ReactNode; value: string }) => (
    <div role="option" aria-selected={false} data-value={value}>
      {children}
    </div>
  ),
}));

const baseRule = {
  enabled: true,
  ruleType: 'date_range',
  startDate: null,
  endDate: null,
  seasonalConfig: null,
  timeRestrictions: null,
  preOrderSettings: null,
  viewOnlySettings: null,
  overrideSquare: true,
};

const manualRule = {
  ...baseRule,
  id: 'rule-manual',
  productId: 'product-a',
  name: MANUAL_RULE_NAME,
  state: 'hidden',
  priority: MANUAL_RULE_PRIORITY,
};

const normalRule = {
  ...baseRule,
  id: 'rule-holiday',
  productId: 'product-b',
  name: 'Holiday pre-order',
  state: 'pre_order',
  priority: 10,
};

const products = [
  { id: 'product-a', name: 'Product A', price: 10, category: { name: 'ALFAJORES' } },
  { id: 'product-b', name: 'Product B', price: 12, category: { name: 'ALFAJORES' } },
];

const originalFetch = global.fetch;

// jsdom has no ResizeObserver; the Radix switch and checkbox measure themselves with it.
beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      url.startsWith('/api/products')
        ? products
        : { success: true, data: [manualRule, normalRule] },
  })) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

const ruleOptions = () =>
  screen
    .queryAllByRole('option')
    .map(option => option.getAttribute('data-value'))
    .filter(value => value?.startsWith('rule-'));

describe('AvailabilityBulkManager', () => {
  it('copies rules other than the products table manual status', async () => {
    render(<AvailabilityBulkManager initialProductIds={[]} />);

    fireEvent.click(await screen.findByRole('switch', { name: 'Create New' }));

    await waitFor(() => expect(ruleOptions()).toContain('rule-holiday'));
    expect(ruleOptions()).toEqual(['rule-holiday']);
    expect(screen.queryByText(MANUAL_RULE_NAME)).not.toBeInTheDocument();
  });
});
