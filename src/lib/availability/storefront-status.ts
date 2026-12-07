/**
 * Storefront status resolver.
 * The single place that decides whether a product is shown and sellable in the store.
 * Pure: no database access and no logging needed for the result.
 */

import { AvailabilityEngine } from '@/lib/availability/engine';
import { AvailabilityState, type AvailabilityRule } from '@/types/availability';

export interface StorefrontProduct {
  active?: boolean | null;
  isArchived?: boolean | null;
  visibility?: string | null;
  itemState?: string | null;
  isAvailable?: boolean | null;
  isPreorder?: boolean | null;
}

export type StorefrontReason =
  | 'available'
  | 'rule'
  | 'pre_order'
  | 'coming_soon'
  | 'hidden_manually'
  | 'season_ended'
  | 'archived'
  | 'hidden_private'
  | 'inactive_in_square';

export interface StorefrontStatus {
  state: AvailabilityState;
  visible: boolean;
  purchasable: boolean;
  reason: StorefrontReason;
  until?: Date;
  since?: Date;
  /** True when the block comes from Square or archiving and cannot be changed from the admin. */
  locked: boolean;
}

export interface EvaluatedAvailabilitySummary {
  currentState: string;
  appliedRulesCount: number;
}

const PURCHASABLE_STATES: AvailabilityState[] = [
  AvailabilityState.AVAILABLE,
  AvailabilityState.PRE_ORDER,
];

function build(
  state: AvailabilityState,
  reason: StorefrontReason,
  extra: { until?: Date; since?: Date; locked?: boolean } = {}
): StorefrontStatus {
  return {
    state,
    visible: state !== AvailabilityState.HIDDEN,
    purchasable: PURCHASABLE_STATES.includes(state),
    reason,
    locked: extra.locked ?? false,
    ...(extra.until && { until: extra.until }),
    ...(extra.since && { since: extra.since }),
  };
}

function resolveLock(product: StorefrontProduct): StorefrontStatus | null {
  const lock = (reason: StorefrontReason) =>
    build(AvailabilityState.HIDDEN, reason, { locked: true });

  if (product.active === false) return lock('inactive_in_square');
  if (product.isArchived) return lock('archived');
  if (product.itemState === 'INACTIVE' || product.itemState === 'ARCHIVED') {
    return lock('inactive_in_square');
  }
  // The app writes PRIVATE too, so it hides the product but the admin can still change it.
  if (product.visibility === 'PRIVATE') return build(AvailabilityState.HIDDEN, 'hidden_private');
  return null;
}

function latestEndedRule(rules: AvailabilityRule[], now: Date): Date | undefined {
  const ended = rules
    .filter(rule => rule.enabled && rule.endDate && new Date(rule.endDate) < now)
    .map(rule => new Date(rule.endDate as Date));
  if (ended.length === 0) return undefined;
  return new Date(Math.max(...ended.map(date => date.getTime())));
}

// With no applicable rule only isAvailable decides, as the store listing does.
// isPreorder and itemState SEASONAL are ignored here: pre_order and coming_soon
// come only from a rule.
function resolveFromFlags(product: StorefrontProduct, since?: Date): StorefrontStatus {
  if (product.isAvailable) return build(AvailabilityState.AVAILABLE, 'available');
  return since
    ? build(AvailabilityState.HIDDEN, 'season_ended', { since })
    : build(AvailabilityState.HIDDEN, 'hidden_manually');
}

// Rule states can be stored in any case; 'unavailable' is a legacy alias for hidden.
function normalizeState(state: string): AvailabilityState {
  const normalized = state.toLowerCase().replace(/[\s-]/g, '_');
  return (
    normalized === 'unavailable' ? AvailabilityState.HIDDEN : normalized
  ) as AvailabilityState;
}

/**
 * Resolve the storefront status from the product fields and its full rule list.
 * Order: Square/archive locks, then the highest-priority applicable rule, then the flags.
 */
export function resolveStorefrontStatus(
  product: StorefrontProduct,
  rules: AvailabilityRule[],
  now: Date = new Date()
): StorefrontStatus {
  const lock = resolveLock(product);
  if (lock) return lock;

  const applied = rules
    .filter(rule => rule.enabled)
    .sort((a, b) => b.priority - a.priority)
    .find(rule => AvailabilityEngine.isRuleApplicable(rule, now));

  if (applied) {
    const until = applied.endDate ? new Date(applied.endDate) : undefined;
    return build(normalizeState(applied.state), 'rule', { until });
  }

  return resolveFromFlags(product, latestEndedRule(rules, now));
}

/**
 * Resolve from an already computed engine evaluation when the rules are not at hand
 * (client components). The evaluated state is trusted only when a rule was applied;
 * otherwise the engine's default "available" is ignored and the flags decide.
 */
export function resolveFromEvaluatedState(
  product: StorefrontProduct,
  evaluated?: EvaluatedAvailabilitySummary
): StorefrontStatus {
  const lock = resolveLock(product);
  if (lock) return lock;

  if (evaluated?.currentState && evaluated.appliedRulesCount > 0) {
    return build(normalizeState(evaluated.currentState), 'rule');
  }

  return resolveFromFlags(product);
}
