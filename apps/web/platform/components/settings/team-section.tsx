
import * as React from "react"
import { useTranslations } from '@weldsuite/i18n/client'
import {
  Search,
  Plus,
  Crown,
  MoreVertical,
  Mail,
  Trash2,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  ArrowUpRight,
} from "lucide-react"
import { Button } from "@weldsuite/ui/components/button"
import { MemberAvatar } from "@/components/member-avatar"
import { StatusDot } from "@weldsuite/ui/components/status-dot"
import { usePresence } from "@/contexts/presence-context"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@weldsuite/ui/components/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@weldsuite/ui/components/dropdown-menu"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { useAppApiClient } from '@/lib/api/use-app-api'
import { InviteMemberDialog } from "@/components/invite-member-dialog"
import { Alert, AlertDescription } from "@weldsuite/ui/components/alert"
import { Progress } from "@weldsuite/ui/components/progress"
import { Link } from '@/lib/router';
import { isFeatureAvailable } from '@/lib/edition';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useWorkspaceRoles } from '@/hooks/queries/use-settings-queries';

export interface TeamMember {
  id: string
  auth0Id?: string | null
  userId?: string | null
  email: string
  name?: string | null
  picture?: string | null
  role: "USER" | "ADMIN" | "MERCHANT" | "SUPER_ADMIN"
  workspaceRole?: string
  workspaceRoleId?: string | null
  status?: "ACTIVE" | "PENDING" | "INACTIVE" | "SUSPENDED" | "DELETED"
  memberType?: "INTERNAL" | "EXTERNAL_GUEST" | "EMPLOYEE"
  hoursPerWeek?: string | null
  createdAt: Date
  workspaces?: Array<{
    id: string
    name: string
    slug: string
  }>
}

function MemberAvatarWithPresence({ user }: Readonly<{ user: TeamMember }>) {
  const { getStatus } = usePresence();
  const presence = user.userId ? getStatus(user.userId) : undefined;
  return (
    <div className="relative inline-flex">
      <MemberAvatar
        userId={user.userId ?? user.id}
        name={user.name}
        email={user.email}
        picture={user.picture}
        className="h-[22px] w-[22px]"
        fallbackClassName="text-xs"
      />
      {user.userId ? (
        <span className="absolute -bottom-0.5 -right-0.5">
          <StatusDot status={presence?.status ?? 'offline'} size="sm" showTooltip />
        </span>
      ) : null}
    </div>
  );
}

function isPendingMember(user: TeamMember): boolean {
  return user.status === "PENDING" || (!user.auth0Id && user.status !== "ACTIVE")
}

function matchesActiveFilter(user: TeamMember, filter: ActiveFilter): boolean {
  if (!filter.value) return true
  let value: string
  if (filter.field === 'role') {
    value = user.workspaceRole || (user.role === 'ADMIN' ? 'ADMIN' : 'MEMBER')
  } else if (filter.field === 'status') {
    value = isPendingMember(user) ? 'PENDING' : (user.status || 'ACTIVE')
  } else {
    return true
  }
  const match = value === filter.value
  return filter.operator === 'is not' ? !match : match
}

function filterMembers(users: TeamMember[], searchQuery: string, activeFilters: ActiveFilter[]): TeamMember[] {
  let result = users

  if (searchQuery) {
    const query = searchQuery.toLowerCase()
    result = result.filter(
      (user) =>
        user.name?.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query)
    )
  }

  if (activeFilters.length > 0) {
    result = result.filter((user) =>
      activeFilters.every((filter) => matchesActiveFilter(user, filter))
    )
  }

  return result
}

const ROLE_BADGE_BASE = "inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none"

const SYSTEM_ROLE_BADGE: Record<string, { className: string; labelKey: string }> = {
  OWNER: {
    className: "bg-purple-50 text-purple-700 dark:bg-purple-950/30 dark:text-purple-400",
    labelKey: 'sweep.settings.team.roles.owner',
  },
  ADMIN: {
    className: "bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400",
    labelKey: 'sweep.settings.team.roles.admin',
  },
  MEMBER: {
    className: "bg-green-50 text-green-700 dark:bg-green-950/30 dark:text-green-400",
    labelKey: 'sweep.settings.team.roles.member',
  },
  VIEWER: {
    className: "bg-gray-50 text-gray-700 dark:bg-background/30 dark:text-muted-foreground",
    labelKey: 'sweep.settings.team.roles.viewer',
  },
}

const FALLBACK_ROLE_CLASS = "bg-green-50 text-green-700 dark:bg-green-950/30 dark:text-green-400"

function MemberRoleBadge({
  user,
  customRoleNameById,
}: Readonly<{
  user: TeamMember
  customRoleNameById: Record<string, string>
}>) {
  const t = useTranslations()
  // Employee members have a fixed access set and no role; the stored VIEWER
  // tier would read as "can view everything", which they can't.
  if (user.memberType === "EMPLOYEE") {
    return <span className="text-sm text-muted-foreground">—</span>
  }
  // Custom role wins if assigned (workspaceRoleId is the
  // source of truth — `workspaceRole` is just the system
  // tier we keep around for Clerk sync + fallback).
  const customRoleName = user.workspaceRoleId
    ? customRoleNameById[user.workspaceRoleId]
    : undefined
  if (customRoleName) {
    return (
      <span className={cn(ROLE_BADGE_BASE, "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400")}>
        {customRoleName}
      </span>
    )
  }
  const systemRole = user.workspaceRole ? SYSTEM_ROLE_BADGE[user.workspaceRole] : undefined
  const fallbackLabelKey = user.role === "ADMIN"
    ? 'sweep.settings.team.roles.admin'
    : 'sweep.settings.team.roles.member'
  return (
    <span className={cn(ROLE_BADGE_BASE, systemRole?.className ?? FALLBACK_ROLE_CLASS)}>
      {t(systemRole?.labelKey ?? fallbackLabelKey)}
    </span>
  )
}

/** Members per page. */
const PAGE_SIZE = 20

interface TeamSectionProps {
  /** The whole team: the section searches, filters and pages through it. */
  users: TeamMember[]
  searchQuery: string
  canManageMembers?: boolean
  currentUserId?: string | null
  onSearchChange: (query: string) => void
  onViewMember: (memberId: string) => void
  onDeleteMember: (memberId: string) => void
  onMemberInvited?: () => void
  memberLimit?: number | null // null = unlimited
  planName?: string
}

export function TeamSection({
  users,
  searchQuery,
  canManageMembers = true,
  currentUserId,
  onSearchChange,
  onViewMember,
  onDeleteMember,
  onMemberInvited,
  memberLimit,
  planName,
}: Readonly<TeamSectionProps>) {
  const t = useTranslations()
  const { isPersonal } = usePersonalWorkspace()
  const [inviteDialogOpen, setInviteDialogOpen] = React.useState(false)
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [activeFilters, setActiveFilters] = React.useState<ActiveFilter[]>([])
  const [page, setPage] = React.useState(1)
  const totalCount = users.length
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const { getClient } = useAppApiClient()

  // Resolve custom role display: when a member has a `workspaceRoleId` set,
  // show the role's actual name instead of the underlying system tier.
  const { data: rolesData } = useWorkspaceRoles(canManageMembers)
  const customRoleNameById = React.useMemo(() => {
    const map: Record<string, string> = {}
    for (const role of rolesData?.data ?? []) {
      if (!role.isSystemRole) map[role.id] = role.name
    }
    return map
  }, [rolesData])

  const filterConfigs: FilterConfig[] = React.useMemo(() => [
    {
      field: 'role',
      label: t('sweep.settings.team.filters.role'),
      options: [
        { value: 'OWNER', label: t('sweep.settings.team.roles.owner') },
        { value: 'ADMIN', label: t('sweep.settings.team.roles.admin') },
        { value: 'MEMBER', label: t('sweep.settings.team.roles.member') },
        { value: 'VIEWER', label: t('sweep.settings.team.roles.viewer') },
      ],
    },
    {
      field: 'status',
      label: t('sweep.settings.team.filters.status'),
      options: [
        { value: 'ACTIVE', label: t('sweep.settings.team.status.active') },
        { value: 'PENDING', label: t('sweep.settings.team.status.pending') },
        { value: 'INACTIVE', label: t('sweep.settings.team.status.inactive') },
      ],
    },
  ], [t])

  // Calculate member limit status
  const isAtLimit = memberLimit !== null && memberLimit !== undefined && totalCount >= memberLimit
  const isNearLimit = memberLimit !== null && memberLimit !== undefined && totalCount >= memberLimit * 0.8 && !isAtLimit
  // Edition flags (4.F3): no plans page to send anyone to without billing.
  const billingAvailable = isFeatureAvailable('billing')
  const usagePercentage = memberLimit ? Math.min(100, (totalCount / memberLimit) * 100) : 0
  const filteredUsers = React.useMemo(
    () => filterMembers(users, searchQuery, activeFilters),
    [users, searchQuery, activeFilters],
  )
  // Clamped, not reset in an effect: a search or a removed member can leave fewer pages.
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageUsers = filteredUsers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  const handleResendInvite = async (user: TeamMember) => {
    try {
      const client = await getClient()
      // app-api POST /api/team-members/:id/resend-invite (was api-worker
      // /settings/members/:id/resend-invite). Failures throw rather than
      // resolving with `success: false`.
      await client.post<{ data: { success: boolean } }>(`/team-members/${user.id}/resend-invite`, {})
      toast.success(t('sweep.settings.team.inviteResent', { email: user.email }))
    } catch (error) {
      toast.error(t('settings.team.messages.inviteResendFailed'))
      console.error("Error resending invite:", error)
    }
  }

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{isPersonal ? t('settings.menu.members') : t('sweep.settings.team.title')}</h1>
        <p className="text-muted-foreground">{isPersonal ? t('settings.team.personalDescription') : t('sweep.settings.team.description')}</p>
      </div>

      {/* Member Limit Warning */}
      {isAtLimit && (
        <Alert variant="destructive" className="border-destructive/50 bg-destructive/5">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="flex items-center justify-between">
            <span>
              {t('sweep.settings.team.limitReached', { count: memberLimit })}
              {planName && ` (${t('sweep.settings.team.planSuffix', { plan: planName })})`}
            </span>
            {billingAvailable && (
              <Button variant="outline" size="sm" asChild className="ml-4">
                <Link href="/settings/plans">
                  {t('sweep.settings.team.upgradePlan')}
                  <ArrowUpRight className="h-3 w-3 ml-1" />
                </Link>
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {isNearLimit && (
        <Alert className="border-yellow-200 bg-yellow-50 dark:border-yellow-800 dark:bg-yellow-950/30">
          <AlertTriangle className="h-4 w-4 text-yellow-600 dark:text-yellow-400" />
          <AlertDescription className="flex items-center justify-between text-yellow-700 dark:text-yellow-400">
            <span>
              {t('sweep.settings.team.nearLimit', { count: totalCount, max: memberLimit, percent: Math.round(usagePercentage) })}
            </span>
            {billingAvailable && (
              <Button variant="outline" size="sm" asChild className="ml-4 border-yellow-300 hover:bg-yellow-100 dark:border-yellow-700 dark:hover:bg-yellow-900">
                <Link href="/settings/plans">
                  {t('sweep.settings.team.viewPlans')}
                  <ArrowUpRight className="h-3 w-3 ml-1" />
                </Link>
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Member Usage Progress (when there's a limit) */}
      {memberLimit !== null && memberLimit !== undefined && !isAtLimit && !isNearLimit && (
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <span>{t('sweep.settings.team.usageOfLimit', { count: totalCount, max: memberLimit })}</span>
          <Progress value={usagePercentage} className="w-32 h-2" />
        </div>
      )}

      <div>
      <div className="flex items-center justify-end mb-4 gap-2">
        {/* Filter Pills */}
        {!isPersonal && (
          <FilterPills
            filters={activeFilters}
            filterConfigs={filterConfigs}
            maxFilters={3}
            onFiltersChange={(filters) => {
              setActiveFilters(filters)
              setPage(1)
            }}
          />
        )}
        <div className="flex-1" />
        {/* Expandable Search */}
        <div className="relative flex items-center">
          <div
            className={cn(
              "flex items-center transition-all duration-200 ease-out",
              searchOpen ? "w-48" : "w-8"
            )}
          >
            <Button
              variant="outline"
              size="sm"
              className={cn(
                "h-8 w-8 p-0 flex-shrink-0 shadow-none transition-opacity duration-200",
                searchOpen && "opacity-0 pointer-events-none absolute"
              )}
              onClick={() => {
                setSearchOpen(true)
                setTimeout(() => searchInputRef.current?.focus(), 50)
              }}
            >
              <Search className="h-4 w-4" />
            </Button>
            <div className={cn(
              "relative transition-all duration-200 ease-out",
              searchOpen ? "opacity-100 w-48" : "opacity-0 w-0 pointer-events-none"
            )}>
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder={t('sweep.settings.team.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => {
                  onSearchChange(e.target.value)
                  setPage(1)
                }}
                onBlur={() => {
                  if (!searchQuery) setSearchOpen(false)
                }}
                className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none"
              />
            </div>
          </div>
        </div>
        {canManageMembers && (
          <>
            {isAtLimit && billingAvailable && (
              <Button variant="outline" size="sm" asChild>
                <Link href="/settings/plans">
                  <ArrowUpRight className="h-3 w-3 mr-1" />
                  {t('sweep.settings.team.upgrade')}
                </Link>
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => setInviteDialogOpen(true)}
              disabled={isAtLimit}
              title={isAtLimit ? t('sweep.settings.team.limitReachedTooltip', { count: memberLimit }) : undefined}
            >
              <Plus />
              {t('sweep.settings.team.inviteMember')}
            </Button>
          </>
        )}
        <InviteMemberDialog
          open={inviteDialogOpen}
          onOpenChange={(open) => {
            setInviteDialogOpen(open)
            if (!open && onMemberInvited) {
              onMemberInvited()
            }
          }}
        />
      </div>

      <div className="rounded-md border border-border/70 overflow-hidden">
        <Table>
          <TableHeader className="[&_tr]:border-border/70">
            <TableRow>
              <TableHead className="text-[13.5px]">{t('sweep.settings.team.table.member')}</TableHead>
              <TableHead className="text-[13.5px]">{t('sweep.settings.team.table.email')}</TableHead>
              <TableHead className="text-[13.5px]">{t('sweep.settings.team.table.role')}</TableHead>
              {!isPersonal && <TableHead className="text-[13.5px]">{t('sweep.settings.team.table.teams')}</TableHead>}
              <TableHead className="w-12 text-[13.5px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr]:border-border/70">
            {pageUsers.map((user) => (
              <TableRow
                key={user.id}
                className="group h-10 cursor-pointer hover:bg-muted/50"
                onClick={() => onViewMember(user.id)}
              >
                <TableCell className="py-2">
                  <div className="flex items-center gap-2">
                    <MemberAvatarWithPresence user={user} />
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{user.name || t('sweep.settings.team.unknown')}</span>
                      {user.workspaceRole === "OWNER" && (
                        <Crown className="h-3.5 w-3.5 text-amber-500" />
                      )}
                      {isPendingMember(user) && (
                        <span className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-yellow-50 text-yellow-700 dark:bg-yellow-950/30 dark:text-yellow-400">
                          {t('sweep.settings.team.status.pending')}
                        </span>
                      )}
                      {user.memberType === "EXTERNAL_GUEST" && (
                        <span
                          className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                          title={t('sweep.settings.team.guestTooltip')}
                        >
                          {t('sweep.settings.team.guest')}
                        </span>
                      )}
                      {user.memberType === "EMPLOYEE" && (
                        <span
                          className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200"
                          title={t('sweep.settings.team.employeeTooltip')}
                        >
                          {t('sweep.settings.team.employee')}
                        </span>
                      )}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="py-2 text-sm text-muted-foreground">
                  {user.email}
                </TableCell>
                <TableCell className="py-2">
                  <MemberRoleBadge user={user} customRoleNameById={customRoleNameById} />
                </TableCell>
                {!isPersonal && (
                  <TableCell className="py-2">
                    <div className="flex flex-wrap gap-1">
                      {user.workspaces && user.workspaces.length > 0 ? (
                        user.workspaces.map((workspace) => (
                          <span
                            key={workspace.id}
                            className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-secondary text-secondary-foreground"
                          >
                            {workspace.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {t('sweep.settings.team.noTeams')}
                        </span>
                      )}
                    </div>
                  </TableCell>
                )}
                <TableCell className="py-2" onClick={(e) => e.stopPropagation()}>
                  <div className="h-8 w-8 flex items-center justify-center">
                    {canManageMembers && user.workspaceRole !== "OWNER" && user.userId !== currentUserId && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 rounded-lg opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        {isPendingMember(user) && (
                          <>
                            <DropdownMenuItem
                              onClick={() => handleResendInvite(user)}
                            >
                              <Mail className="h-4 w-4 mr-0.5" />
                              {t('sweep.settings.team.resendInvite')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        )}
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => onDeleteMember(user.id)}
                        >
                          <Trash2 className="h-4 w-4 mr-0.5" />
                          {isPendingMember(user) ? t('sweep.settings.team.cancelInvite') : t('sweep.settings.team.removeMember')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {filteredUsers.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="h-24 text-center text-sm text-muted-foreground"
                >
                  {t('sweep.settings.team.noMembersFound')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <div className="text-sm text-muted-foreground">
            {t('sweep.settings.team.paginationShowing', {
              from: (currentPage - 1) * PAGE_SIZE + 1,
              to: Math.min(currentPage * PAGE_SIZE, filteredUsers.length),
              total: filteredUsers.length,
            })}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              disabled={currentPage === 1}
            >
              <ChevronLeft className="h-4 w-4" />
              {t('sweep.settings.team.previous')}
            </Button>
            <div className="text-sm">
              {t('sweep.settings.team.pageOf', { page: currentPage, total: totalPages })}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage === totalPages}
            >
              {t('sweep.settings.team.next')}
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
