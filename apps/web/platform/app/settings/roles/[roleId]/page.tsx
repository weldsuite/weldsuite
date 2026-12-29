
import * as React from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useRouter, useParams } from '@/lib/router';
import { useBlocker } from '@tanstack/react-router';
import { Loader2, ChevronLeft } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { FloatingSaveBar } from '@weldsuite/ui/components/floating-save-bar';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Badge } from '@weldsuite/ui/components/badge';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Separator } from '@weldsuite/ui/components/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { toast } from 'sonner';
import { buildAppPermissionCatalog, hasPermission, normalizeAppCode, toAppScopedKeys } from '@weldsuite/permissions';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { RoleDetail, InstallableApp } from '@/lib/api/types/rbac.types';
import { AppIcon } from '@/components/app-icon';
import { roleDisplayName } from '@/app/settings/roles/system-role';
import { usePermissions } from '@weldsuite/permissions/react';
import { cn } from '@/lib/utils';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import {
  PermissionMatrixTable,
  PermissionSectionNav,
  WORKSPACE_SECTION_ID,
  extraPermissionLabel,
  filterSections,
  usePermissionSections,
  type MatrixObject,
  type MatrixPermission,
  type PermissionSection,
} from '@/components/settings/app-permission-matrix';
import {
  roleNameProblem,
  roleNameProblemFromError,
  roleNameProblemKey,
  type RoleNameProblem,
} from '@/components/settings/role-name';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@weldsuite/i18n/plural';
import { useSettingsPageName } from '@/app/settings/page-name';
import { SettingsRoleDetailSkeleton } from '@/app/settings/skeletons';

/** A reserved name typed into the editor; the role's own saved name is never a problem. */
function editedNameProblem(role: RoleDetail | null, name: string, roleId: string): RoleNameProblem | null {
  if (!role || name.trim() === role.name) return null;
  return roleNameProblem(name, [], roleId);
}

/** "3 members · 12 permissions · 4 apps", with the singular wording for a count of one. */
function roleSummary(
  t: ReturnType<typeof useTranslations>,
  memberCount: number,
  permissionCount: number,
  appCount: number,
): string {
  const counted = (count: number, oneKey: string, otherKey: string) =>
    plural(count, { one: t(oneKey), other: t(otherKey, { count }) }, getLocale());
  return [
    counted(memberCount, 'sweep.settings.roleDetail.membersOne', 'sweep.settings.roleDetail.membersOther'),
    counted(permissionCount, 'sweep.settings.roleDetail.permissionsOne', 'sweep.settings.roleDetail.permissionsOther'),
    counted(appCount, 'sweep.settings.roleDetail.appsOne', 'sweep.settings.roleDetail.appsOther'),
  ].join(' · ');
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export default function RoleDetailPage() {
  const t = useTranslations();
  const router = useRouter();
  const params = useParams();
  const roleId = params.roleId as string;

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [role, setRole] = React.useState<RoleDetail | null>(null);
  const [installableApps, setInstallableApps] = React.useState<InstallableApp[]>([]);

  // Form state. Grants are held in the per-app format: a role saved before
  // the per-app migration (`companies:read`) is shown granted in every app
  // that has the object, and is saved back app-qualified.
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  // A name the server rejected (reserved or taken); cleared when the name is edited.
  const [serverNameProblem, setServerNameProblem] = React.useState<RoleNameProblem | null>(null);
  const [initialGrants, setInitialGrants] = React.useState<Set<string>>(new Set());
  const [grantedPermissions, setGrantedPermissions] = React.useState<Set<string>>(new Set());
  const [grantedApps, setGrantedApps] = React.useState<Set<string>>(new Set());
  const [search, setSearch] = React.useState('');
  const [selectedSectionId, setSelectedSectionId] = React.useState(WORKSPACE_SECTION_ID);
  useSettingsPageName(`/settings/roles/${roleId}`, role ? roleDisplayName(role, t) : undefined);
  const { getClient } = useAppApiClient();
  const { can, isOwner } = usePermissions();
  const canManageRoles = can('roles:update') || isOwner;

  const loadData = React.useCallback(async () => {
    try {
      const client = await getClient();
      const [roleResult, appsResult] = await Promise.all([
        client.get<{ data?: RoleDetail }>(`/roles/${roleId}`),
        client.get<{ data?: InstallableApp[] }>('/roles/installable-apps'),
      ]);

      if (roleResult.data) {
        const grants = new Set(toAppScopedKeys(roleResult.data.permissions));
        setRole(roleResult.data);
        setName(roleResult.data.name);
        setDescription(roleResult.data.description || '');
        setInitialGrants(grants);
        setGrantedPermissions(new Set(grants));
        setGrantedApps(new Set(roleResult.data.apps || []));
      } else {
        toast.error(t('sweep.settings.roleDetail.loadFailed'));
        router.push('/settings/roles');
        return;
      }

      if (appsResult.data) {
        setInstallableApps(appsResult.data);
      }
    } catch (error) {
      console.error('Failed to load role:', error);
      toast.error(t('sweep.settings.roleDetail.loadFailed'));
      router.push('/settings/roles');
    } finally {
      setLoading(false);
    }
  }, [roleId, router, getClient, t]);

  React.useEffect(() => {
    loadData();
  }, [loadData]);

  // Reserved names are caught before saving; a duplicate is only known once
  // the server answers.
  const nameProblem = serverNameProblem ?? editedNameProblem(role, name, roleId);
  const nameError = nameProblem ? t(roleNameProblemKey(nameProblem), { name: name.trim() }) : null;

  /** Whether the role was saved; what went wrong is shown before it returns. */
  const handleSave = async (): Promise<boolean> => {
    if (!role?.canModify) return false;
    if (nameProblem) {
      toast.error(t(roleNameProblemKey(nameProblem), { name: name.trim() }));
      return false;
    }

    setSaving(true);
    try {
      const client = await getClient();
      // Single PUT updates name, description, permissions and app grants
      // together. app-api throws on non-2xx, so reaching the toast is success.
      await client.put<{ data?: RoleDetail }>(`/roles/${roleId}`, {
        name: name.trim(),
        description: description.trim() || undefined,
        permissions: Array.from(grantedPermissions),
        apps: Array.from(grantedApps),
      });

      toast.success(t('sweep.settings.roleDetail.updated'));
      void loadData();
      return true;
    } catch (error) {
      const problem = roleNameProblemFromError(error);
      if (problem) {
        setServerNameProblem(problem);
        toast.error(t(roleNameProblemKey(problem), { name: name.trim() }));
        return false;
      }
      console.error('Failed to save role:', error);
      toast.error(error instanceof Error ? error.message : t('sweep.settings.roleDetail.saveFailed'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // Sections (Workspace + one per installed app)
  // -------------------------------------------------------------------------

  const installedCodes = React.useMemo(() => installableApps.map((a) => a.appCode), [installableApps]);
  const sections = usePermissionSections(installedCodes);
  const visibleSections = React.useMemo(() => filterSections(sections, search), [sections, search]);
  const selectedSection =
    visibleSections.find((s) => s.id === selectedSectionId) ?? visibleSections[0] ?? null;

  /** The installable (platform) app code behind a section, if the app can be granted. */
  const installableFor = React.useCallback(
    (section: PermissionSection) =>
      section.app ? installableApps.find((a) => (normalizeAppCode(a.appCode) ?? a.appCode) === section.app) : undefined,
    [installableApps],
  );

  /** Installed apps without a permission matrix: only their access switch. */
  const appsWithoutSection = React.useMemo(() => {
    const withSection = new Set(sections.map((s) => s.app).filter(Boolean));
    return installableApps.filter((a) => !withSection.has(normalizeAppCode(a.appCode) ?? a.appCode));
  }, [installableApps, sections]);

  // Wildcard grants (`weldcrm:*`, `*:read`) cover keys without listing them;
  // such cells show as granted, with the covering pattern in their title.
  const wildcardGrants = React.useMemo(
    () => [...grantedPermissions].filter((k) => k.includes('*')),
    [grantedPermissions],
  );
  const coveringPattern = (key: string) =>
    grantedPermissions.has(key) ? undefined : wildcardGrants.find((p) => hasPermission([p], key));
  const isGranted = (key: string) => grantedPermissions.has(key) || coveringPattern(key) !== undefined;

  /** Every key the editor can grant, across all apps (installed or not). */
  const allCatalogKeys = React.useMemo(() => {
    const catalog = buildAppPermissionCatalog();
    return [...catalog.apps.flatMap((a) => a.objects), ...catalog.workspace].flatMap((o) =>
      o.permissions.map((p) => p.key),
    );
  }, []);

  /**
   * Remove `keys` from a grant set. A wildcard covering any of them is first
   * split into the individual catalog keys it grants, so the rest of what it
   * covered stays granted and the removal actually takes effect.
   */
  const withoutKeys = React.useCallback(
    (grants: Set<string>, keys: string[]): Set<string> => {
      const next = new Set(grants);
      for (const pattern of grants) {
        if (!pattern.includes('*') || !keys.some((k) => hasPermission([pattern], k))) continue;
        next.delete(pattern);
        for (const k of allCatalogKeys) if (hasPermission([pattern], k)) next.add(k);
      }
      for (const k of keys) next.delete(k);
      return next;
    },
    [allCatalogKeys],
  );

  const setKeys = (keys: string[], grant: boolean) => {
    setGrantedPermissions((prev) => {
      if (!grant) return withoutKeys(prev, keys);
      const next = new Set(prev);
      for (const k of keys) next.add(k);
      return next;
    });
  };

  const togglePermission = (key: string) => setKeys([key], !isGranted(key));

  const toggleApp = (appCode: string) => {
    const next = new Set(grantedApps);
    if (next.has(appCode)) next.delete(appCode);
    else next.add(appCode);
    setGrantedApps(next);
  };

  const grantReadOnly = (section: PermissionSection) => {
    const all = section.objects.flatMap((o) => o.all);
    setGrantedPermissions((prev) => {
      const next = withoutKeys(prev, all.filter((p) => p.action !== 'read').map((p) => p.key));
      for (const p of all) if (p.action === 'read') next.add(p.key);
      return next;
    });
  };

  /** Mirror another app's grants for the objects both apps expose. */
  const copyFromApp = (section: PermissionSection, sourceApp: string) => {
    if (!section.app) return;
    setGrantedPermissions((prev) => {
      const sourceGrants = [...prev];
      const grant: string[] = [];
      const revoke: string[] = [];
      for (const object of section.objects) {
        for (const p of object.all) {
          const source = `${sourceApp}:${object.object}:${p.action}`;
          (hasPermission(sourceGrants, source) ? grant : revoke).push(p.key);
        }
      }
      const next = withoutKeys(prev, revoke);
      for (const k of grant) next.add(k);
      return next;
    });
  };

  /** Apps sharing at least one object with the section — valid "copy from" sources. */
  const copySources = (section: PermissionSection) => {
    const objects = new Set(section.objects.map((o) => o.object));
    return sections.filter(
      (s) => s.app && s.id !== section.id && s.objects.some((o) => objects.has(o.object)),
    );
  };

  /** Puts the name, description, permissions and apps back as the role has them. */
  const discardChanges = () => {
    if (!role) return;
    setName(role.name);
    setDescription(role.description || '');
    setServerNameProblem(null);
    setGrantedPermissions(new Set(initialGrants));
    setGrantedApps(new Set(role.apps || []));
  };

  const hasChanges = React.useMemo(() => {
    if (!role) return false;
    return (
      name !== role.name ||
      description !== (role.description || '') ||
      !areSetsEqual(grantedPermissions, initialGrants) ||
      !areSetsEqual(grantedApps, new Set(role.apps || []))
    );
  }, [role, name, description, grantedPermissions, initialGrants, grantedApps]);

  const { proceed, reset, status } = useBlocker({
    shouldBlockFn: () => hasChanges && !saving,
    withResolver: true,
    enableBeforeUnload: hasChanges,
  });
  const blocked = status === 'blocked';

  const handleSaveAndProceed = async () => {
    // Not saved: stay on the page with the changes still in it.
    if (await handleSave()) proceed?.();
    else reset?.();
  };

  if (loading) return <SettingsRoleDetailSkeleton />;
  if (!role) return null;

  const editable = canManageRoles && role.canModify;

  const linkButton = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="ghost"
      className="h-auto px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-2 transition-colors whitespace-nowrap"
      onClick={onClick}
    >
      {label}
    </Button>
  );

  const renderCheckbox = (perm: MatrixPermission, ariaLabel: string) => {
    const pattern = coveringPattern(perm.key);
    return (
      <Checkbox
        checked={isGranted(perm.key)}
        onCheckedChange={() => togglePermission(perm.key)}
        disabled={!editable}
        className="h-4 w-4"
        aria-label={ariaLabel}
        title={pattern ? t('sweep.settings.appPermissions.grantedByPattern', { pattern }) : perm.description ?? perm.label}
      />
    );
  };

  const rowAction = (object: MatrixObject) => {
    if (!editable || object.all.length === 0) return null;
    const keys = object.all.map((p) => p.key);
    const allGranted = keys.every(isGranted);
    return linkButton(
      allGranted ? t('sweep.settings.roleDetail.revokeAll') : t('sweep.settings.roleDetail.grantAll'),
      () => setKeys(keys, !allGranted),
    );
  };

  const sectionBadge = (section: PermissionSection) =>
    `${section.keys.filter(isGranted).length}/${section.keys.length}`;

  // An app counts when the role can open it or may do anything in it: the built-in
  // roles hold permissions in every app without an access switch.
  const reachedAppCount = installableApps.filter((app) => {
    if (grantedApps.has(app.appCode)) return true;
    const code = normalizeAppCode(app.appCode) ?? app.appCode;
    return sections.some((section) => section.app === code && section.keys.some(isGranted));
  }).length;

  const selectedInstallable = selectedSection ? installableFor(selectedSection) : undefined;
  const sources = selectedSection?.app ? copySources(selectedSection) : [];

  // Laid out like the App Store: a centred frame (1150px) with the apps in a
  // column on the left and the role beside it. From `lg` both columns scroll
  // on their own, so a long app list never pushes the matrix down; below it
  // the apps run across the top. The outer tracks centre the frame while the
  // role column (and its scrollbar) still reaches the right edge.
  // `SettingsRoleDetailSkeleton` draws the same grid.
  return (
    <div className="lg:grid lg:h-full lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,878px)_minmax(0,1fr)]">
      <aside className="border-b border-border px-4 py-4 lg:col-start-2 lg:overflow-y-auto lg:overscroll-contain lg:border-b-0 lg:border-r lg:py-6 lg:pl-8 lg:pr-0">
        <h2 className="mb-4 text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
          {t('sweep.settings.appPermissions.sectionsLabel')}
        </h2>
        <div className="lg:-ml-3 lg:mr-3">
          <PermissionSectionNav
            sections={visibleSections}
            selectedId={selectedSection?.id ?? ''}
            onSelect={setSelectedSectionId}
            badge={sectionBadge}
            size="lg"
          />
        </div>
      </aside>

      <div className="min-w-0 lg:col-span-2 lg:col-start-3 lg:overflow-y-auto">
        <div className="max-w-[878px] space-y-8 p-4 pb-8 md:p-6 md:pb-8 lg:pl-8">
          {/* Back Link */}
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push('/settings/roles')}
            className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4 mr-1" />
            {t('sweep.settings.roleDetail.back')}
          </Button>

          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight break-words">{roleDisplayName(role, t)}</h1>
                {role.isSystemRole && (
                  <Badge variant="outline" className="text-xs rounded-sm border-0 bg-muted text-muted-foreground">
                    {t('settings.roles.system')}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {roleSummary(t, role.memberCount, grantedPermissions.size, reachedAppCount)}
              </p>
            </div>
          </div>

          {/* Role info */}
          {editable && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="name">{t('sweep.settings.roleDetail.nameLabel')}</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setServerNameProblem(null);
                  }}
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? 'role-name-error' : undefined}
                />
                {nameError && (
                  <p id="role-name-error" className="text-xs text-destructive">
                    {nameError}
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="description">{t('sweep.settings.roleDetail.descriptionLabel')}</Label>
                <Input id="description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('sweep.settings.roleDetail.optionalPlaceholder')} />
              </div>
            </div>
          )}

          <Separator />

          {/* Permissions of the app picked in the apps column: one matrix per app. The
              search stays in this row even when nothing matches, so it can be cleared. */}
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-end gap-3">
              <div className="flex flex-wrap items-center gap-1">
                {editable && selectedSection && selectedSection.keys.length > 0 && (
                  <>
                    {linkButton(t('sweep.settings.roleDetail.grantAll'), () => setKeys(selectedSection.keys, true))}
                    {linkButton(t('sweep.settings.appPermissions.readOnly'), () => grantReadOnly(selectedSection))}
                    {linkButton(t('sweep.settings.roleDetail.revokeAll'), () => setKeys(selectedSection.keys, false))}
                    {sources.length > 0 && (
                      <Select value="" onValueChange={(app) => copyFromApp(selectedSection, app)}>
                        <SelectTrigger className="h-7 w-auto gap-1 border-0 px-1.5 text-[11px] text-muted-foreground shadow-none hover:text-foreground">
                          <SelectValue placeholder={t('sweep.settings.appPermissions.copyFrom')} />
                        </SelectTrigger>
                        <SelectContent>
                          {sources.map((s) => (
                            <SelectItem key={s.id} value={s.app ?? s.id}>
                              {t('sweep.settings.appPermissions.copyFromApp', { app: s.label })}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </>
                )}
                <div className="ml-1">
                  <ExpandingSearchInput value={search} onChange={setSearch} placeholder={t('sweep.settings.roleDetail.searchPermissionsPlaceholder')} />
                </div>
              </div>
            </div>

            {!selectedSection ? (
              <p className="text-sm text-muted-foreground">{t('sweep.settings.roleDetail.noPermissionsMatch', { query: search })}</p>
            ) : (
              <>
                {/* Opening the app — members with this role get it without per-user assignment. */}
                {selectedInstallable && (
                  <label
                    className={cn(
                      'flex items-center gap-3 rounded-md border border-border/70 px-3 py-2.5',
                      editable ? 'cursor-pointer hover:bg-muted/40' : 'cursor-default',
                    )}
                  >
                    <Checkbox
                      checked={grantedApps.has(selectedInstallable.appCode)}
                      onCheckedChange={() => editable && toggleApp(selectedInstallable.appCode)}
                      disabled={!editable}
                      className="h-4 w-4"
                    />
                    <span className="text-sm">
                      {t('sweep.settings.appPermissions.canOpenApp', { app: selectedSection.label })}
                    </span>
                  </label>
                )}

                <PermissionMatrixTable
                  objects={selectedSection.objects}
                  size="lg"
                  rowAction={rowAction}
                  renderCell={(perm, object, actionLabel) =>
                    renderCheckbox(
                      perm,
                      t('sweep.settings.roleDetail.actionObjectLabel', { action: actionLabel, object: object.objectName }),
                    )
                  }
                  renderExtra={(perm, object) => (
                    <label className={cn('flex items-center gap-1.5 text-sm', editable ? 'cursor-pointer' : 'cursor-default')}>
                      {renderCheckbox(perm, `${extraPermissionLabel(perm, object, t)} ${object.objectName}`)}
                      <span className="text-muted-foreground">{extraPermissionLabel(perm, object, t)}</span>
                    </label>
                  )}
                />
              </>
            )}
          </div>

          {/* Installed apps without a permission matrix — access switch only. */}
          {appsWithoutSection.length > 0 && (
            <>
              <Separator />
              <div>
                <h2 className="text-sm font-semibold text-muted-foreground">{t('sweep.settings.appPermissions.otherApps')}</h2>
                <p className="text-xs text-muted-foreground mt-1">{t('sweep.settings.roleDetail.appsDescription')}</p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {appsWithoutSection.map((app) => {
                    const checked = grantedApps.has(app.appCode);
                    return (
                      <label
                        key={app.appCode}
                        className={cn(
                          'flex items-center gap-3 rounded-md border border-border/70 px-3 py-2.5 transition-colors',
                          editable ? 'cursor-pointer hover:bg-muted/40' : 'cursor-default',
                          checked && 'bg-muted/30',
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => editable && toggleApp(app.appCode)}
                          disabled={!editable}
                          className="h-4 w-4"
                          aria-label={t('sweep.settings.roleDetail.grantAppLabel', { name: app.appName })}
                        />
                        <AppIcon icon={app.appCode} className="h-5 w-5 shrink-0" />
                        <span className="text-sm font-medium">{app.appName}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {editable && (
            <FloatingSaveBar
              dirty={hasChanges}
              saving={saving}
              saveDisabled={Boolean(nameProblem)}
              onSave={() => void handleSave()}
              onCancel={discardChanges}
              saveLabel={t('sweep.settings.roleDetail.saveChanges')}
            />
          )}

          <Dialog
            open={blocked}
            onOpenChange={(open) => {
              if (!open && reset) reset();
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('sweep.settings.roleDetail.unsavedChangesTitle')}</DialogTitle>
                <DialogDescription>
                  {t('sweep.settings.roleDetail.unsavedChangesDescription')}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2 sm:gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => proceed?.()}
                  disabled={saving}
                >
                  {t('sweep.settings.roleDetail.discard')}
                </Button>
                <Button
                  type="button"
                  onClick={handleSaveAndProceed}
                  disabled={saving || !editable}
                >
                  {saving ? (
                    <>
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      {t('sweep.settings.roleDetail.savingEllipsis')}
                    </>
                  ) : (
                    t('sweep.settings.roleDetail.saveChanges')
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  );
}

function areSetsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}
