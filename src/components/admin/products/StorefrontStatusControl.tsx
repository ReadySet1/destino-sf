'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  MANUAL_STATUSES,
  MANUAL_STATUS_MAP,
  type ManualStatus,
} from '@/lib/availability/manual-status';
import type { StorefrontStatus } from '@/lib/availability/storefront-status';
import { AvailabilityState } from '@/types/availability';
import { cn } from '@/lib/utils';

const TIME_ZONE = 'America/Los_Angeles';

const OPTION_LABELS: Record<ManualStatus, string> = {
  on_sale: 'On sale',
  show_only: 'Show only',
  hidden: 'Hidden',
};

// MANUAL_STATUS_MAP read in reverse: the resolver state the store uses picks the option.
const STATUS_BY_STATE = new Map<AvailabilityState, ManualStatus>(
  MANUAL_STATUSES.map(status => [MANUAL_STATUS_MAP[status].ruleState, status])
);

const OTHER_STATE_LABELS: Partial<Record<AvailabilityState, string>> = {
  [AvailabilityState.PRE_ORDER]: 'Pre-order',
  [AvailabilityState.COMING_SOON]: 'Coming soon',
  [AvailabilityState.SOLD_OUT]: 'Sold out',
  [AvailabilityState.RESTRICTED]: 'Restricted',
};

function zonedYear(date: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric' }).format(date);
}

function stateLabel(state: AvailabilityState): string | undefined {
  const option = STATUS_BY_STATE.get(state);
  return option ? OPTION_LABELS[option] : OTHER_STATE_LABELS[state];
}

function formatDate(date: Date, withYear: boolean): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    month: 'short',
    day: 'numeric',
    ...(withYear && { year: 'numeric' }),
  }).format(date);
}

/**
 * The one plain-language line shown under the options, or null when the option says it all.
 * `nextState` is what the store shows right after `status.until`.
 */
export function describeStorefrontStatus(
  status: StorefrontStatus,
  now: Date = new Date(),
  nextState?: AvailabilityState
): string | null {
  if (status.reason === 'inactive_in_square') return 'Hidden in Square, change it there';
  if (status.reason === 'archived') return 'Archived';
  if (status.reason === 'season_ended' && status.since) {
    const since = new Date(status.since);
    return `Hidden since ${formatDate(since, zonedYear(since) !== zonedYear(now))}, season ended`;
  }

  const other = OTHER_STATE_LABELS[status.state];
  if (status.until && nextState) {
    // Nothing visible changes on that date, so it is not mentioned.
    if (nextState === status.state) return other ? `${other} (set by a rule)` : null;
    const current = other ? `${other} (set by a rule)` : stateLabel(status.state);
    const next = stateLabel(nextState);
    if (current && next) {
      const end = new Date(status.until);
      return `${current} until ${formatDate(end, zonedYear(end) !== zonedYear(now))}, then ${next}`;
    }
  }

  const until = status.until ? formatDate(new Date(status.until), true) : null;
  if (other) return `${other} (set by a rule)${until ? `, until ${until}` : ''}`;
  return until ? `Until ${until}` : null;
}

interface StorefrontStatusControlProps {
  productId: string;
  productName: string;
  status: StorefrontStatus;
  /** What the store shows right after status.until, computed by the page. */
  nextState?: AvailabilityState;
  /** The manual status is in effect over the product's other rules, computed by the page. */
  coversRules?: boolean;
}

export function StorefrontStatusControl({
  productId,
  productName,
  status,
  nextState,
  coversRules = false,
}: StorefrontStatusControlProps) {
  const router = useRouter();
  const [override, setOverride] = useState<ManualStatus | null>(null);
  const [pending, setPending] = useState(false);
  // Read by the effect below without making it re-run when the request ends.
  const pendingRef = useRef(false);

  // A new status object (after router.refresh) replaces any optimistic choice, except while
  // this row's request is pending: another row's refresh must not clear it. Once the request
  // ends, a failure clears the choice itself and a success keeps it until its own refresh lands.
  useEffect(() => {
    if (!pendingRef.current) setOverride(null);
  }, [status]);

  const selected = override ?? STATUS_BY_STATE.get(status.state) ?? null;
  // A manual status has no reason line of its own, so this one never hides another.
  const line = coversRules
    ? 'Set by you, scheduled dates are off'
    : describeStorefrontStatus(status, new Date(), nextState);
  const disabled = status.locked || pending;

  const choose = async (next: ManualStatus) => {
    if (disabled || next === selected) return;
    setOverride(next);
    pendingRef.current = true;
    setPending(true);
    try {
      const response = await fetch(`/api/admin/products/${productId}/storefront-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Could not change the status');
      }
      toast.success(`${productName}: ${OPTION_LABELS[next]}`);
    } catch (error) {
      setOverride(null);
      toast.error(error instanceof Error ? error.message : 'Could not change the status');
    } finally {
      pendingRef.current = false;
      setPending(false);
      // Also after a failure (e.g. a 409), so the row shows what the server holds now.
      router.refresh();
    }
  };

  // Removes the manual status, so the product's other rules decide again.
  const restoreScheduledDates = async () => {
    if (disabled) return;
    pendingRef.current = true;
    setPending(true);
    try {
      const response = await fetch(`/api/admin/products/${productId}/storefront-status`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Could not change the status');
      }
      toast.success(`${productName}: scheduled dates`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change the status');
    } finally {
      pendingRef.current = false;
      setPending(false);
      router.refresh();
    }
  };

  return (
    <div className="space-y-1">
      <div
        role="radiogroup"
        aria-label={`Storefront status for ${productName}`}
        className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5"
      >
        {MANUAL_STATUSES.map(option => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected === option}
            disabled={disabled}
            onClick={() => choose(option)}
            className={cn(
              'px-2 py-1 text-xs font-medium rounded-md transition-colors',
              selected === option
                ? 'bg-white text-gray-900 shadow-sm'
                : 'text-gray-600 hover:text-gray-900',
              disabled && 'cursor-not-allowed opacity-60'
            )}
          >
            {OPTION_LABELS[option]}
          </button>
        ))}
      </div>
      {line && <p className="text-xs text-gray-500 whitespace-normal">{line}</p>}
      <div className="flex flex-col items-start gap-0.5 text-xs">
        {coversRules && (
          <button
            type="button"
            disabled={disabled}
            onClick={restoreScheduledDates}
            className={cn(
              'text-indigo-600 hover:text-indigo-900',
              disabled && 'cursor-not-allowed opacity-60'
            )}
          >
            Use scheduled dates
          </button>
        )}
        <Link href="/admin/products/availability" className="text-indigo-600 hover:text-indigo-900">
          Advanced rules
        </Link>
      </div>
    </div>
  );
}
