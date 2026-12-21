/**
 * Manual storefront status set from the admin products table.
 * Pure data, no server imports: the admin UI reads the same table in reverse.
 */

import { AvailabilityState } from '@/types/availability';

/** Reserved name of the one manual rule per product. Shown in the advanced rules screens. */
export const MANUAL_RULE_NAME = 'Manual status (products table)';

/** Highest priority the validators accept, so the manual rule always wins. */
export const MANUAL_RULE_PRIORITY = 1000;

/**
 * Catering products are managed in Square: their pages only check `active`, so a manual
 * status has no effect there. Same rule as isCateringCategory in src/lib/square/sync.ts.
 */
export function isCateringCategory(name: string): boolean {
  const normalized = name.trim().toUpperCase();
  return normalized === 'CATERING' || normalized.startsWith('CATERING-');
}

export const MANUAL_STATUSES = ['on_sale', 'show_only', 'hidden'] as const;

export type ManualStatus = (typeof MANUAL_STATUSES)[number];

export interface ManualStatusEffect {
  ruleState: AvailabilityState;
  isAvailable: boolean;
  /** Set only by the visible statuses; hidden leaves the product visibility untouched. */
  visibility?: 'PUBLIC';
}

export const MANUAL_STATUS_MAP: Record<ManualStatus, ManualStatusEffect> = {
  on_sale: { ruleState: AvailabilityState.AVAILABLE, isAvailable: true, visibility: 'PUBLIC' },
  show_only: { ruleState: AvailabilityState.VIEW_ONLY, isAvailable: true, visibility: 'PUBLIC' },
  hidden: { ruleState: AvailabilityState.HIDDEN, isAvailable: false },
};
