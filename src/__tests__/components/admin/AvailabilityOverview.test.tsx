/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mockUpdateRule = jest.fn(async (id: string, data: Record<string, unknown>) => ({
  success: true,
  data: { ...data, id },
}));
let mockSearch = '';

jest.mock('@/actions/availability', () => ({
  getAvailabilityStatistics: jest.fn(async () => ({
    success: true,
    data: { totalRules: 0, activeRules: 0, rulesByType: {}, rulesByState: {} },
  })),
  createAvailabilityRule: jest.fn(),
  updateAvailabilityRule: (id: string, data: Record<string, unknown>) => mockUpdateRule(id, data),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockSearch),
  usePathname: () => '/admin/products/availability',
}));

import { AvailabilityOverview } from '@/app/(dashboard)/admin/products/availability/components/AvailabilityOverview';

const CHOCOLATE = '11111111-1111-4111-8111-111111111111';
const VANILLA = '22222222-2222-4222-8222-222222222222';
const LEMON = '33333333-3333-4333-8333-333333333333';
const UNLISTED = '44444444-4444-4444-8444-444444444444';

const VANILLA_RULE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHOCOLATE_RULE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LEMON_RULE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const baseRule = {
  enabled: true,
  ruleType: 'date_range',
  state: 'view_only',
  overrideSquare: true,
  startDate: '2020-01-01T18:00:00Z',
  endDate: '2099-12-31T18:00:00Z',
  seasonalConfig: null,
  timeRestrictions: null,
  preOrderSettings: null,
  viewOnlySettings: {
    message: null,
    showPrice: true,
    allowWishlist: false,
    notifyWhenAvailable: true,
  },
};

type TestRule = Omit<typeof baseRule, 'startDate' | 'endDate'> & {
  id: string;
  productId: string;
  name: string;
  priority: number;
  startDate: string | null;
  endDate: string | null;
  product?: Record<string, unknown>;
};

// Same order the API returns: the newest of the two same-named rules comes first.
const makeRules = (): TestRule[] => [
  {
    ...baseRule,
    id: VANILLA_RULE,
    productId: VANILLA,
    name: 'Holiday Season',
    priority: 70,
  },
  {
    ...baseRule,
    id: CHOCOLATE_RULE,
    productId: CHOCOLATE,
    name: 'Holiday Season',
    priority: 70,
  },
  {
    ...baseRule,
    id: LEMON_RULE,
    productId: LEMON,
    name: 'Summer Special',
    priority: 10,
    state: 'pre_order',
  },
];

const productNames: Record<string, string> = {
  [CHOCOLATE]: 'Chocolate Cookie',
  [VANILLA]: 'Vanilla Cookie',
  [LEMON]: 'Lemon Tart',
};
const withProduct = (rule: TestRule): TestRule =>
  productNames[rule.productId]
    ? {
        ...rule,
        product: {
          name: productNames[rule.productId],
          active: true,
          isArchived: false,
          visibility: 'PUBLIC',
          itemState: 'ACTIVE',
          ...rule.product,
        },
      }
    : rule;

let rules: TestRule[];
let fetchMock: jest.Mock;
const originalFetch = global.fetch;

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  mockSearch = '';
  rules = makeRules();
  mockUpdateRule.mockClear();
  // Only the rules request answers: names must not depend on the product list, which can
  // fail, leave out catering products or come back from a shared cache.
  fetchMock = jest.fn(async (url: string) => ({
    ok: !String(url).startsWith('/api/products'),
    json: async () => ({ success: true, data: rules.map(withProduct) }),
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

const renderOverview = async () => {
  render(<AvailabilityOverview />);
  await screen.findByRole('heading', { name: 'Availability Rules' });
};
const cardTitles = () =>
  Array.from(document.querySelectorAll('.group h3')).map(heading => heading.textContent);
const card = (title: string | RegExp) =>
  screen.getByRole('heading', { level: 3, name: title }).closest('.group') as HTMLElement;
const openMenu = (title: string) =>
  fireEvent.keyDown(card(title).querySelector('button[aria-haspopup="menu"]')!, { key: 'Enter' });
const requestsWithMethod = (method: string) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === method);

describe('AvailabilityOverview rule cards', () => {
  it('renders one card per rule, titled with its product, when two rules share a name', async () => {
    await renderOverview();

    expect(cardTitles()).toEqual(['Chocolate Cookie', 'Vanilla Cookie', 'Lemon Tart']);
    expect(within(card('Chocolate Cookie')).getByText('Holiday Season')).toBeInTheDocument();
    expect(within(card('Vanilla Cookie')).getByText('Holiday Season')).toBeInTheDocument();
  });

  it.each([
    ['Chocolate Cookie', CHOCOLATE_RULE, CHOCOLATE],
    ['Vanilla Cookie', VANILLA_RULE, VANILLA],
  ])('edits the rule of the %s card', async (title, ruleId, productId) => {
    await renderOverview();
    openMenu(title);
    fireEvent.click(await screen.findByText('Edit Rule'));

    expect(await screen.findByTestId('editing-product')).toHaveTextContent(title);
    fireEvent.submit(document.querySelector('form')!);

    await waitFor(() => expect(mockUpdateRule).toHaveBeenCalledTimes(1));
    expect(mockUpdateRule).toHaveBeenCalledWith(ruleId, expect.objectContaining({ productId }));
  });

  it('disables only the rule of the card', async () => {
    await renderOverview();
    openMenu('Chocolate Cookie');
    fireEvent.click(await screen.findByText('Disable rule'));

    await waitFor(() => expect(requestsWithMethod('PUT')).toHaveLength(1));
    const [url, init] = requestsWithMethod('PUT')[0];
    expect(url).toContain(`/api/availability/${CHOCOLATE_RULE}`);
    expect(JSON.parse(init.body)).toMatchObject({ productId: CHOCOLATE, enabled: false });
  });

  it('enables only the rule of the card', async () => {
    rules[1].enabled = false;
    await renderOverview();
    openMenu('Chocolate Cookie');
    fireEvent.click(await screen.findByText('Enable rule'));

    await waitFor(() => expect(requestsWithMethod('PUT')).toHaveLength(1));
    const [url, init] = requestsWithMethod('PUT')[0];
    expect(url).toContain(`/api/availability/${CHOCOLATE_RULE}`);
    expect(JSON.parse(init.body)).toMatchObject({ productId: CHOCOLATE, enabled: true });
  });

  it('deletes only the rule of the card', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    await renderOverview();
    openMenu('Chocolate Cookie');
    fireEvent.click(await screen.findByText('Delete Rule'));

    await waitFor(() => expect(requestsWithMethod('DELETE')).toHaveLength(1));
    expect(requestsWithMethod('DELETE')[0][0]).toBe(`/api/availability/${CHOCOLATE_RULE}`);
  });

  it('shows a fallback on the card and in the form when the product was not loaded', async () => {
    rules[2].productId = UNLISTED;
    await renderOverview();

    const fallback = 'Unknown product (ID 44444444)';
    openMenu(fallback);
    fireEvent.click(await screen.findByText('Edit Rule'));
    expect(await screen.findByTestId('editing-product')).toHaveTextContent(fallback);
  });

  it('brings the edited product into view when its card is far down the list', async () => {
    const scrollIntoView = jest.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    await renderOverview();
    openMenu('Lemon Tart');
    scrollIntoView.mockClear();
    fireEvent.click(await screen.findByText('Edit Rule'));

    const product = await screen.findByTestId('editing-product');
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.contexts.some(el => (el as HTMLElement).contains(product))).toBe(
      true
    );
  });

  it('does not show an edited product when creating a rule', async () => {
    await renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Create New Rule' }));

    expect(await screen.findByText('Products *')).toBeInTheDocument();
    expect(screen.queryByTestId('editing-product')).not.toBeInTheDocument();
  });
});

describe('AvailabilityOverview card status', () => {
  it('shows the state as a badge when the rule is in effect', async () => {
    await renderOverview();
    const lemon = within(card('Lemon Tart'));

    expect(lemon.getByText('In effect')).toBeInTheDocument();
    expect(lemon.getByText('Pre-Order')).toBeInTheDocument();
  });

  it.each<[string, Partial<TestRule>, string]>([
    ['off', { enabled: false }, 'Off'],
    ['expired', { endDate: '2020-11-01T18:00:00Z' }, 'Expired Nov 1, 2020'],
    ['not started', { startDate: '2098-12-20T18:00:00Z' }, 'Starts Dec 20, 2098'],
    [
      'outside its hours',
      {
        ruleType: 'time_based',
        timeRestrictions: { daysOfWeek: [], startTime: '09:00', endTime: '17:00' } as never,
      },
      'Outside scheduled hours',
    ],
  ])('does not look in effect when the rule is %s', async (_case, patch, label) => {
    Object.assign(rules[2], patch);
    await renderOverview();
    const lemon = within(card('Lemon Tart'));

    expect(lemon.getByText(label)).toBeInTheDocument();
    expect(lemon.queryByText('In effect')).not.toBeInTheDocument();
    expect(lemon.queryByText('Pre-Order')).not.toBeInTheDocument();
    expect(lemon.getByText('Pre-Order when in effect')).toBeInTheDocument();
  });

  it.each([
    ['inactive', { active: false }],
    ['archived', { isArchived: true }],
    ['private', { visibility: 'PRIVATE' }],
    ['inactive in its item state', { itemState: 'INACTIVE' }],
  ])('does not look in effect when the product is %s', async (_case, product) => {
    rules[2].product = product;
    await renderOverview();
    const lemon = within(card('Lemon Tart'));

    expect(lemon.getByText('Product hidden from the store')).toBeInTheDocument();
    expect(lemon.queryByText('In effect')).not.toBeInTheDocument();
    expect(lemon.queryByText('Pre-Order')).not.toBeInTheDocument();
  });

  it('marks a rule that loses to another rule of the same product, even when that one is filtered out', async () => {
    rules[2].productId = VANILLA;
    mockSearch = 'search=summer';
    await renderOverview();

    expect(cardTitles()).toEqual(['Vanilla Cookie']);
    expect(
      within(card('Vanilla Cookie')).getByText('Overridden by another rule')
    ).toBeInTheDocument();
  });
});

describe('AvailabilityOverview filters', () => {
  it.each([
    ['product name', 'search=chocolate', ['Chocolate Cookie']],
    ['rule name', 'search=holiday', ['Chocolate Cookie', 'Vanilla Cookie']],
    ['state', 'state=pre_order', ['Lemon Tart']],
    ['status', 'status=disabled', ['Vanilla Cookie']],
    ['rule type', 'ruleType=seasonal', []],
  ])('filters by %s', async (_case, search, expected) => {
    rules[0].enabled = false;
    mockSearch = search;
    await renderOverview();

    expect(cardTitles()).toEqual(expected);
  });
});
