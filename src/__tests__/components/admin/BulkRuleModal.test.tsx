import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { BulkRuleModal } from '@/components/admin/products/BulkRuleModal';
import { MANUAL_RULE_NAME, MANUAL_RULE_PRIORITY } from '@/lib/availability/manual-status';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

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

const originalFetch = global.fetch;

beforeEach(() => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ success: true, data: [manualRule, normalRule] }),
  })) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('BulkRuleModal', () => {
  it('offers rules other than the products table manual status', async () => {
    render(
      <BulkRuleModal
        open
        onOpenChange={jest.fn()}
        selectedProductIds={['product-c']}
        productNames={['Product C']}
      />
    );

    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));

    const options = screen.getAllByRole('option').map(option => option.getAttribute('data-value'));
    expect(options).toEqual(['Holiday pre-order']);
    expect(screen.queryByText(MANUAL_RULE_NAME)).not.toBeInTheDocument();
  });
});
