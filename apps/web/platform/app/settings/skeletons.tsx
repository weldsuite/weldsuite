import { useLocation } from '@tanstack/react-router';
import {
  AppHeaderSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FieldGridSkeleton,
  FormSkeleton,
  ScreenSkeleton,
  SettingRowSkeleton,
  SettingsPageSkeleton,
  SettingsSectionSkeleton,
  SkeletonText,
  TableSkeleton,
  TabsSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';
import { getContentWrapperClassName } from './content-wrapper';

/*
 * Workspace settings skeletons (everything outside Settings → Apps). Each is
 * its route's `pendingComponent` and what the page shows until its first data
 * arrives; it covers only the content column, the Settings layout draws the
 * header around it (`SettingsChromeSkeleton`). Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/**
 * The Settings layout (`/settings`): the module header bar, then the content
 * column (`getContentWrapperClassName`) with the opened page's own skeleton in
 * it. The side nav is the shell's sidebar, which is already on screen.
 */
export function SettingsChromeSkeleton() {
  const pathname = useLocation({ select: (location) => location.pathname });
  return (
    <ScreenSkeleton>
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <div className={getContentWrapperClassName(pathname)}>
          <MatchedScreenSkeleton />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The `text-2xl` title and its description line that every settings page starts with. */
function SettingsTitle({ badge = false, action = false }: Readonly<{ badge?: boolean; action?: boolean }>) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-3">
          <Skeleton className="h-8 w-48 max-w-full" />
          {badge && <Skeleton className="h-5 w-16 rounded-full" />}
        </div>
        <Skeleton className="h-5 w-80 max-w-full" />
      </div>
      {action && <Skeleton className="h-8 w-24 shrink-0" />}
    </div>
  );
}

/** The filter pill, the search and the add button above a settings list. */
function SettingsToolbar({ create = true }: Readonly<{ create?: boolean }>) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Skeleton className="h-8 w-20" />
      <div className="flex items-center gap-2">
        <Skeleton className="size-8" />
        {create && <Skeleton className="h-8 w-28" />}
      </div>
    </div>
  );
}

/** A bordered table, as the settings lists frame theirs. */
function SettingsTable({ columns = 3, rows = 6 }: Readonly<{ columns?: number; rows?: number }>) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <TableSkeleton columns={columns} rows={rows} avatar={false} rowActions />
    </div>
  );
}

/** A heading with its description and a block of content below, as a section of a settings form. */
function FormSection({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        {children}
      </div>
      <div className="h-px bg-border" />
    </>
  );
}

/** Profile (`/settings`): avatar and fields, then the working hours. */
export function SettingsProfileSkeleton() {
  return (
    <ScreenSkeleton className="space-y-12">
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Skeleton className="size-16 shrink-0 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-8 w-28" />
          </div>
        </div>
        <FormSkeleton fields={5} actions={false} />
      </div>
      <div className="h-px bg-border" />
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={`day-${i}`} className="flex items-center gap-4">
            <Skeleton className="h-5 w-9 rounded-full" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="ml-auto h-9 w-40" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Workspace general and business details (`/settings/general`, `/settings/business`): title, then the stacked sections. */
export function SettingsGeneralSkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <SettingsTitle />
      <FormSection>
        <Skeleton className="h-9 w-full" />
      </FormSection>
      <FormSection>
        <Skeleton className="h-9 w-full" />
      </FormSection>
      <FormSection>
        <div className="flex items-center gap-4">
          <Skeleton className="size-16 shrink-0 rounded-lg" />
          <Skeleton className="h-8 w-28" />
        </div>
      </FormSection>
      <FormSection>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </FormSection>
      <FormSkeleton fields={4} />
    </ScreenSkeleton>
  );
}

/**
 * A page of switches and selects under a title: notifications, privacy,
 * advanced, export, desktop, feedback and similar preference pages.
 */
export function SettingsPreferencesSkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <SettingsTitle />
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="space-y-5 rounded-md border border-border/70 p-4">
          <SettingRowSkeleton />
          <SettingRowSkeleton />
          <SettingRowSkeleton />
        </div>
      </div>
      <SettingsSectionSkeleton rows={3} />
    </ScreenSkeleton>
  );
}

/** Appearance (`/settings/appearance`): the three theme previews, then the font size. */
export function SettingsAppearanceSkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <SettingsTitle />
      <div className="space-y-4">
        <Skeleton className="h-6 w-24" />
        <div className="grid grid-cols-3 gap-4">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={`theme-${i}`} className="aspect-[200/105] w-full rounded-xl" />
          ))}
        </div>
      </div>
      <SettingsSectionSkeleton rows={2} />
    </ScreenSkeleton>
  );
}

/**
 * A settings list under a title: team, roles, API keys, webhooks, shortcuts,
 * custom fields, object templates, activity log and legal entities.
 */
export function SettingsListPageSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6">
      <SettingsTitle />
      <div className="space-y-3">
        <SettingsToolbar />
        <SettingsTable columns={3} rows={7} />
      </div>
    </ScreenSkeleton>
  );
}

/** The table area of a settings list, for a page that draws its title itself (entities tab, legal entities). */
export function SettingsTableBodySkeleton() {
  return (
    <ScreenSkeleton className="space-y-3">
      <SettingsToolbar />
      <SettingsTable columns={3} rows={5} />
    </ScreenSkeleton>
  );
}

/** Entities (`/settings/entities`): title, the tabs, then the entity table. */
export function SettingsEntitiesSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6">
      <SettingsTitle />
      <TabsSkeleton count={2} />
      <SettingsTable columns={3} rows={4} />
    </ScreenSkeleton>
  );
}

/** Add or edit an entity (`/settings/entities/add`, `/$id/edit`): title, then a long form. */
export function SettingsEntityFormSkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <SettingsTitle />
      <FormSkeleton fields={6} />
    </ScreenSkeleton>
  );
}

/** Brand kit and other single-form pages (`/settings/brand-kit`): title, logo, colours and fields. */
export function SettingsFormPageSkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <SettingsTitle />
      <div className="flex items-center gap-4">
        <Skeleton className="size-20 shrink-0 rounded-lg" />
        <Skeleton className="h-8 w-28" />
      </div>
      <FormSkeleton fields={5} />
    </ScreenSkeleton>
  );
}

/**
 * Role detail (`/settings/roles/$roleId`): the apps column, then back button,
 * title, name fields and the permission matrix, in the page's grid. Save is in
 * the floating save bar, which shows only once something changed.
 */
export function SettingsRoleDetailSkeleton() {
  return (
    <ScreenSkeleton className="lg:grid lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,878px)_minmax(0,1fr)]">
      <div className="border-b border-border px-4 py-4 lg:col-start-2 lg:border-b-0 lg:border-r lg:py-6 lg:pl-8 lg:pr-3">
        <Skeleton className="mb-4 h-3 w-12" />
        <div className="flex gap-1 overflow-hidden lg:flex-col">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={`app-${i}`} className="h-9 w-28 shrink-0 lg:w-full" />
          ))}
        </div>
      </div>
      <div className="min-w-0 lg:col-span-2 lg:col-start-3">
        <div className="max-w-[878px] space-y-8 p-4 md:p-6 lg:pl-8">
          <Skeleton className="h-9 w-28" />
          <SettingsTitle />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
          <div className="overflow-hidden rounded-lg border">
            <TableSkeleton columns={6} rows={9} avatar={false} dense />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A team member (`/settings/team/$memberId`): the full-width member panel, header and details. */
export function SettingsMemberSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton className="mx-auto max-w-3xl">
        <DetailHeaderSkeleton leading="avatar" actions={2} />
        <FieldGridSkeleton rows={6} />
        <div className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <SettingRowSkeleton control="select" />
          <SettingRowSkeleton control="select" />
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Legal entity detail (`/settings/legal-entities/$id`): record header, tabs, details. */
export function SettingsLegalEntityDetailSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back badges={1} actions={2} />
        <TabsSkeleton count={4} />
        <FieldGridSkeleton rows={8} />
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Billing (`/settings/billing`): title, the current plan card, usage, then invoices. */
export function SettingsBillingSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-10">
      <SettingsTitle />
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <div className="flex items-center justify-between rounded-xl border p-4">
          <div className="space-y-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-5 w-20 rounded-sm" />
          </div>
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <div className="space-y-4">
        <Skeleton className="h-5 w-24" />
        <div className="space-y-5 rounded-xl border p-4">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
      <div className="space-y-3">
        <Skeleton className="h-5 w-24" />
        <SettingsTable columns={3} rows={4} />
      </div>
    </ScreenSkeleton>
  );
}

/** Plans (`/settings/plans`): the billing toggle and the plan cards, in the page's wider column. */
export function SettingsPlansSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-5xl space-y-6">
      <SettingsTitle />
      <div className="flex justify-center">
        <Skeleton className="h-9 w-48 rounded-full" />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={`plan-${i}`} className="space-y-4 rounded-xl border p-5">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-8 w-32" />
            <div className="space-y-2.5">
              {Array.from({ length: 5 }, (_unused, j) => (
                <Skeleton key={`feature-${j}`} className="h-4 w-full" />
              ))}
            </div>
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** AI settings (`/settings/ai`): a `SettingsPage` with its sections. */
export function SettingsAiSkeleton() {
  return (
    <ScreenSkeleton>
      <SettingsPageSkeleton sections={3} rows={2} />
    </ScreenSkeleton>
  );
}

/** Outside-EU services and other pages of stacked cards (`max-w-4xl`). */
export function SettingsStepsSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-8">
      <SettingsTitle badge />
      <div className="space-y-4">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={`step-${i}`} className="space-y-3 rounded-xl border p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-64 max-w-full" />
              </div>
              <Skeleton className="h-8 w-24 shrink-0" />
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/**
 * Single sign-on (`/settings/sso`): the title with its status, then the setup
 * steps as `StepCard` draws them: a numbered circle with a line down to the
 * next step, and the step's title, description and first control beside it.
 */
export function SettingsSsoSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-8">
      <SettingsTitle badge />
      <div>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={`step-${i}`} className="group/step flex gap-4">
            <div className="flex flex-col items-center">
              <Skeleton className="size-6 shrink-0 rounded-full" />
              <div className="my-2 w-px flex-1 bg-border group-last/step:hidden" />
            </div>
            <div className="min-w-0 flex-1 space-y-4 pb-10 group-last/step:pb-0">
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-4 w-80 max-w-full" />
              </div>
              <Skeleton className="h-9 w-full max-w-md" />
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/**
 * Security (`/settings/security`): the identity provider section, in the
 * settings column like the page.
 */
export function SettingsSecuritySkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <div className="space-y-3">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-9 w-40" />
      </div>
    </ScreenSkeleton>
  );
}

/** Custom objects (`/settings/custom-objects`): title and rows of object cards. */
export function SettingsCustomObjectsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6">
      <SettingsTitle action />
      <div className="space-y-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={`object-${i}`} className="flex items-center gap-4 rounded-xl border p-4">
            <Skeleton className="size-10 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** A custom object (`/settings/custom-objects/$objectId`): back button, name, then its fields. */
export function SettingsCustomObjectDetailSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back leading="icon" badges={1} actions={1} />
        <div className="overflow-hidden rounded-lg border">
          <TableSkeleton columns={3} rows={6} avatar={false} />
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The export list's table (`/settings/export`) while the exports load: status, who, when, size, expiry, then the row buttons. */
export function SettingsExportTableSkeleton() {
  return (
    <ScreenSkeleton inline className="overflow-hidden rounded-xl border">
      <TableSkeleton columns={4} rows={3} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** Workspace export (`/settings/export`): title, the box about what an export holds, then the export list with its button. */
export function SettingsExportSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-6">
      <SettingsTitle />
      <div className="space-y-3 rounded-xl border p-4">
        <Skeleton className="h-5 w-40" />
        <SkeletonText lines={6} className="ps-5" />
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-9 w-36" />
        </div>
        <SettingsExportTableSkeleton />
      </div>
    </ScreenSkeleton>
  );
}
