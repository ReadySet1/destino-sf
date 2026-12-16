'use client';

import { Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  MoreVertical,
  Edit,
  Trash2,
  Eye,
  EyeOff,
  Calendar,
  AlertCircle,
  Clock,
  Package2,
  Settings2,
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { getRuleStatus, type RuleStatus } from '@/lib/availability/rule-status';
import { AvailabilityState, RuleType, type AvailabilityRule } from '@/types/availability';
import {
  getAvailabilityStateColor,
  getAvailabilityStateLabel,
  getRuleProductName,
  getRuleTypeLabel,
  getPriorityColor,
} from '@/lib/availability-helpers';

interface ProductInfo {
  id: string;
  name: string;
  category?: {
    name: string;
  };
}

interface RuleCardProps {
  ruleName: string;
  rules: AvailabilityRule[];
  /** Every loaded rule, to detect when another rule of the same product wins. */
  allRules?: AvailabilityRule[];
  products: Map<string, ProductInfo>;
  onEdit: (rule: AvailabilityRule) => void;
  onDelete: (ruleId: string) => void;
  onToggleEnabled: (rule: AvailabilityRule) => void;
}

interface SingleRuleCardProps extends Omit<RuleCardProps, 'rules' | 'allRules'> {
  rule: AvailabilityRule;
  allRules: AvailabilityRule[];
}

function getStatusLabel(status: RuleStatus, ruleType: RuleType): string {
  switch (status.kind) {
    case 'in_effect':
      return 'In effect';
    case 'off':
      return 'Off';
    case 'expired':
      return `Expired ${format(status.date, 'MMM d, yyyy')}`;
    case 'not_started':
      return `Starts ${format(status.date, 'MMM d, yyyy')}`;
    case 'outside_schedule':
      return ruleType === RuleType.SEASONAL ? 'Out of season' : 'Outside scheduled hours';
    case 'overridden':
      return 'Overridden by another rule';
    case 'product_hidden':
      return 'Product hidden from the store';
  }
}

/** Renders one card per rule, so every action belongs to exactly one product. */
export function RuleCard({ rules, allRules = rules, ...props }: RuleCardProps) {
  return (
    <>
      {rules.map(rule => (
        <SingleRuleCard key={rule.id} rule={rule} allRules={allRules} {...props} />
      ))}
    </>
  );
}

function SingleRuleCard({
  ruleName,
  rule,
  allRules,
  products,
  onEdit,
  onDelete,
  onToggleEnabled,
}: SingleRuleCardProps) {
  const status = getRuleStatus(rule, allRules);
  const inEffect = status.kind === 'in_effect';
  const stateLabel = getAvailabilityStateLabel(rule.state as AvailabilityState);
  const highPriority = rule.priority >= 70;

  // Get icon based on rule type
  const getRuleIcon = (type: RuleType) => {
    switch (type) {
      case RuleType.DATE_RANGE:
      case RuleType.SEASONAL:
        return <Calendar className="w-4 h-4" />;
      case RuleType.TIME_BASED:
        return <Clock className="w-4 h-4" />;
      case RuleType.INVENTORY:
        return <Package2 className="w-4 h-4" />;
      default:
        return <Settings2 className="w-4 h-4" />;
    }
  };

  // Format schedule display
  const getScheduleDisplay = () => {
    if (rule.ruleType === RuleType.SEASONAL && rule.seasonalConfig) {
      const config = rule.seasonalConfig;
      const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      return `${months[config.startMonth - 1]} ${config.startDay} - ${months[config.endMonth - 1]} ${config.endDay}${config.yearly ? ' (Yearly)' : ''}`;
    }

    if (rule.startDate || rule.endDate) {
      const parts = [];
      if (rule.startDate) {
        parts.push(format(new Date(rule.startDate), 'MMM d, yyyy'));
      }
      if (rule.endDate) {
        parts.push(format(new Date(rule.endDate), 'MMM d, yyyy'));
      }
      return parts.join(' → ');
    }

    return 'No date limits';
  };

  return (
    <Card
      className={cn('group hover:shadow-md transition-all duration-200', !inEffect && 'opacity-75')}
    >
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between gap-4">
          {/* On phones the badges go below the text, so the product name is always readable */}
          <div className="flex flex-1 min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            {/* Product, Rule Name & Metadata */}
            <div className="min-w-0 space-y-2 sm:flex-1">
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <h3 className="min-w-0 break-words text-lg font-semibold text-gray-900 sm:truncate">
                  {getRuleProductName(products, rule.productId)}
                </h3>
                {highPriority && (
                  <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">
                    <AlertCircle className="w-3 h-3 mr-1" />
                    High Priority
                  </Badge>
                )}
              </div>

              <p className="text-sm text-gray-600 truncate">{ruleName}</p>

              {/* Schedule & Type */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-600">
                <div className="flex items-center gap-1.5">
                  {getRuleIcon(rule.ruleType as RuleType)}
                  <span>{getRuleTypeLabel(rule.ruleType as RuleType)}</span>
                </div>
                <Separator orientation="vertical" className="h-4" />
                <span>{getScheduleDisplay()}</span>
                {!inEffect && (
                  <>
                    <Separator orientation="vertical" className="h-4" />
                    <span>{stateLabel} when in effect</span>
                  </>
                )}
              </div>
            </div>

            {/* State */}
            <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
              {/* State Badge: only when the public site applies it */}
              {inEffect && (
                <Badge
                  className={cn(
                    'font-semibold',
                    getAvailabilityStateColor(rule.state as AvailabilityState)
                  )}
                >
                  {stateLabel}
                </Badge>
              )}

              {/* Status Badge */}
              <Badge
                variant="outline"
                className={cn(
                  'text-xs',
                  inEffect
                    ? 'bg-green-50 text-green-700 border-green-200'
                    : 'bg-gray-50 text-gray-600 border-gray-200'
                )}
              >
                {inEffect ? <Eye className="w-3 h-3 mr-1" /> : <EyeOff className="w-3 h-3 mr-1" />}
                {getStatusLabel(status, rule.ruleType)}
              </Badge>

              {/* Priority (if not high) */}
              {!highPriority && rule.priority > 0 && (
                <Badge
                  variant="secondary"
                  className={cn('text-xs font-semibold', getPriorityColor(rule.priority))}
                >
                  Priority: {rule.priority}
                </Badge>
              )}
            </div>
          </div>

          {/* Actions Menu: always visible on touch screens, which have no hover */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Actions for ${getRuleProductName(products, rule.productId)}`}
                className="h-8 w-8 shrink-0 transition-opacity focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => onEdit(rule)} className="cursor-pointer">
                <Edit className="h-4 w-4 mr-2" />
                Edit Rule
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onToggleEnabled(rule)} className="cursor-pointer">
                {rule.enabled ? (
                  <>
                    <EyeOff className="h-4 w-4 mr-2" />
                    Disable rule
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4 mr-2" />
                    Enable rule
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => rule.id && onDelete(rule.id)}
                className="cursor-pointer text-red-600 focus:text-red-600"
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Delete Rule
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardHeader>
    </Card>
  );
}
