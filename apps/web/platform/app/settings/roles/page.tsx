
import * as React from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Link, useRouter } from '@/lib/router';
import { Plus, EllipsisVertical, Pencil, Trash2, Crown, Eye } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { toast } from 'sonner';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { Role } from '@/lib/api/types/rbac.types';
import { CreateRoleDialog } from '@/components/settings/create-role-dialog';
import { usePermissions } from '@weldsuite/permissions/react';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { roleDisplayDescription, roleDisplayName } from '@/app/settings/roles/system-role';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

type Translate = ReturnType<typeof useTranslations>;

function matchesRoleFilter(role: Role, filter: ActiveFilter): boolean {
  if (!filter.value || filter.field !== 'kind') return true;
  if (filter.value === 'system') return Boolean(role.isSystemRole);
  if (filter.value === 'custom') return !role.isSystemRole;
  return true;
}

function matchesRoleSearch(role: Role, query: string, t: Translate): boolean {
  if (!query) return true;
  const haystack = [roleDisplayName(role, t), roleDisplayDescription(role, t)].filter(Boolean).join(' ').toLowerCase();
  return haystack.includes(query);
}

function applyRoleFilters(list: Role[], filters: ActiveFilter[], searchQuery: string, t: Translate): Role[] {
  const q = searchQuery.trim().toLowerCase();
  return list.filter(
    (role) => filters.every((filter) => matchesRoleFilter(role, filter)) && matchesRoleSearch(role, q, t),
  );
}

export default function RolesSettingsPage() {
  const t = useTranslations();
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  /** Null until the list has been loaded once. */
  const [loadedRoles, setRoles] = React.useState<Role[] | null>(null);
  const [showCreateDialog, setShowCreateDialog] = React.useState(false);
  const [deletingRole, setDeletingRole] = React.useState<Role | null>(null);
  // Roles are read and written entirely via app-api.
  const { getClient: getAppClient } = useAppApiClient();
  const { can, isOwner } = usePermissions();

  const canManageRoles = can('roles:update') || isOwner;

  const [activeFilters, setActiveFilters] = React.useState<ActiveFilter[]>([]);
  const [searchQuery, setSearchQuery] = React.useState('');

  const filterConfigs: FilterConfig[] = React.useMemo(() => [
    {
      field: 'kind',
      label: t('sweep.settings.roles.kind'),
      filterType: 'select',
      options: [
        { value: 'system', label: t('settings.roles.system') },
        { value: 'custom', label: t('sweep.settings.roles.custom') },
      ],
    },
  ], [t]);

  const filterRoles = React.useCallback(
    (list: Role[]) => applyRoleFilters(list, activeFilters, searchQuery, t),
    [activeFilters, searchQuery, t],
  );

  const loadRoles = React.useCallback(async () => {
    try {
      const client = await getAppClient();
      const result = await client.get<{ data?: Role[] }>('/roles');
      if (result.data) {
        setRoles(result.data);
      }
    } catch (error) {
      console.error('Failed to load roles:', error);
      toast.error(t('sweep.settings.roles.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [getAppClient, t]);

  React.useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  const handleDeleteRole = async () => {
    if (!deletingRole) return;
    try {
      // app-api DELETE /api/roles/:roleId (was api-worker
      // /settings/roles/:roleId). Replies 204; failures throw.
      const client = await getAppClient();
      await client.delete<void>(`/roles/${deletingRole.id}`);
      toast.success(t('sweep.settings.roles.deleted'));
      loadRoles();
    } catch (error) {
      console.error('Failed to delete role:', error);
      toast.error(t('sweep.settings.roles.deleteFailed'));
    } finally {
      setDeletingRole(null);
    }
  };

  if (loading) {
    return <SettingsListPageSkeleton />;
  }

  if (!loadedRoles) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('settings.roles.title')}</h1>
          <p className="text-muted-foreground">{t('settings.roles.description')}</p>
        </div>
        <ErrorState
          message={t('sweep.settings.roles.loadFailed')}
          onRetry={() => {
            setLoading(true);
            void loadRoles();
          }}
        />
      </div>
    );
  }

  const systemRoles = filterRoles(loadedRoles.filter((r) => r.isSystemRole));
  const customRoles = filterRoles(loadedRoles.filter((r) => !r.isSystemRole));
  const visibleCount = systemRoles.length + customRoles.length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('settings.roles.title')}</h1>
        <p className="text-muted-foreground">
          {t('settings.roles.description')}
        </p>
      </div>

      <div className="space-y-3">
        {/* Toolbar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FilterPills
              filters={activeFilters}
              filterConfigs={filterConfigs}
              maxFilters={5}
              onFiltersChange={setActiveFilters}
            />
          </div>

          <div className="flex items-center gap-2">
            <ExpandingSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={t('sweep.settings.roles.searchPlaceholder')} />
            {canManageRoles && (
              <Button
                size="sm"
                className="h-8"
                onClick={() => setShowCreateDialog(true)}
                data-testid="settings-roles-create-btn"
              >
                <Plus className="h-4 w-4 mr-0.5" />
                {t('settings.roles.createRole')}
              </Button>
            )}
          </div>
        </div>

      {/* Roles table */}
      <div className="border rounded-lg overflow-hidden">
        <Table className="min-w-[560px] table-fixed">
          <TableHeader className="[&_tr]:border-border/70">
            <TableRow>
              <TableHead className="w-[38%] text-[13.5px]">{t('sweep.settings.roles.table.role')}</TableHead>
              <TableHead className="text-[13.5px]">{t('sweep.settings.roles.table.description')}</TableHead>
              <TableHead className="w-24 text-right text-[13.5px]">{t('sweep.settings.roles.table.members')}</TableHead>
              <TableHead className="w-12 text-[13.5px]" />
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr]:border-border/70">
            {systemRoles.map((role) => (
              <TableRow
                key={role.id}
                className="group h-10 cursor-pointer hover:bg-muted/50"
                onClick={() => router.push(`/settings/roles/${role.id}`)}
              >
                <TableCell className="py-2">
                  <div className="flex items-center gap-2">
                    <Link href={`/settings/roles/${role.id}`} onClick={(e) => e.stopPropagation()} className="min-w-0 truncate font-medium focus-visible:underline focus-visible:outline-none" title={roleDisplayName(role, t)}>{roleDisplayName(role, t)}</Link>
                    {role.name === 'Owner' && (
                      <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    )}
                    <span className="inline-flex shrink-0 items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-secondary text-secondary-foreground">
                      {t('settings.roles.system')}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal py-2 text-muted-foreground">
                  <span className="line-clamp-2 break-words">{roleDisplayDescription(role, t) || '—'}</span>
                </TableCell>
                <TableCell className="py-2 text-right tabular-nums">
                  {role.memberCount}
                </TableCell>
                <TableCell className="py-2" onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('common.actions.openMenu')}
                        className="h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
                      >
                        <EllipsisVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => router.push(`/settings/roles/${role.id}`)}>
                        <Eye className="mr-0.5 h-4 w-4" />
                        {t('sweep.settings.roles.view')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
            {customRoles.map((role) => (
              <TableRow
                key={role.id}
                className="group h-10 cursor-pointer hover:bg-muted/50"
                onClick={() => router.push(`/settings/roles/${role.id}`)}
              >
                <TableCell className="py-2">
                  <div className="flex">
                    <Link href={`/settings/roles/${role.id}`} onClick={(e) => e.stopPropagation()} className="min-w-0 truncate font-medium focus-visible:underline focus-visible:outline-none" title={roleDisplayName(role, t)}>{roleDisplayName(role, t)}</Link>
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal py-2 text-muted-foreground">
                  <span className="line-clamp-2 break-words">{roleDisplayDescription(role, t) || '—'}</span>
                </TableCell>
                <TableCell className="py-2 text-right tabular-nums">
                  {role.memberCount}
                </TableCell>
                <TableCell className="py-2" onClick={(e) => e.stopPropagation()}>
                  {canManageRoles && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={t('common.actions.openMenu')}
                          className="h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
                        >
                          <EllipsisVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => router.push(`/settings/roles/${role.id}`)}>
                          <Pencil className="mr-0.5 h-4 w-4" />
                          {t('sweep.settings.roles.edit')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => setDeletingRole(role)}
                        >
                          <Trash2 className="mr-0.5 h-4 w-4" />
                          {t('sweep.settings.roles.delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {visibleCount === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                  {t('sweep.settings.roles.noneFound')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      </div>

      {/* Dialogs */}
      <CreateRoleDialog
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        roles={loadedRoles}
        onRoleCreated={() => {
          setShowCreateDialog(false);
          loadRoles();
        }}
      />
      <ConfirmDialog
        open={!!deletingRole}
        onOpenChange={(open) => { if (!open) setDeletingRole(null); }}
        title={t('sweep.settings.roles.deleteRoleTitle')}
        description={t('sweep.settings.roles.deleteRoleDescription', { name: deletingRole?.name })}
        confirmLabel={t('sweep.settings.roles.delete')}
        variant="destructive"
        onConfirm={handleDeleteRole}
      />
    </div>
  );
}
