import { AvailabilityEngine } from '@/lib/availability/engine';
import { RuleType, type AvailabilityRule } from '@/types/availability';

/** A rule as the API returns it: `createdAt` is a column the form schema does not include. */
export type StatusRule = AvailabilityRule & { createdAt?: Date | string };

export type RuleStatus =
  | { kind: 'in_effect' }
  | { kind: 'off' }
  | { kind: 'expired'; date: Date }
  | { kind: 'not_started'; date: Date }
  /** Seasonal or time-based rule outside its season or hours. */
  | { kind: 'outside_schedule' }
  /** Applicable, but another rule of the same product wins. */
  | { kind: 'overridden' };

function isApplicable(rule: StatusRule, now: Date): boolean {
  if (!rule.enabled) return false;
  try {
    return AvailabilityEngine.isRuleApplicable(rule, now);
  } catch {
    // The engine applies no rule when a stored schedule is malformed.
    return false;
  }
}

/** Highest priority wins; the storefront queries break ties with the oldest rule. */
function winsOver(a: StatusRule, b: StatusRule): boolean {
  if (a.priority !== b.priority) return a.priority > b.priority;
  if (!a.createdAt || !b.createdAt) return false;
  return new Date(a.createdAt) < new Date(b.createdAt);
}

/**
 * What a rule is doing on the public site right now.
 * `allRules` may include rules of other products; they are ignored.
 */
export function getRuleStatus(
  rule: StatusRule,
  allRules: StatusRule[],
  now: Date = new Date()
): RuleStatus {
  if (!rule.enabled) return { kind: 'off' };

  if (!isApplicable(rule, now)) {
    // Only date range rules are bounded by startDate/endDate in the engine.
    if (rule.ruleType === RuleType.DATE_RANGE) {
      if (rule.startDate && now < new Date(rule.startDate)) {
        return { kind: 'not_started', date: new Date(rule.startDate) };
      }
      if (rule.endDate) return { kind: 'expired', date: new Date(rule.endDate) };
    }
    return { kind: 'outside_schedule' };
  }

  const isOverridden = allRules.some(
    other =>
      other.id !== rule.id &&
      other.productId === rule.productId &&
      winsOver(other, rule) &&
      isApplicable(other, now)
  );
  return { kind: isOverridden ? 'overridden' : 'in_effect' };
}
