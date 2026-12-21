/** WeldHR settings — leave types tab. */

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { usePermissions } from '@weldsuite/permissions/react';
import type { HrLeaveType } from '@weldsuite/app-api-client/domains/weldhr';
import {
  useHrLeaveTypes,
  useCreateHrLeaveType,
  useUpdateHrLeaveType,
  useDeleteHrLeaveType,
} from '@/hooks/queries/use-weldhr-queries';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ListTable, type ListTableAction, type ListTableColumn, type ListTableGroup } from '@weldsuite/ui/components/list-table';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { errorMessage } from '../../components/shared';
import { ColorField } from './color-field';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';

interface FormState {
  id: string | null;
  name: string;
  color: string;
  isPaid: boolean;
  requiresApproval: boolean;
  defaultAllowanceDays: string;
  blockOverAllowance: boolean;
  isActive: boolean;
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  color: '',
  isPaid: true,
  requiresApproval: true,
  defaultAllowanceDays: '',
  blockOverAllowance: false,
  isActive: true,
};

export function LeaveTypesTab() {
  const t = useTranslations();
  const { t: tt, plural } = useI18n();
  const { can } = usePermissions();
  const canManage = can('employees:manage');
  const [includeInactive, setIncludeInactive] = useState(false);
  const { data: leaveTypes, isLoading, error } = useHrLeaveTypes(includeInactive);
  const [form, setForm] = useState<FormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HrLeaveType | null>(null);
  const [search, setSearch] = useState('');

  const items = useMemo(() => {
    const all = leaveTypes ?? [];
    if (!search.trim()) return all;
    const q = search.trim().toLowerCase();
    return all.filter((lt) => lt.name.toLowerCase().includes(q));
  }, [leaveTypes, search]);

  const groups: ListTableGroup<HrLeaveType>[] = [
    { id: 'active', label: t('weldhr.settings.leaveTypes.active'), sortOrder: 1, filter: (i) => i.isActive },
    { id: 'inactive', label: t('weldhr.settings.leaveTypes.inactive'), sortOrder: 2, filter: (i) => !i.isActive },
  ];

  const formatAllowance = (days: number | null) => {
    if (days === null) return t('weldhr.settings.leaveTypes.unlimited');
    return plural(days, tt.weldhr.settings.leaveTypes.daysPerYear);
  };

  const columns: ListTableColumn<HrLeaveType>[] = [
    {
      id: 'name',
      header: t('weldhr.settings.leaveTypes.name'),
      width: 'flex-1',
      cell: (leaveType) => (
        <div className="flex items-center gap-2">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full border"
            style={{ backgroundColor: leaveType.color ?? undefined }}
          />
          <span className="min-w-0 truncate font-medium">{leaveType.name}</span>
        </div>
      ),
    },
    {
      id: 'paid',
      header: t('weldhr.settings.leaveTypes.paid'),
      width: 'w-[70px]',
      cell: (leaveType) => (
        <span className="text-muted-foreground">{leaveType.isPaid ? t('weldhr.common.yes') : t('weldhr.common.no')}</span>
      ),
    },
    {
      id: 'approval',
      header: t('weldhr.settings.leaveTypes.requiresApproval'),
      // Wide enough for the header on one line, in English and Dutch.
      width: 'w-[140px] shrink-0',
      cell: (leaveType) => (
        <span className="text-muted-foreground">
          {leaveType.requiresApproval ? t('weldhr.common.yes') : t('weldhr.common.no')}
        </span>
      ),
    },
    {
      id: 'allowance',
      header: t('weldhr.settings.leaveTypes.allowance'),
      width: 'w-[140px] shrink-0',
      cell: (leaveType) => (
        <span className="tabular-nums">
          {formatAllowance(leaveType.defaultAllowanceDays)}
          {leaveType.overAllowance === 'block' && leaveType.defaultAllowanceDays !== null && (
            <span className="block text-xs text-muted-foreground">{t('weldhr.settings.leaveTypes.blocksOverAllowance')}</span>
          )}
        </span>
      ),
    },
  ];

  const openEdit = (leaveType: HrLeaveType) =>
    setForm({
      id: leaveType.id,
      name: leaveType.name,
      color: leaveType.color ?? '',
      isPaid: leaveType.isPaid,
      requiresApproval: leaveType.requiresApproval,
      defaultAllowanceDays: leaveType.defaultAllowanceDays?.toString() ?? '',
      blockOverAllowance: leaveType.overAllowance === 'block',
      isActive: leaveType.isActive,
    });

  const actions: ListTableAction<HrLeaveType>[] = [
    { id: 'edit', label: t('weldhr.common.edit'), icon: Pencil, onClick: openEdit },
    {
      id: 'delete',
      label: t('weldhr.common.delete'),
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      onClick: setDeleteTarget,
    },
  ];

  return (
    <>
      <div className="space-y-3">
        <div className="flex items-center justify-end gap-2">
          <label className="flex h-8 items-center gap-2 px-1 text-sm">
            <Switch checked={includeInactive} onCheckedChange={setIncludeInactive} />
            <span className="hidden text-muted-foreground md:inline">{t('weldhr.settings.leaveTypes.includeInactive')}</span>
          </label>
          <ExpandingSearchInput value={search} onChange={setSearch} placeholder={t('weldhr.settings.leaveTypes.name')} />
          {canManage && (
            <Button size="sm" onClick={() => setForm({ ...EMPTY_FORM })}>
              <Plus />
              {t('weldhr.settings.leaveTypes.add')}
            </Button>
          )}
        </div>
        {error && <ErrorBanner error={errorMessage(error, '')} />}
        {isLoading ? (
          <PageLoader fullScreen={false} className="min-h-[120px] pb-0" />
        ) : (
          <ListTable
            columns={columns}
            data={items}
            groups={groups}
            // Framed like the other settings lists, and kept as a table (frame and
            // column headers) with one line inside when there is nothing to list.
            className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
            rowKey={(leaveType) => leaveType.id}
            rowLabel={(leaveType) => leaveType.name}
            onRowClick={canManage ? openEdit : undefined}
            actions={canManage ? actions : undefined}
            emptyMessage={<span className="text-sm">{t('weldhr.settings.leaveTypes.emptyTitle')}</span>}
            headerWhenEmpty
          />
        )}
      </div>

      {form && <LeaveTypeDialog form={form} onClose={() => setForm(null)} />}

      {deleteTarget && (
        <DeleteLeaveTypeDialog leaveType={deleteTarget} onClose={() => setDeleteTarget(null)} />
      )}
    </>
  );
}

function LeaveTypeDialog({ form, onClose }: Readonly<{ form: FormState; onClose: () => void }>) {
  const t = useTranslations();
  const createType = useCreateHrLeaveType();
  const updateType = useUpdateHrLeaveType();
  const [state, setState] = useState(form);
  const [failure, setFailure] = useState<string | null>(null);
  const isEdit = Boolean(state.id);
  const pending = createType.isPending || updateType.isPending;

  async function submit() {
    if (!state.name.trim()) return;
    setFailure(null);
    const allowance = state.defaultAllowanceDays.trim();
    const payload = {
      name: state.name.trim(),
      color: state.color.trim() || null,
      isPaid: state.isPaid,
      requiresApproval: state.requiresApproval,
      defaultAllowanceDays: allowance === '' ? null : Number(allowance),
      overAllowance: state.blockOverAllowance ? ('block' as const) : ('allow' as const),
      isActive: state.isActive,
    };
    try {
      if (state.id) {
        await updateType.mutateAsync({ id: state.id, ...payload });
      } else {
        await createType.mutateAsync(payload);
      }
      onClose();
    } catch (err) {
      setFailure(errorMessage(err, t('weldhr.common.saveFailed')));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader className="mb-2">
          <DialogTitle>
            {isEdit ? t('weldhr.settings.leaveTypes.editTitle') : t('weldhr.settings.leaveTypes.addTitle')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <ErrorBanner error={failure} />

          <div className="space-y-1.5">
            <Label htmlFor="leave-name">{t('weldhr.settings.leaveTypes.name')}</Label>
            <Input id="leave-name" value={state.name} onChange={(e) => setState({ ...state, name: e.target.value })} autoFocus />
          </div>

          <ColorField
            id="leave-color"
            label={t('weldhr.settings.leaveTypes.color')}
            value={state.color}
            onChange={(color) => setState({ ...state, color })}
          />

          <div className="space-y-1.5">
            <Label htmlFor="leave-allowance">{t('weldhr.settings.leaveTypes.allowance')}</Label>
            <Input
              id="leave-allowance"
              type="number"
              min={0}
              max={366}
              value={state.defaultAllowanceDays}
              placeholder={t('weldhr.settings.leaveTypes.unlimited')}
              onChange={(e) => setState({ ...state, defaultAllowanceDays: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">{t('weldhr.settings.leaveTypes.allowanceHint')}</p>
          </div>

          {/* Only meaningful with an allowance: unlimited types never run out. */}
          {state.defaultAllowanceDays.trim() !== '' && (
            <div className="flex items-start justify-between gap-4 rounded-md border p-3">
              <div className="space-y-1">
                <Label htmlFor="leave-block">{t('weldhr.settings.leaveTypes.blockOverAllowance')}</Label>
                <p className="text-xs text-muted-foreground">{t('weldhr.settings.leaveTypes.blockOverAllowanceHint')}</p>
              </div>
              <Switch
                id="leave-block"
                checked={state.blockOverAllowance}
                onCheckedChange={(checked) => setState({ ...state, blockOverAllowance: checked })}
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-4 rounded-md border p-3">
            <Label htmlFor="leave-paid">{t('weldhr.settings.leaveTypes.paid')}</Label>
            <Switch id="leave-paid" checked={state.isPaid} onCheckedChange={(checked) => setState({ ...state, isPaid: checked })} />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-md border p-3">
            <Label htmlFor="leave-approval">{t('weldhr.settings.leaveTypes.requiresApproval')}</Label>
            <Switch
              id="leave-approval"
              checked={state.requiresApproval}
              onCheckedChange={(checked) => setState({ ...state, requiresApproval: checked })}
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-md border p-3">
            <Label htmlFor="leave-active">{t('weldhr.settings.leaveTypes.active')}</Label>
            <Switch id="leave-active" checked={state.isActive} onCheckedChange={(checked) => setState({ ...state, isActive: checked })} />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t('weldhr.common.cancel')}
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={pending || !state.name.trim()}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('weldhr.common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteLeaveTypeDialog({ leaveType, onClose }: Readonly<{ leaveType: HrLeaveType; onClose: () => void }>) {
  const t = useTranslations();
  const deleteType = useDeleteHrLeaveType();
  const [failure, setFailure] = useState<string | null>(null);

  return (
    <>
      <ConfirmDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t('weldhr.settings.leaveTypes.deleteTitle')}
        description={t('weldhr.settings.leaveTypes.deleteDescription', { name: leaveType.name })}
        confirmLabel={t('weldhr.common.delete')}
        cancelLabel={t('weldhr.common.cancel')}
        variant="destructive"
        onConfirm={async () => {
          try {
            const result = await deleteType.mutateAsync(leaveType.id);
            if (result.data.archived) {
              toast.info(t('weldhr.settings.leaveTypes.archivedInstead', { name: leaveType.name }));
            }
            onClose();
          } catch (err) {
            setFailure(errorMessage(err, t('weldhr.common.deleteFailed')));
          }
        }}
      />
      <ErrorBanner error={failure} onDismiss={() => setFailure(null)} />
    </>
  );
}
