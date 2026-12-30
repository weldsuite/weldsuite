import { usePermissions } from '@weldsuite/permissions/react';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Switch } from '@weldsuite/ui/components/switch';
import { cn } from '@weldsuite/ui/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { countInboxFilters, type FoundOption, type InboxFilterValue } from '../lib/inbox-filter';

/** The Settings back button returns here. */
function rememberSettingsReturn() {
  sessionStorage.setItem('settings-return-url', '/weldcrm/inbox');
}

/** Leads to the workspace's own rules, for who may change them. */
export function RulesLink({ className }: Readonly<{ className?: string }>) {
  const { t } = useI18n();
  const { can } = usePermissions();
  if (!can('settings:manage')) return null;
  return (
    <Link
      href="/settings/apps/weldcrm?tab=inbox"
      onClick={rememberSettingsReturn}
      className={cn('text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground', className)}
    >
      {t.crmInboxRules.manage}
    </Link>
  );
}

/** The Filter button above the list, where WeldMail has it: the kind of signal, and only own customers. */
export function InboxFilter({
  value,
  options,
  onChange,
}: Readonly<{ value: InboxFilterValue; options: FoundOption[]; onChange: (value: InboxFilterValue) => void }>) {
  const { t } = useI18n();
  const copy = t.crmInbox;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <FilterButton count={countInboxFilters(value)}>{t.common.actions.filter}</FilterButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-muted-foreground">{copy.kindFilter}</span>
          <FilterSelect
            value={value.found}
            onChange={(found) => onChange({ ...value, found })}
            options={options}
            allLabel={copy.allKinds}
            ariaLabel={copy.kindFilter}
            className="w-[180px]"
          />
        </div>
        <div className="flex h-8 items-center justify-between gap-3">
          <Label htmlFor="crm-inbox-mine" className="text-sm font-normal text-muted-foreground">
            {copy.mine}
          </Label>
          <Switch id="crm-inbox-mine" checked={value.mine} onCheckedChange={(mine) => onChange({ ...value, mine })} />
        </div>
        <RulesLink className="block" />
      </PopoverContent>
    </Popover>
  );
}
