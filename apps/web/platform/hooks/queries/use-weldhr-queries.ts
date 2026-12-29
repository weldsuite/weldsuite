/**
 * WeldHR hooks — employees, time, settings and My HR.
 *
 * Every key sits under ['weldhr'] (the realtime sync map invalidates that
 * root on any hr_* event), and mutations invalidate the same root: HR screens
 * cross-reference each other heavily — finishing an offboarding task changes
 * the employee, their assignments and the dashboard — so a narrow invalidation
 * would leave something stale.
 *
 * The sensitive block is deliberately fetched on demand with `staleTime: 0`
 * and `gcTime: 0`: each reveal is audited server-side, and caching it would
 * keep personal data in memory after the user closed the panel.
 */

import { useCallback, useSyncExternalStore } from 'react';
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient, keepPreviousData, type QueryClient } from '@tanstack/react-query';
import { fetchAllPages, type CursorPage } from '@/lib/api/cursor-paging';
import { useAppApi } from '@/lib/api/use-app-api';
import { getHrLegalEntityId } from '@/lib/api/legal-entity-scope';
import type {
  HrAbsenceListParams,
  HrAttendanceListParams,
  HrEmployeeListParams,
  HrOpenShift,
  HrSelfAttendance,
  HrShift,
  HrShiftRequest,
} from '@weldsuite/app-api-client/domains/weldhr';
import type {
  CreateHrAbsenceInput,
  CreateHrAttendanceInput,
  CreateHrCustomFieldInput,
  CreateHrDeclarationInput,
  CreateHrDepartmentInput,
  CreateHrEmployeeFromMemberInput,
  CreateHrEmployeeInput,
  CreateHrLeaveRequestInput,
  CreateHrLeaveTypeInput,
  CreateHrAnnouncementInput,
  CreateHrOpenShiftInput,
  CreateHrShiftInput,
  CreateHrWorkLocationInput,
  HrEmployeeSensitiveInput,
  HrSelfServiceOpenShiftRequestInput,
  UpdateHrAnnouncementInput,
  UpdateHrOpenShiftInput,
  UpdateHrWorkLocationInput,
  HrSelfServiceAbsenceInput,
  HrSelfServiceAcknowledgeInput,
  HrSelfServiceClockInput,
  HrSelfServiceDeclarationInput,
  HrSelfServiceLeaveRequestInput,
  ImportHrAttendanceInput,
  RecoverHrAbsenceInput,
  ReviewHrDeclarationInput,
  ReviewHrLeaveRequestInput,
  ReviewHrShiftRequestInput,
  UpdateHrAbsenceInput,
  UpdateHrAttendanceInput,
  UpdateHrCustomFieldInput,
  UpdateHrDeclarationInput,
  UpdateHrEmployeeInput,
  UpdateHrSettingsInput,
} from '@weldsuite/app-api-client/schemas/weldhr';

export const weldhrKeys = {
  /**
   * The WeldHR root: `['weldhr']`, plus the selected legal entity once there is
   * one, so each entity has its own cache and a switch never shows the previous
   * entity's data. A read at render time (the WeldHR sidebar sets the mirror
   * first); invalidating `['weldhr']` still reaches every entity.
   */
  get all() {
    const entityId = getHrLegalEntityId();
    return (entityId ? ['weldhr', entityId] : ['weldhr']) as readonly string[];
  },
  dashboard: () => [...weldhrKeys.all, 'dashboard'] as const,
  employees: (params: HrEmployeeListParams) => [...weldhrKeys.all, 'employees', params] as const,
  employee: (id: string) => [...weldhrKeys.all, 'employee', id] as const,
  sensitive: (id: string) => [...weldhrKeys.all, 'sensitive', id] as const,
  customFields: () => [...weldhrKeys.all, 'custom-fields'] as const,
  customFieldUsage: (id: string) => [...weldhrKeys.all, 'custom-field-usage', id] as const,
  departments: () => [...weldhrKeys.all, 'departments'] as const,
  shifts: (params: object) => [...weldhrKeys.all, 'shifts', params] as const,
  attendance: (params: object) => [...weldhrKeys.all, 'attendance', params] as const,
  attendanceSummary: (params: object) => [...weldhrKeys.all, 'attendance-summary', params] as const,
  leaveTypes: (includeInactive: boolean) => [...weldhrKeys.all, 'leave-types', includeInactive] as const,
  leaveBalances: (employeeId: string, year: number) => [...weldhrKeys.all, 'leave-balances', employeeId, year] as const,
  leaveRequests: (params: object) => [...weldhrKeys.all, 'leave-requests', params] as const,
  shiftRequests: (params: object) => [...weldhrKeys.all, 'shift-requests', params] as const,
  openShifts: (params: object) => [...weldhrKeys.all, 'open-shifts', params] as const,
  workLocations: (includeInactive: boolean) => [...weldhrKeys.all, 'work-locations', includeInactive] as const,
  announcements: () => [...weldhrKeys.all, 'announcements'] as const,
  announcementReads: (id: string) => [...weldhrKeys.all, 'announcement-reads', id] as const,
  absences: (params: object) => [...weldhrKeys.all, 'absences', params] as const,
  declarations: (params: object) => [...weldhrKeys.all, 'declarations', params] as const,
  settings: () => [...weldhrKeys.all, 'settings'] as const,
  availableMembers: (params: object) => [...weldhrKeys.all, 'available-members', params] as const,
  me: (part: string, params: object = {}) => [...weldhrKeys.all, 'me', part, params] as const,
};

/**
 * Drop every WeldHR result when the selected legal entity changes, so the previous
 * entity's lists are never shown under the new one (mirror of
 * `resetEntityScopedAccountingQueries`). Call it after pointing the client at the new entity.
 */
export function resetHrQueries(qc: QueryClient) {
  return qc.resetQueries({ queryKey: ['weldhr'] });
}

/** Where a list's next page starts; undefined on the last one. */
function nextCursor(page: CursorPage<unknown>): string | undefined {
  return page.pagination?.hasMore ? (page.pagination.cursor ?? undefined) : undefined;
}

/** Mutation hook that invalidates the whole WeldHR cache on success. */
function useHrMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, Error, TInput>({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: weldhrKeys.all }),
  });
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export function useHrDashboard(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.dashboard(),
    queryFn: () => weldhr.dashboard(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export function useHrEmployees(params: HrEmployeeListParams = {}, opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.employees(params),
    queryFn: () => weldhr.listEmployees(params),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });
}

/** Every employee that matches, for a screen that shows them all; a picker searches instead. */
export function useAllHrEmployees(params: Omit<HrEmployeeListParams, 'limit' | 'cursor'> = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: [...weldhrKeys.employees(params), 'all'],
    queryFn: () => fetchAllPages((cursor) => weldhr.listEmployees({ ...params, limit: 200, cursor })),
    placeholderData: keepPreviousData,
  });
}

export function useHrEmployee(id: string | undefined) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.employee(id ?? ''),
    queryFn: () => weldhr.getEmployee(id as string),
    select: (r) => r.data,
    enabled: Boolean(id),
  });
}

/** Audited read. Only enable while the sensitive panel is open. */
export function useHrEmployeeSensitive(id: string | undefined, enabled: boolean) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.sensitive(id ?? ''),
    queryFn: () => weldhr.getSensitive(id as string),
    select: (r) => r.data,
    enabled: Boolean(id) && enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useCreateHrEmployee() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrEmployeeInput) => weldhr.createEmployee(input));
}

export function useCreateHrEmployeeFromMember() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrEmployeeFromMemberInput) => weldhr.createEmployeeFromMember(input));
}

/** Workspace members who can still become an employee (active, INTERNAL or EMPLOYEE, unlinked). */
export function useHrAvailableMembers(params: { search?: string; userId?: string; limit?: number } = {}, opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.availableMembers(params),
    queryFn: () => weldhr.listAvailableMembers(params),
    select: (r) => r.data,
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });
}

export function useUpdateHrEmployee() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrEmployeeInput & { id: string }) => weldhr.updateEmployee(id, input));
}

export function useDeleteHrEmployee() {
  const { weldhr } = useAppApi();
  const qc = useQueryClient();
  return useMutation<unknown, Error, string>({
    mutationFn: (id: string) => weldhr.deleteEmployee(id),
    // Refresh everything but the deleted record: refetching it answers 404 (with
    // retries) while the page still waits on this mutation (TASK-1471).
    onSuccess: (_result, id) => {
      const gone = weldhrKeys.employee(id);
      return qc.invalidateQueries({
        queryKey: weldhrKeys.all,
        predicate: (query) => !gone.every((part, i) => query.queryKey[i] === part),
      });
    },
  });
}

export function useUpdateHrEmployeeSensitive() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: HrEmployeeSensitiveInput & { id: string }) => weldhr.updateSensitive(id, input));
}

// ---------------------------------------------------------------------------
// Custom fields
// ---------------------------------------------------------------------------

/** The custom fields of employees, archived ones too for whoever manages them. */
export function useHrCustomFields(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.customFields(),
    queryFn: () => weldhr.listCustomFields(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

/** How many employees have something in the field; asked again every time. */
export function useHrCustomFieldUsage(id: string) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.customFieldUsage(id),
    queryFn: () => weldhr.customFieldUsage(id),
    select: (r) => r.data.employees,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useCreateHrCustomField() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrCustomFieldInput) => weldhr.createCustomField(input));
}

export function useUpdateHrCustomField() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrCustomFieldInput & { id: string }) => weldhr.updateCustomField(id, input));
}

export function useDeleteHrCustomField() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteCustomField(id));
}

export function useReorderHrCustomFields() {
  const { weldhr } = useAppApi();
  return useHrMutation((ids: string[]) => weldhr.reorderCustomFields(ids));
}

export function useUploadHrCustomFieldFile(employeeId: string) {
  const { weldhr } = useAppApi();
  return useHrMutation(({ fieldId, file }: { fieldId: string; file: File }) =>
    weldhr.uploadCustomFieldFile(employeeId, fieldId, file),
  );
}

export function useDownloadHrCustomFieldFile(employeeId: string) {
  const { weldhr } = useAppApi();
  return useMutation<void, Error, { fieldId: string; fileName: string }>({
    mutationFn: async ({ fieldId, fileName }) => {
      const response = await weldhr.customFieldFile(employeeId, fieldId);
      saveReceipt(await response.blob(), fileName);
    },
  });
}

/** Every employee the filters match, for the export. */
export function useFetchAllHrEmployees() {
  const { weldhr } = useAppApi();
  return useMutation({
    mutationFn: async (params: Omit<HrEmployeeListParams, 'cursor' | 'limit'>) =>
      (await fetchAllPages((cursor) => weldhr.listEmployees({ ...params, limit: 200, cursor }))).data,
  });
}

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

export function useHrDepartments(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.departments(),
    queryFn: () => weldhr.listDepartments(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useCreateHrDepartment() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrDepartmentInput) => weldhr.createDepartment(input));
}

export function useUpdateHrDepartment() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: Partial<CreateHrDepartmentInput> & { id: string }) => weldhr.updateDepartment(id, input));
}

export function useDeleteHrDepartment() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteDepartment(id));
}

// ---------------------------------------------------------------------------
// Shifts & attendance
// ---------------------------------------------------------------------------

export function useHrShifts(params: { from?: string; to?: string; employeeId?: string; companyId?: string }) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.shifts(params),
    queryFn: () => weldhr.listShifts(params),
    select: (r) => r.data,
    // Paging through periods keeps the grid on screen instead of flashing a loader.
    placeholderData: keepPreviousData,
  });
}

/**
 * A shift from the shift lists already loaded: the schedule loads a period at a
 * time and there is no endpoint for one shift. Follows refetches and edits.
 * `undefined` while no list has loaded yet, `null` when none of them has it.
 */
export function useLoadedHrShift(id: string): HrShift | null | undefined {
  return useLoadedListItem<HrShift>('shifts', id);
}

/**
 * An item from the WeldHR lists of one kind already loaded (`part` is the key
 * segment after the root: 'shifts', 'shift-requests', …), for the panels of
 * entities without a single-item endpoint. Follows refetches and edits.
 * `undefined` while no list has loaded yet, `null` when none of them has it.
 */
function useLoadedListItem<T extends { id: string }>(part: string, id: string): T | null | undefined {
  const queryClient = useQueryClient();
  const find = useCallback(() => {
    let anyLoaded = false;
    for (const [, page] of queryClient.getQueriesData<{ data: T[] }>({ queryKey: [...weldhrKeys.all, part] })) {
      if (!page) continue;
      anyLoaded = true;
      const hit = page.data.find((item) => item.id === id);
      if (hit) return hit;
    }
    return anyLoaded ? null : undefined;
  }, [queryClient, part, id]);
  const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
  return useSyncExternalStore(subscribe, find, find);
}

/** A shift request from the request lists already loaded (there is no endpoint for one). */
export function useLoadedHrShiftRequest(id: string): HrShiftRequest | null | undefined {
  return useLoadedListItem<HrShiftRequest>('shift-requests', id);
}

/** An open shift from the open-shift lists already loaded; `undefined` until one has loaded. */
export function useLoadedHrOpenShift(id: string): HrOpenShift | null | undefined {
  return useLoadedListItem<HrOpenShift>('open-shifts', id);
}

export function useCreateHrShift() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrShiftInput) => weldhr.createShift(input));
}

export function useUpdateHrShift() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: Partial<Omit<CreateHrShiftInput, 'employeeId'>> & { id: string }) => weldhr.updateShift(id, input));
}

export function useDeleteHrShift() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteShift(id));
}

/** Shift requests from employees, newest start first. `status` takes a comma list ("approved,rejected"). */
export function useHrShiftRequests(params: { employeeId?: string; status?: string; from?: string; to?: string }) {
  const { weldhr } = useAppApi();
  return useQuery({ queryKey: weldhrKeys.shiftRequests(params), queryFn: () => weldhr.listShiftRequests(params), select: (r) => r.data });
}

/** Approving puts the shift on the rooster, so the whole WeldHR cache (shifts included) is refreshed. */
export function useReviewHrShiftRequest() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: ReviewHrShiftRequestInput & { id: string }) => weldhr.reviewShiftRequest(id, input));
}

export function useHrAttendance(params: HrAttendanceListParams) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.attendance(params),
    queryFn: () => weldhr.listAttendance(params),
    placeholderData: keepPreviousData,
  });
}

/** The attendance list, page after page by its cursor: one request returns at most 200. */
export function useInfiniteHrAttendance(params: Omit<HrAttendanceListParams, 'cursor'>) {
  const { weldhr } = useAppApi();
  return useInfiniteQuery({
    queryKey: [...weldhrKeys.attendance(params), 'infinite'],
    queryFn: ({ pageParam }) => weldhr.listAttendance({ ...params, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: keepPreviousData,
  });
}

export function useHrAttendanceSummary(params: { from?: string; to?: string; employeeId?: string; companyId?: string }) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.attendanceSummary(params),
    queryFn: () => weldhr.attendanceSummary(params),
    select: (r) => r.data,
  });
}

export function useCreateHrAttendance() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrAttendanceInput) => weldhr.createAttendance(input));
}

export function useUpdateHrAttendance() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrAttendanceInput & { id: string }) => weldhr.updateAttendance(id, input));
}

export function useDeleteHrAttendance() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteAttendance(id));
}

export function useApproveHrAttendance() {
  const { weldhr } = useAppApi();
  return useHrMutation((ids: string[]) => weldhr.approveAttendance(ids));
}

export function useImportHrAttendance() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: ImportHrAttendanceInput) => weldhr.importAttendance(input));
}

/**
 * The server's verdict on import rows without importing them (`dryRun`):
 * unknown employees, clock-out before clock-in, a break longer than the shift.
 * Row numbers in `errors` are 1-based positions in `rows`.
 */
export function useHrAttendanceImportCheck(rows: ImportHrAttendanceInput['rows']) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: [...weldhrKeys.all, 'attendance-import-check', rows] as const,
    queryFn: () => weldhr.importAttendance({ rows, dryRun: true }),
    select: (r) => r.data,
    enabled: rows.length > 0,
    staleTime: 30_000,
  });
}

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

export function useHrLeaveTypes(includeInactive = false) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.leaveTypes(includeInactive),
    queryFn: () => weldhr.listLeaveTypes(includeInactive),
    select: (r) => r.data,
  });
}

export function useCreateHrLeaveType() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrLeaveTypeInput) => weldhr.createLeaveType(input));
}

export function useUpdateHrLeaveType() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: Partial<CreateHrLeaveTypeInput> & { id: string }) => weldhr.updateLeaveType(id, input));
}

export function useDeleteHrLeaveType() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteLeaveType(id));
}

export function useHrLeaveBalances(employeeId: string | undefined, year: number) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.leaveBalances(employeeId ?? '', year),
    queryFn: () => weldhr.leaveBalances(employeeId as string, year),
    select: (r) => r.data,
    enabled: Boolean(employeeId),
  });
}

export function useSetHrLeaveAllowance() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: { employeeId: string; leaveTypeId: string; year: number; days: number | null }) => weldhr.setLeaveAllowance(input));
}

export function useHrLeaveRequests(
  params: { employeeId?: string; status?: string; from?: string; to?: string },
  /** `keepPreviousData` keeps the last period's leave on screen while the next one loads (the attendance schedule). */
  opts: { enabled?: boolean; keepPreviousData?: boolean } = {},
) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.leaveRequests(params),
    queryFn: () => weldhr.listLeaveRequests(params),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
    placeholderData: opts.keepPreviousData ? keepPreviousData : undefined,
  });
}

export function useCreateHrLeaveRequest() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrLeaveRequestInput) => weldhr.createLeaveRequest(input));
}

export function useReviewHrLeaveRequest() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: ReviewHrLeaveRequestInput & { id: string }) => weldhr.reviewLeaveRequest(id, input));
}

export function useCancelHrLeaveRequest() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.cancelLeaveRequest(id));
}

export function useDeleteHrLeaveRequest() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteLeaveRequest(id));
}

// ---------------------------------------------------------------------------
// Sick reports (back office; an employee's own reports are under My HR below)
// ---------------------------------------------------------------------------

/** The absences list, page after page by its cursor: one request returns at most 200. */
export function useInfiniteHrAbsences(params: Omit<HrAbsenceListParams, 'cursor'>) {
  const { weldhr } = useAppApi();
  return useInfiniteQuery({
    queryKey: [...weldhrKeys.absences(params), 'infinite'],
    queryFn: ({ pageParam }) => weldhr.listAbsences({ ...params, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: keepPreviousData,
  });
}

/** Every absence that touches a period, for a screen that draws them all. */
export function useAllHrAbsences(period: { from: string; to: string }, opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: [...weldhrKeys.absences(period), 'all'],
    queryFn: () => fetchAllPages((cursor) => weldhr.listAbsences({ ...period, limit: 200, cursor })),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });
}

export function useCreateHrAbsence() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrAbsenceInput) => weldhr.createAbsence(input));
}

export function useUpdateHrAbsence() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrAbsenceInput & { id: string }) => weldhr.updateAbsence(id, input));
}

export function useRecoverHrAbsence() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: RecoverHrAbsenceInput & { id: string }) => weldhr.recoverAbsence(id, input));
}

export function useDeleteHrAbsence() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteAbsence(id));
}

// ---------------------------------------------------------------------------
// Declarations (expense claims)
// ---------------------------------------------------------------------------

export function useHrDeclarations(params: { employeeId?: string; status?: string; category?: string; from?: string; to?: string } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({ queryKey: weldhrKeys.declarations(params), queryFn: () => weldhr.listDeclarations(params), select: (r) => r.data });
}

/**
 * File a declaration. The receipt is a second request to the new record; when
 * only that part fails the declaration is kept and `receiptFailed` says so.
 */
export function useCreateHrDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation(async ({ receipt, ...input }: CreateHrDeclarationInput & { receipt?: File | null }) => {
    const { data } = await weldhr.createDeclaration(input);
    if (!receipt) return { declaration: data, receiptFailed: false };
    try {
      return { declaration: (await weldhr.uploadDeclarationReceipt(data.id, receipt)).data, receiptFailed: false };
    } catch {
      return { declaration: data, receiptFailed: true };
    }
  });
}

export function useUpdateHrDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrDeclarationInput & { id: string }) => weldhr.updateDeclaration(id, input));
}

export function useUploadHrDeclarationReceipt() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, file }: { id: string; file: File }) => weldhr.uploadDeclarationReceipt(id, file));
}

export function useReviewHrDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: ReviewHrDeclarationInput & { id: string }) => weldhr.reviewDeclaration(id, input));
}

export function useMarkHrDeclarationPaid() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.markDeclarationPaid(id));
}

export function useCancelHrDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.cancelDeclaration(id));
}

export function useDeleteHrDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteDeclaration(id));
}

/**
 * Receipts are private files behind the session, so there is no URL to link
 * to: fetch the bytes and hand them to the browser as a download.
 */
function saveReceipt(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

type ReceiptRef = { id: string; receiptFileName: string | null };

export function useOpenHrDeclarationReceipt() {
  const { weldhr } = useAppApi();
  return useMutation<void, Error, ReceiptRef>({
    mutationFn: async ({ id, receiptFileName }) => {
      const response = await weldhr.declarationReceipt(id);
      saveReceipt(await response.blob(), receiptFileName ?? 'receipt');
    },
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** What employees may do for themselves in My HR. */
export function useHrSettings() {
  const { weldhr } = useAppApi();
  return useQuery({ queryKey: weldhrKeys.settings(), queryFn: () => weldhr.getSettings(), select: (r) => r.data });
}

export function useUpdateHrSettings() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: UpdateHrSettingsInput) => weldhr.updateSettings(input));
}

// ---------------------------------------------------------------------------
// My HR — the signed-in member's own employee record. Every endpoint resolves
// the employee from the session server-side; nothing here takes an id for
// the employee.
// ---------------------------------------------------------------------------

/** `employee: null` when the member has no (or a terminated) employee record. */
export function useMyHr(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('self'),
    queryFn: () => weldhr.me(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
    staleTime: 60 * 1000,
  });
}

export function useMyHrOverview(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('overview'),
    queryFn: () => weldhr.meOverview(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrAttendance(params: { from?: string; to?: string } = {}, opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('attendance', params),
    queryFn: () => weldhr.meAttendance(params),
    select: (r) => r.data,
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrClock() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: HrSelfServiceClockInput) => weldhr.meClock(input));
}

export function useMyHrLeave(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('leave'),
    queryFn: () => weldhr.meLeave(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrRequestLeave() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: HrSelfServiceLeaveRequestInput) => weldhr.meRequestLeave(input));
}

export function useMyHrCancelLeave() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.meCancelLeave(id));
}

export function useMyHrAbsences(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('absences'),
    queryFn: () => weldhr.meAbsences(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrDeclarations(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('declarations'),
    queryFn: () => weldhr.meDeclarations(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrReportSick() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: HrSelfServiceAbsenceInput) => weldhr.meReportSick(input));
}

export function useMyHrReportRecovered() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: RecoverHrAbsenceInput & { id: string }) => weldhr.meReportRecovered(id, input));
}

/** Same two-step filing as `useCreateHrDeclaration`, for the caller's own record. */
export function useMyHrCreateDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation(async ({ receipt, ...input }: HrSelfServiceDeclarationInput & { receipt?: File | null }) => {
    const { data } = await weldhr.meCreateDeclaration(input);
    if (!receipt) return { declaration: data, receiptFailed: false };
    try {
      return { declaration: (await weldhr.meUploadDeclarationReceipt(data.id, receipt)).data, receiptFailed: false };
    } catch {
      return { declaration: data, receiptFailed: true };
    }
  });
}

export function useMyHrCancelDeclaration() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.meCancelDeclaration(id));
}

export function useMyHrOpenDeclarationReceipt() {
  const { weldhr } = useAppApi();
  return useMutation<void, Error, ReceiptRef>({
    mutationFn: async ({ id, receiptFileName }) => {
      const response = await weldhr.meDeclarationReceipt(id);
      saveReceipt(await response.blob(), receiptFileName ?? 'receipt');
    },
  });
}

/** The custom fields HR shares with the employee, with what is in them. */
export function useMyHrCustomFields() {
  const { weldhr } = useAppApi();
  return useQuery({ queryKey: weldhrKeys.me('custom-fields'), queryFn: () => weldhr.meCustomFields(), select: (r) => r.data });
}

export function useMyHrUpdateCustomFields() {
  const { weldhr } = useAppApi();
  return useHrMutation((customFields: Record<string, unknown>) => weldhr.meUpdateCustomFields(customFields));
}

export function useMyHrUploadCustomFieldFile() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ fieldId, file }: { fieldId: string; file: File }) => weldhr.meUploadCustomFieldFile(fieldId, file));
}

export function useMyHrDownloadCustomFieldFile() {
  const { weldhr } = useAppApi();
  return useMutation<void, Error, { fieldId: string; fileName: string }>({
    mutationFn: async ({ fieldId, fileName }) => {
      const response = await weldhr.meCustomFieldFile(fieldId);
      saveReceipt(await response.blob(), fileName);
    },
  });
}

export function useMyHrTasks(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('tasks'),
    queryFn: () => weldhr.meTasks(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrCompleteTask() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, done }: { id: string; done: boolean }) => weldhr.meCompleteTask(id, done));
}

export function useMyHrCoaching(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('coaching'),
    queryFn: () => weldhr.meCoaching(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrAcknowledgeCoaching() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: HrSelfServiceAcknowledgeInput & { id: string }) => weldhr.meAcknowledgeCoaching(id, input));
}

export function useMyHrEvaluations(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('evaluations'),
    queryFn: () => weldhr.meEvaluations(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrAcknowledgeEvaluation() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: HrSelfServiceAcknowledgeInput & { id: string }) => weldhr.meAcknowledgeEvaluation(id, input));
}

export function useMyHrPerformance(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('performance'),
    queryFn: () => weldhr.mePerformance(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

// ---------------------------------------------------------------------------
// Open shifts, work locations, announcements
// ---------------------------------------------------------------------------

export function useHrOpenShifts(params: { from?: string; to?: string; status?: string } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({ queryKey: weldhrKeys.openShifts(params), queryFn: () => weldhr.listOpenShifts(params), select: (r) => r.data });
}

export function useCreateHrOpenShift() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrOpenShiftInput) => weldhr.createOpenShift(input));
}

export function useUpdateHrOpenShift() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrOpenShiftInput & { id: string }) => weldhr.updateOpenShift(id, input));
}

/** Withdraw an open shift; waiting sign-ups are cancelled. */
export function useCancelHrOpenShift() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.cancelOpenShift(id));
}

export function useHrWorkLocations(opts: { includeInactive?: boolean; enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  const includeInactive = opts.includeInactive ?? false;
  return useQuery({
    queryKey: weldhrKeys.workLocations(includeInactive),
    queryFn: () => weldhr.listWorkLocations({ includeInactive }),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useCreateHrWorkLocation() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrWorkLocationInput) => weldhr.createWorkLocation(input));
}

export function useUpdateHrWorkLocation() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrWorkLocationInput & { id: string }) => weldhr.updateWorkLocation(id, input));
}

export function useDeleteHrWorkLocation() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteWorkLocation(id));
}

export function useHrAnnouncements() {
  const { weldhr } = useAppApi();
  return useQuery({ queryKey: weldhrKeys.announcements(), queryFn: () => weldhr.listAnnouncements(), select: (r) => r.data });
}

export function useHrAnnouncementReads(id: string | null) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.announcementReads(id ?? ''),
    queryFn: () => weldhr.announcementReads(id!),
    select: (r) => r.data,
    enabled: Boolean(id),
  });
}

export function useCreateHrAnnouncement() {
  const { weldhr } = useAppApi();
  return useHrMutation((input: CreateHrAnnouncementInput) => weldhr.createAnnouncement(input));
}

export function useUpdateHrAnnouncement() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: UpdateHrAnnouncementInput & { id: string }) => weldhr.updateAnnouncement(id, input));
}

export function useDeleteHrAnnouncement() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.deleteAnnouncement(id));
}

/**
 * One of your shifts or clock records from the periods My HR → Schedule has
 * loaded (there is no endpoint for one). Follows refetches. `undefined` while
 * nothing has loaded yet, `null` when no loaded period has it.
 */
export function useLoadedMyAttendanceItem<K extends 'shifts' | 'records'>(
  kind: K,
  id: string,
): HrSelfAttendance[K][number] | null | undefined {
  const queryClient = useQueryClient();
  const find = useCallback(() => {
    let anyLoaded = false;
    for (const [, page] of queryClient.getQueriesData<{ data: HrSelfAttendance }>({ queryKey: weldhrKeys.me('attendance').slice(0, -1) })) {
      if (!page) continue;
      anyLoaded = true;
      const hit = (page.data[kind] as Array<HrSelfAttendance[K][number]>).find((item) => item.id === id);
      if (hit) return hit;
    }
    return anyLoaded ? null : undefined;
  }, [queryClient, kind, id]);
  const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
  return useSyncExternalStore(subscribe, find, find);
}

/**
 * One of your shifts or clock records, for its details panel. It looks in what
 * My HR → Schedule has loaded first; when that doesn't have it (an older item,
 * or a copied link opened fresh) it loads `ranges`, the periods the Schedule
 * lists offer, as the lists' own queries.
 *
 * `item` is `undefined` while loading, `null` when none of those periods has
 * it. `error` is set when one failed to load and the item wasn't found.
 */
export function useMyAttendanceItem<K extends 'shifts' | 'records'>(
  kind: K,
  id: string,
  ranges: ReadonlyArray<{ from: string; to: string }>,
): { item: HrSelfAttendance[K][number] | null | undefined; error: unknown; retry: () => void } {
  const { weldhr } = useAppApi();
  const loaded = useLoadedMyAttendanceItem(kind, id);
  const periods = useQueries({
    queries: ranges.map((range) => ({
      queryKey: weldhrKeys.me('attendance', range),
      queryFn: () => weldhr.meAttendance(range),
      enabled: !loaded,
    })),
  });
  const retry = () => {
    for (const period of periods) if (period.isError) void period.refetch();
  };

  if (loaded) return { item: loaded, error: null, retry };
  if (periods.some((period) => period.isPending)) return { item: undefined, error: null, retry };
  const error = periods.find((period) => period.isError)?.error ?? null;
  return { item: error ? undefined : null, error, retry };
}

export function useMyHrOpenShifts(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('open-shifts'),
    queryFn: () => weldhr.meOpenShifts(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrSignUpForOpenShift() {
  const { weldhr } = useAppApi();
  return useHrMutation(({ id, ...input }: HrSelfServiceOpenShiftRequestInput & { id: string }) => weldhr.meSignUpForOpenShift(id, input));
}

/** Withdraw my own sign-up for an open shift (a shift request) while it still waits for an answer. */
export function useMyHrCancelShiftRequest() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.meCancelShiftRequest(id));
}

export function useMyHrAnnouncements(opts: { enabled?: boolean } = {}) {
  const { weldhr } = useAppApi();
  return useQuery({
    queryKey: weldhrKeys.me('announcements'),
    queryFn: () => weldhr.meAnnouncements(),
    select: (r) => r.data,
    enabled: opts.enabled ?? true,
  });
}

export function useMyHrMarkAnnouncementRead() {
  const { weldhr } = useAppApi();
  return useHrMutation((id: string) => weldhr.meMarkAnnouncementRead(id));
}
