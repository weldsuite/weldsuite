
import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Search, Loader2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useShiftRangeSelect } from '@/hooks/use-shift-range-select';
import { preventShiftClickTextSelection, withRangeSelected } from '@/lib/range-selection';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useEnrollCustomers } from '@/hooks/queries/use-sequences-queries';
import { getEnrollOutcome, getEnrollSummaryParts } from './enroll-summary';
import { serverMessage } from '../../sequence-errors';
import { QuickAddPersonDialog } from '@/app/weldcrm/people/components/quick-add-person-dialog';
import type { Person } from '@/hooks/queries/use-people-queries';

interface EnrollCustomersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sequenceId: string;
  onComplete: () => void;
}

interface CustomerOption {
  id: string;
  name: string;
  email?: string;
}

/**
 * Shape of a `/people` search row — only the fields this dialog needs.
 * Sequences enroll People directly (the trigger is "Person enrolled" and
 * steps resolve `{{contact.*}}` off the enrollment's person), not Companies.
 */
interface PersonSearchRow {
  id: string;
  displayName?: string;
  fullName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
}

export function EnrollCustomersDialog({
  open,
  onOpenChange,
  sequenceId,
  onComplete,
}: Readonly<EnrollCustomersDialogProps>) {
  const t = useTranslations();
  const { getClient } = useAppApiClient();
  const [search, setSearch] = useState('');
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isSearching, setIsSearching] = useState(false);
  const [isEnrolling, setIsEnrolling] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [createQuery, setCreateQuery] = useState<string | null>(null);

  const fetchCustomers = useCallback(async (query: string) => {
    setIsSearching(true);
    try {
      const client = await getClient();
      // Sequences enroll People — `inCrm=true` matches the WeldCRM People
      // grid's own filter, so mail-only / helpdesk-only identities that were
      // never added to the CRM don't show up here either.
      const searchParam = query?.trim() ? `&search=${encodeURIComponent(query.trim())}` : '';
      const result = await client.get<{ data: PersonSearchRow[] }>(
        `/people?limit=50&inCrm=true${searchParam}`,
      );
      const peopleList = result.data || [];
      const getPersonName = (person: PersonSearchRow): string => {
        if (person.displayName) return person.displayName;
        if (person.fullName) return person.fullName;
        if (person.firstName || person.lastName) return `${person.firstName || ''} ${person.lastName || ''}`.trim();
        return person.email || 'Unknown';
      };
      setCustomers(
        peopleList.map((person) => ({
          id: person.id,
          name: getPersonName(person),
          email: person.email,
        }))
      );
    } catch {
      // Ignore
    } finally {
      setIsSearching(false);
      setHasSearched(true);
    }
  }, [getClient]);

  // Fetch initial customers when dialog opens
  useEffect(() => {
    if (open) {
      fetchCustomers('');
      setSelectedIds(new Set());
      setSearch('');
      setHasSearched(false);
    }
  }, [open, fetchCustomers]);

  // Debounced search
  useEffect(() => {
    if (!open) return;
    const timeout = setTimeout(() => {
      fetchCustomers(search);
    }, 300);
    return () => clearTimeout(timeout);
  }, [search, open, fetchCustomers]);

  const handleToggle = (customerId: string) => {
    const next = new Set(selectedIds);
    if (next.has(customerId)) {
      next.delete(customerId);
    } else {
      next.add(customerId);
    }
    setSelectedIds(next);
  };

  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (customerId) => selectedIds.has(customerId),
    setSelected: (customerIds, on) => setSelectedIds((current) => withRangeSelected(current, customerIds, on)),
  });

  const enrollMutation = useEnrollCustomers();

  const handleEnroll = async () => {
    if (selectedIds.size === 0) return;
    setIsEnrolling(true);
    try {
      const result = await enrollMutation.mutateAsync({
        sequenceId,
        personIds: Array.from(selectedIds),
      });
      const outcome = getEnrollOutcome(result?.data, selectedIds.size);
      const message = getEnrollSummaryParts(outcome)
        .map(({ key, count }) => t(`crm.enrollCustomersDialog.${key}`, { count }))
        .join('. ');
      toast.success(message || t('crm.enrollCustomersDialog.enrollFailed'));
      onComplete();
    } catch (err) {
      toast.error(serverMessage(err, t('crm.enrollCustomersDialog.enrollFailed')));
    } finally {
      setIsEnrolling(false);
    }
  };

  const handlePersonCreated = (person: Person) => {
    const name = person.displayName || person.email || t('sweep.entities.untitledPerson');
    setCustomers((prev) => [{ id: person.id, name, email: person.email ?? undefined }, ...prev.filter((c) => c.id !== person.id)]);
    setSelectedIds((prev) => new Set(prev).add(person.id));
    setSearch('');
  };

  const enrollButtonLabel =
    selectedIds.size !== 1
      ? t('crm.enrollCustomersDialog.enrollButtonPlural', { count: selectedIds.size || 0 })
      : t('crm.enrollCustomersDialog.enrollButton', { count: selectedIds.size });

  const renderCustomerList = () => {
    if (isSearching && !hasSearched) {
      return (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
        </div>
      );
    }
    if (customers.length === 0) {
      return (
        <div className="text-sm text-gray-500 text-center py-8">
          {hasSearched ? t('crm.enrollCustomersDialog.noCustomersFound') : t('crm.enrollCustomersDialog.typeToSearch')}
        </div>
      );
    }
    return customers.map((customer) => (
      <label
        key={customer.id}
        onMouseDown={preventShiftClickTextSelection}
        className={cn(
          'flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50 border-b last:border-b-0 border-gray-200/70 dark:border-border',
          selectedIds.has(customer.id) && 'bg-primary/5'
        )}
      >
        <Checkbox
          checked={selectedIds.has(customer.id)}
          onCheckedChange={() => handleToggle(customer.id)}
          {...checkboxProps(customer.id)}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-gray-900 dark:text-foreground truncate">
            {customer.name}
          </p>
          {customer.email ? (
            <p className="text-xs text-gray-500 truncate">{customer.email}</p>
          ) : (
            <p
              className="text-xs text-amber-600 dark:text-amber-400 truncate"
              title={t('crm.enrollCustomersDialog.noEmailHint')}
            >
              {t('crm.enrollCustomersDialog.noEmail')}
            </p>
          )}
        </div>
      </label>
    ));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('crm.enrollCustomersDialog.dialogTitle')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              placeholder={t('crm.enrollCustomersDialog.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          {search.trim() && (
            <Button
              type="button"
              variant="ghost"
              className="w-full justify-start gap-2 font-normal"
              onClick={() => setCreateQuery(search.trim())}
            >
              <UserPlus className="h-4 w-4 text-muted-foreground" />
              <span className="truncate">
                {t('sweep.entities.createPersonFromSearch', { name: search.trim() })}
              </span>
            </Button>
          )}

          {/* Customer list */}
          <div className="border rounded-md max-h-[300px] overflow-auto">
            {renderCustomerList()}
          </div>

          {selectedIds.size > 0 && (
            <p className="text-sm text-gray-500">
              {selectedIds.size !== 1
                ? t('crm.enrollCustomersDialog.selectedCountPlural', { count: selectedIds.size })
                : t('crm.enrollCustomersDialog.selectedCount', { count: selectedIds.size })}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('crm.enrollCustomersDialog.cancelButton')}
          </Button>
          <Button
            onClick={handleEnroll}
            disabled={selectedIds.size === 0 || isEnrolling}
          >
            {isEnrolling ? (
              <>
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                {t('crm.enrollCustomersDialog.enrollingLabel')}
              </>
            ) : (
              enrollButtonLabel
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
      <QuickAddPersonDialog
        open={createQuery !== null}
        onOpenChange={(next) => {
          if (!next) setCreateQuery(null);
        }}
        initialName={createQuery ?? ''}
        onCreated={handlePersonCreated}
      />
    </Dialog>
  );
}
