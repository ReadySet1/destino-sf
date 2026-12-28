/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'sonner';
import {
  StorefrontStatusControl,
  describeStorefrontStatus,
} from '@/components/admin/products/StorefrontStatusControl';
import {
  resolveStorefrontStatus,
  type StorefrontStatus,
} from '@/lib/availability/storefront-status';
import { AvailabilityState } from '@/types/availability';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const { AVAILABLE, VIEW_ONLY, HIDDEN, PRE_ORDER } = AvailabilityState;
const NOW = new Date('2026-08-01T19:00:00Z');

const status = (overrides: Partial<StorefrontStatus> = {}): StorefrontStatus => ({
  state: AVAILABLE,
  visible: true,
  purchasable: true,
  reason: 'available',
  locked: false,
  ...overrides,
});

const renderControl = (s: StorefrontStatus) =>
  render(<StorefrontStatusControl productId="p1" productName="Gingerbread" status={s} />);

const option = (name: string) => screen.getByRole('radio', { name });
const fetchMock = jest.fn();

beforeEach(() => {
  // The jsdom project does not inherit the root clearMocks setting.
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('describeStorefrontStatus', () => {
  it.each<[string, Partial<StorefrontStatus>, string | null]>([
    [
      'rule with until',
      { state: VIEW_ONLY, reason: 'rule', until: new Date('2026-12-31T06:00:00Z') },
      'Until Dec 30, 2026',
    ],
    [
      'season ended this year',
      { state: HIDDEN, reason: 'season_ended', since: new Date('2026-07-07T19:00:00Z') },
      'Hidden since Jul 7, season ended',
    ],
    [
      'season ended last year',
      { state: HIDDEN, reason: 'season_ended', since: new Date('2025-07-07T19:00:00Z') },
      'Hidden since Jul 7, 2025, season ended',
    ],
    ['hidden manually', { state: HIDDEN, reason: 'hidden_manually' }, null],
    ['hidden private', { state: HIDDEN, reason: 'hidden_private' }, null],
    ['available', {}, null],
    [
      'inactive in Square',
      { state: HIDDEN, reason: 'inactive_in_square', locked: true },
      'Hidden in Square, change it there',
    ],
    ['archived', { state: HIDDEN, reason: 'archived', locked: true }, 'Archived'],
    ['pre_order rule', { state: PRE_ORDER, reason: 'rule' }, 'Pre-order (set by a rule)'],
    [
      'pre_order rule with until',
      { state: PRE_ORDER, reason: 'rule', until: new Date('2026-12-31T06:00:00Z') },
      'Pre-order (set by a rule), until Dec 30, 2026',
    ],
  ])('%s', (_label, overrides, expected) => {
    expect(describeStorefrontStatus(status(overrides), NOW)).toBe(expected);
  });
});

// What happens after `until`: the page resolves the state at until + 1 ms and passes it.
describe('describeStorefrontStatus with the next state', () => {
  const DEC_30 = new Date('2026-12-31T06:00:00Z'); // Dec 30, 10 pm in Los Angeles
  const JAN_5 = new Date('2027-01-06T06:00:00Z');

  it.each<[string, Partial<StorefrontStatus>, AvailabilityState, string | null]>([
    [
      'show only, then on sale',
      { state: VIEW_ONLY, reason: 'rule', until: DEC_30 },
      AVAILABLE,
      'Show only until Dec 30, then On sale',
    ],
    [
      'next year keeps the year',
      { state: VIEW_ONLY, reason: 'rule', until: JAN_5 },
      HIDDEN,
      'Show only until Jan 5, 2027, then Hidden',
    ],
    [
      'rule state, then on sale',
      { state: PRE_ORDER, reason: 'rule', until: DEC_30 },
      AVAILABLE,
      'Pre-order (set by a rule) until Dec 30, then On sale',
    ],
    [
      'hidden, then a rule state',
      { state: HIDDEN, reason: 'rule', until: DEC_30 },
      PRE_ORDER,
      'Hidden until Dec 30, then Pre-order',
    ],
    // Nothing visible changes on that date, so the date is not mentioned.
    [
      'same state after the date',
      { state: VIEW_ONLY, reason: 'rule', until: DEC_30 },
      VIEW_ONLY,
      null,
    ],
    [
      'same rule state after the date',
      { state: PRE_ORDER, reason: 'rule', until: DEC_30 },
      PRE_ORDER,
      'Pre-order (set by a rule)',
    ],
  ])('%s', (_label, overrides, next, expected) => {
    expect(describeStorefrontStatus(status(overrides), NOW, next)).toBe(expected);
  });

  it('ignores the next state when there is no until', () => {
    expect(describeStorefrontStatus(status(), NOW, HIDDEN)).toBeNull();
  });
});

describe('StorefrontStatusControl', () => {
  it('says Archived for an archived product, not Hidden in Square', () => {
    // Archiving also sets active to false; the resolver reports the archive first.
    renderControl(
      resolveStorefrontStatus(
        { active: false, isArchived: true, visibility: 'PUBLIC', itemState: 'ACTIVE' },
        [],
        NOW
      )
    );
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.queryByText('Hidden in Square, change it there')).not.toBeInTheDocument();
    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled());
  });

  it('shows what happens after the date', () => {
    render(
      <StorefrontStatusControl
        productId="p1"
        productName="Gingerbread"
        status={status({
          state: VIEW_ONLY,
          reason: 'rule',
          until: new Date('2026-12-31T06:00:00Z'),
        })}
        nextState={AVAILABLE}
      />
    );
    expect(screen.getByText(/^Show only until Dec 30(, 2026)?, then On sale$/)).toBeInTheDocument();
  });

  it.each([
    [AVAILABLE, 'On sale'],
    [VIEW_ONLY, 'Show only'],
    [HIDDEN, 'Hidden'],
  ])('selects the option for %s', (state, label) => {
    renderControl(status({ state }));
    expect(option(label)).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1);
  });

  it('selects nothing for pre_order and names the state', () => {
    renderControl(status({ state: PRE_ORDER, reason: 'rule' }));
    expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0);
    expect(screen.getByText('Pre-order (set by a rule)')).toBeInTheDocument();
  });

  it('is disabled when locked', () => {
    renderControl(status({ state: HIDDEN, reason: 'archived', locked: true }));
    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled());
  });

  it('selects optimistically and disables while the request is pending', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderControl(status());
    fireEvent.click(option('Hidden'));

    expect(option('Hidden')).toHaveAttribute('aria-checked', 'true');
    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/products/p1/storefront-status',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ status: 'hidden' }) })
    );
  });

  it('toasts and refreshes on success', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    renderControl(status());
    fireEvent.click(option('Show only'));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalled();
    expect(option('Show only')).not.toBeDisabled();
  });

  it('rolls back, shows the error and refreshes on a failed request', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Status changed elsewhere' }),
    });
    renderControl(status());
    fireEvent.click(option('Hidden'));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith('Status changed elsewhere');
    expect((toast.error as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      mockRefresh.mock.invocationCallOrder[0]
    );
    expect(option('On sale')).toHaveAttribute('aria-checked', 'true');
  });

  it('does nothing when the selected option is clicked', () => {
    renderControl(status());
    fireEvent.click(option('On sale'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('drops the optimistic choice when a new status arrives', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    const { rerender } = renderControl(status());
    fireEvent.click(option('Hidden'));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());

    rerender(
      <StorefrontStatusControl productId="p1" productName="Gingerbread" status={status()} />
    );
    expect(option('On sale')).toHaveAttribute('aria-checked', 'true');
  });

  // Another row's refresh hands every row a new status object while this one is saving.
  describe('a new status while the request is pending', () => {
    const control = (s: StorefrontStatus) => (
      <StorefrontStatusControl productId="p1" productName="Gingerbread" status={s} />
    );
    const startPending = () => {
      let settle!: (response: unknown) => void;
      fetchMock.mockReturnValue(new Promise(resolve => (settle = resolve)));
      const { rerender } = renderControl(status());
      fireEvent.click(option('Hidden'));
      rerender(control(status({ state: VIEW_ONLY })));
      return { settle, rerender };
    };

    it('keeps the pending choice, then shows the server status after a failure', async () => {
      const { settle } = startPending();
      expect(option('Hidden')).toHaveAttribute('aria-checked', 'true');

      settle({ ok: false, status: 409, json: async () => ({ error: 'Status changed elsewhere' }) });
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Status changed elsewhere'));
      expect(mockRefresh).toHaveBeenCalled();
      expect(option('Show only')).toHaveAttribute('aria-checked', 'true');
    });

    it('keeps the pending choice, then shows the server status after a success', async () => {
      const { settle, rerender } = startPending();
      expect(option('Hidden')).toHaveAttribute('aria-checked', 'true');

      settle({ ok: true, json: async () => ({ success: true }) });
      await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
      rerender(control(status({ state: HIDDEN })));
      expect(option('Hidden')).toHaveAttribute('aria-checked', 'true');
      screen.getAllByRole('radio').forEach(radio => expect(radio).toBeEnabled());
    });
  });

  it('links to the advanced rules screen', () => {
    renderControl(status());
    expect(screen.getByRole('link', { name: /advanced rules/i })).toHaveAttribute(
      'href',
      '/admin/products/availability'
    );
  });
});

// The manual status is covering the product's other rules.
describe('StorefrontStatusControl over other rules', () => {
  const LINE = 'Set by you, scheduled dates are off';
  const BUTTON = { name: 'Use scheduled dates' };
  const manualStatus = () => status({ reason: 'rule' });
  const renderCovering = (s: StorefrontStatus = manualStatus()) =>
    render(
      <StorefrontStatusControl productId="p1" productName="Gingerbread" status={s} coversRules />
    );

  it('says so and offers the scheduled dates', () => {
    renderCovering();
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(screen.getByRole('button', BUTTON)).toBeEnabled();
  });

  it('puts the button and the advanced rules link on lines of their own', () => {
    const { container } = renderCovering();
    expect(screen.getByRole('link', { name: 'Advanced rules' })).toBeInTheDocument();
    expect(container).not.toHaveTextContent('·');
  });

  it('shows neither without other rules', () => {
    renderControl(manualStatus());
    expect(screen.queryByText(LINE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', BUTTON)).not.toBeInTheDocument();
  });

  it('removes the manual status, then toasts and refreshes', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, removed: 1 }) });
    renderCovering();
    fireEvent.click(screen.getByRole('button', BUTTON));

    expect(fetchMock).toHaveBeenCalledWith('/api/admin/products/p1/storefront-status', {
      method: 'DELETE',
    });
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalled();
  });

  it('disables the options and the button while the request is pending', () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderCovering();
    fireEvent.click(screen.getByRole('button', BUTTON));

    expect(screen.getByRole('button', BUTTON)).toBeDisabled();
    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled());
  });

  it('shows the error and refreshes on a failed request', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Status changed elsewhere' }),
    });
    renderCovering();
    fireEvent.click(screen.getByRole('button', BUTTON));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith('Status changed elsewhere');
    expect(screen.getByRole('button', BUTTON)).toBeEnabled();
  });

  it('disables the button when locked', () => {
    renderCovering(status({ state: HIDDEN, reason: 'archived', locked: true }));
    expect(screen.getByRole('button', BUTTON)).toBeDisabled();
  });
});
