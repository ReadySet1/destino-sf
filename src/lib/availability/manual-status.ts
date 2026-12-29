/**
 * Manual storefront status set from the admin products table.
 * No server imports: the admin UI reads the same table in reverse.
 */

import { AvailabilityEngine } from '@/lib/availability/engine';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';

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

// Plain strings too: Prisma returns ruleType as a string, not the RuleType enum.
interface RuleDates {
  ruleType?: string;
  endDate?: Date | string | null;
}

type StoredRule = Pick<AvailabilityRule, 'name' | 'enabled'> &
  RuleDates & { deletedAt?: Date | null };

/**
 * True when a date range rule is past its end date, so it will never apply again.
 * Same boundary as the engine: the rule still applies at the exact end instant. Other rule
 * types recur and the engine ignores their endDate, so they never end here.
 */
export function hasEnded(rule: RuleDates, now: Date): boolean {
  return rule.ruleType === RuleType.DATE_RANGE && !!rule.endDate && new Date(rule.endDate) < now;
}

/**
 * True when the product has its manual rule and at least one other rule that is not deleted,
 * is enabled and has not ended, so removing the manual rule gives the scheduled dates back.
 * The DELETE in src/app/api/admin/products/[id]/storefront-status/route.ts enforces the same test.
 * Not the same test as the POST count in that route: it also counts disabled and ended rules,
 * so isAvailable stays theirs if they are enabled again.
 */
export function coversOtherRules(rules: StoredRule[], now: Date = new Date()): boolean {
  const live = rules.filter(rule => !rule.deletedAt);
  return (
    live.some(rule => rule.name === MANUAL_RULE_NAME) &&
    live.some(rule => rule.name !== MANUAL_RULE_NAME && rule.enabled && !hasEnded(rule, now))
  );
}

/**
 * True when the manual rule is the rule the store applies right now.
 * Same order as resolveStorefrontStatus in src/lib/availability/storefront-status.ts: enabled
 * rules by priority, ties in the given order (the rule queries return the oldest first), the
 * first applicable one wins, and a malformed rule is skipped.
 */
export function manualRuleWins(rules: AvailabilityRule[], now: Date = new Date()): boolean {
  const applied = rules
    .filter(rule => rule.enabled)
    .sort((a, b) => b.priority - a.priority)
    .find(rule => {
      try {
        return AvailabilityEngine.isRuleApplicable(rule, now);
      } catch {
        return false;
      }
    });
  return applied?.name === MANUAL_RULE_NAME;
}
