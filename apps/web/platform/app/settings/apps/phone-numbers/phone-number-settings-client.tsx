
import { useMemo, useState } from 'react';
import { getLocale, getTranslations } from '@/lib/i18n';
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { useRouter } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  Plus,
  Trash2,
  Settings,
  Star,
  Loader2,
  EllipsisVertical,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@weldsuite/ui/components/tooltip';
import { toast } from 'sonner';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';
import {
  useUpdatePhoneNumber,
  useDeletePhoneNumber,
  useSetDefaultPhoneNumber,
} from '@/hooks/use-phone-numbers';
import { usePortingOrders, type PortingOrderStatus } from '@/hooks/use-porting';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { NumberAttentionSection, NumberStatusBadge } from './number-attention-section';
import { ResubmitVerificationDialog } from './resubmit-verification-dialog';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { MemberSelect } from '@/components/team/member-select';
import { usePermissions } from '@weldsuite/permissions/react';
import { useRegisterEmergency } from '@/hooks/queries/use-phone-number-registration-queries';
import { euroText } from '@/lib/telephony/number-billing';
import { isPlaceholderNumber } from '@/lib/telephony/registration';
import {
  canRegisterEmergency,
  canRelease,
  canSubmitVerification,
  emergencyState,
  normalizeNumberType,
  numberLifecycle,
  supportsEmergencyRegistration,
} from '@/lib/telephony/number-status';
import { isApiError } from '@weldsuite/api-client';
import { isFeatureAvailable } from '@/lib/edition';
import { NUMBER_PORTING_OFFERED } from '@/lib/telephony/porting';

interface PhoneNumberSettingsClientProps {
  phoneNumbers: VoipPhoneNumber[];
  isConfigured: boolean;
}

interface PhoneNumberFormat {
  prefix: string;
  accepts: (length: number) => boolean;
  format: (cleaned: string) => string;
}

// First matching entry wins, so the order mirrors the country-code precedence.
const PHONE_NUMBER_FORMATS: PhoneNumberFormat[] = [
  {
    prefix: '+1',
    accepts: (length) => length === 12,
    format: (cleaned) => `+1 (${cleaned.slice(2, 5)}) ${cleaned.slice(5, 8)}-${cleaned.slice(8)}`,
  },
  {
    prefix: '+44',
    accepts: (length) => length >= 12,
    format: (cleaned) => {
      const national = cleaned.slice(3);
      if (national.startsWith('7')) {
        return `+44 ${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`;
      }
      return `+44 ${national.slice(0, 2)} ${national.slice(2, 6)} ${national.slice(6)}`;
    },
  },
  {
    prefix: '+31',
    accepts: (length) => length >= 11,
    format: (cleaned) => {
      const national = cleaned.slice(3);
      if (national.startsWith('6')) {
        return `+31 6 ${national.slice(1, 5)} ${national.slice(5)}`;
      }
      return `+31 ${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`;
    },
  },
  {
    prefix: '+49',
    accepts: (length) => length >= 12,
    format: (cleaned) => {
      const national = cleaned.slice(3);
      if (national.startsWith('1')) {
        return `+49 ${national.slice(0, 3)} ${national.slice(3, 7)} ${national.slice(7)}`;
      }
      return `+49 ${national.slice(0, 2)} ${national.slice(2, 6)} ${national.slice(6)}`;
    },
  },
  {
    prefix: '+33',
    accepts: (length) => length === 12,
    format: (cleaned) => {
      const national = cleaned.slice(3);
      return `+33 ${national.slice(0, 1)} ${national.slice(1, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7)}`;
    },
  },
  {
    prefix: '+32',
    accepts: (length) => length >= 11,
    format: (cleaned) => {
      const national = cleaned.slice(3);
      return `+32 ${national.slice(0, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7)}`;
    },
  },
];

function formatPhoneNumber(number: string): string {
  if (!number) return '';

  const cleaned = number.replace(/[^\d+]/g, '');

  const known = PHONE_NUMBER_FORMATS.find(
    (entry) => cleaned.startsWith(entry.prefix) && entry.accepts(cleaned.length),
  );
  if (known) return known.format(cleaned);

  if (cleaned.startsWith('+') && cleaned.length > 7) {
    const countryCode = cleaned.slice(0, cleaned.length > 12 ? 3 : 2);
    const rest = cleaned.slice(countryCode.length);
    const groups = rest.match(/.{1,4}/g) || [];
    return `${countryCode} ${groups.join(' ')}`;
  }

  return number;
}

const COUNTRY_DATA = [
  { code: 'US', englishName: 'United States', prefix: '+1' },
  { code: 'CA', englishName: 'Canada', prefix: '+1' },
  { code: 'GB', englishName: 'United Kingdom', prefix: '+44' },
  { code: 'NL', englishName: 'Netherlands', prefix: '+31' },
  { code: 'DE', englishName: 'Germany', prefix: '+49' },
  { code: 'FR', englishName: 'France', prefix: '+33' },
  { code: 'BE', englishName: 'Belgium', prefix: '+32' },
  { code: 'AT', englishName: 'Austria', prefix: '+43' },
  { code: 'CH', englishName: 'Switzerland', prefix: '+41' },
  { code: 'AU', englishName: 'Australia', prefix: '+61' },
  { code: 'ES', englishName: 'Spain', prefix: '+34' },
  { code: 'IT', englishName: 'Italy', prefix: '+39' },
  { code: 'SE', englishName: 'Sweden', prefix: '+46' },
  { code: 'NO', englishName: 'Norway', prefix: '+47' },
  { code: 'DK', englishName: 'Denmark', prefix: '+45' },
  { code: 'PL', englishName: 'Poland', prefix: '+48' },
];

/** Country name in the active locale; falls back to the English name when Intl has no data. */
function localizedCountryName(code: string, fallback: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'region' }).of(code) ?? fallback;
  } catch {
    return fallback;
  }
}

const COUNTRIES = COUNTRY_DATA.map((c) => ({
  ...c,
  get name(): string {
    return localizedCountryName(c.code, c.englishName);
  },
}));

const NUMBER_TYPES = [
  { value: 'local', labelKey: 'local' },
  { value: 'national', labelKey: 'national' },
  { value: 'toll-free', labelKey: 'tollFree' },
  { value: 'mobile', labelKey: 'mobile' },
] as const;

type PhoneNumberTranslations = ReturnType<typeof getTranslations<'settings'>>['phoneNumbers'];

function numberTypeLabel(numberType: string, labels: PhoneNumberTranslations['numberTypes']): string {
  const match = NUMBER_TYPES.find((t) => t.value === normalizeNumberType(numberType));
  return match ? labels[match.labelKey] : numberType;
}

/** The number as shown: formatted, or a dash while an order for "any number of the group" has none yet. */
function displayNumber(phone: VoipPhoneNumber): string {
  if (isPlaceholderNumber(phone.phoneNumber)) return '—';
  return phone.formattedNumber || formatPhoneNumber(phone.phoneNumber);
}

interface PhoneNumberColumnHandlers {
  onSetDefault: (numberId: string) => void;
  onEdit: (phoneNumber: VoipPhoneNumber) => void;
  onDelete: (phoneNumber: VoipPhoneNumber) => void;
  onFix: (phoneNumber: VoipPhoneNumber) => void;
  onRegisterEmergency: (phoneNumber: VoipPhoneNumber) => void;
  canManage: boolean;
}

const EMERGENCY_TONE = {
  'not-registered': 'neutral',
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
} as const;

function emergencyText(state: ReturnType<typeof emergencyState>, t: PhoneNumberTranslations['emergency']): string {
  switch (state) {
    case 'pending':
      return t.pending;
    case 'approved':
      return t.approved;
    case 'rejected':
      return t.rejected;
    default:
      return t.notRegistered;
  }
}

// Kept outside the component so the cell renderers are not re-declared as
// nested component definitions on every render.
function buildPhoneNumberColumns(
  tp: PhoneNumberTranslations,
  { onSetDefault, onEdit, onDelete, onFix, onRegisterEmergency, canManage }: PhoneNumberColumnHandlers,
): ColumnDef<VoipPhoneNumber>[] {
  const trunkLabels = getTranslations('deskSipTrunks').listBadges;
  return [
  {
    accessorKey: 'phoneNumber',
    header: tp.columns.number,
    size: 250,
    cell: ({ row }) => {
      const phone = row.original;
      return (
        <div className="flex items-center gap-2">
          <span className="font-mono font-medium">
            {displayNumber(phone)}
          </span>
          {phone.isDefault && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Star className="h-3.5 w-3.5 text-yellow-500 fill-yellow-500 flex-shrink-0" />
                </TooltipTrigger>
                <TooltipContent>
                  <p>{tp.defaultTooltip}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {phone.provider === 'sip_trunk' && (
            <Badge variant="secondary" className="text-xs" title={trunkLabels.releaseHint}>
              {trunkLabels.ownSystem}
            </Badge>
          )}
        </div>
      );
    },
  },
  {
    accessorKey: 'displayName',
    header: tp.columns.name,
    cell: ({ row }) => (
      <span className="text-sm text-muted-foreground">
        {row.original.displayName || '—'}
      </span>
    ),
  },
  {
    id: 'type',
    header: tp.columns.type,
    cell: ({ row }) => (
      <Badge variant="secondary" className="font-mono text-xs rounded-md border border-border capitalize">
        {numberTypeLabel(row.original.numberType || 'local', tp.numberTypes)}
      </Badge>
    ),
  },
  {
    accessorKey: 'countryCode',
    header: tp.columns.country,
    cell: ({ row }) => (
      <Badge variant="secondary" className="font-mono text-xs rounded-md border border-border">
        {row.original.countryCode}
      </Badge>
    ),
  },
  {
    id: 'status',
    header: tp.status.statusColumn,
    cell: ({ row }) => <NumberStatusBadge phone={row.original} />,
  },
  {
    id: 'price',
    header: tp.status.priceColumn,
    cell: ({ row }) => {
      const phone = row.original;
      if (phone.monthlyPriceTokens == null) return <span className="text-sm text-muted-foreground">{'—'}</span>;
      return (
        <div className="text-sm leading-tight">
          <div>{fillTemplate(tp.status.perMonth, { price: euroText(phone.monthlyPriceTokens) })}</div>
          {phone.paidUntil ? (
            <div className="text-xs text-muted-foreground">
              {/* Paid from credits, that is midnight UTC on the 1st; read in UTC it is that day everywhere. */}
              {fillTemplate(tp.status.nextCharge, {
                date: new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(
                  new Date(phone.paidUntil),
                ),
              })}
            </div>
          ) : null}
        </div>
      );
    },
  },
  {
    id: 'emergency',
    header: tp.emergency.label,
    cell: ({ row }) => {
      const phone = row.original;
      if (!supportsEmergencyRegistration(phone) || phone.status !== 'active') return null;
      const state = emergencyState(phone);
      return <SoftBadge tone={EMERGENCY_TONE[state]}>{emergencyText(state, tp.emergency)}</SoftBadge>;
    },
  },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => {
      const phone = row.original;

      return (
        <div className="flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-8 w-8 p-0">
                <span className="sr-only">{tp.openMenu}</span>
                <EllipsisVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{tp.menu.actions}</DropdownMenuLabel>
              {!phone.isDefault && (
                <DropdownMenuItem onClick={() => onSetDefault(phone.id)}>
                  <Star className="h-4 w-4 mr-0.5" />
                  {tp.menu.setDefault}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => onEdit(phone)}>
                <Settings className="h-4 w-4 mr-0.5" />
                {tp.menu.settings}
              </DropdownMenuItem>
              {canManage && canSubmitVerification(phone) && (
                <DropdownMenuItem onClick={() => onFix(phone)}>
                  <Wrench className="h-4 w-4 mr-0.5" />
                  {numberLifecycle(phone) === 'rejected' ? tp.status.fixAndResubmit : tp.status.submitVerification}
                </DropdownMenuItem>
              )}
              {canManage && canRegisterEmergency(phone) && (
                <DropdownMenuItem onClick={() => onRegisterEmergency(phone)}>
                  <ShieldAlert className="h-4 w-4 mr-0.5" />
                  {tp.emergency.register}
                </DropdownMenuItem>
              )}
              {canManage && canRelease(phone) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => onDelete(phone)}
                    className="text-destructive focus:text-destructive focus:bg-destructive/10"
                  >
                    <Trash2 className="h-4 w-4 mr-0.5 text-destructive" />
                    {tp.menu.delete}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      );
    },
  },
  ];
}

/**
 * Whether a number offers "Record calls": a DIDWW number (its calls run on
 * LiveKit) where the server records calls. Telnyx numbers record per call
 * from the dialer.
 */
function canRecordCalls(phone: Pick<VoipPhoneNumber, 'provider'>): boolean {
  return phone.provider === 'didww' && isFeatureAvailable('call-recording');
}

/**
 * Whether a number is assigned to a member: a DIDWW number, whose calls ring
 * that member when it has no WeldDesk route. Other providers' numbers don't.
 */
function canAssignMember(phone: Pick<VoipPhoneNumber, 'provider'>): boolean {
  return phone.provider === 'didww';
}

export function PhoneNumberSettingsClient({
  phoneNumbers,
  isConfigured,
}: Readonly<PhoneNumberSettingsClientProps>) {
  const router = useRouter();
  const ts = getTranslations('settings');
  const tp = ts.phoneNumbers;
  const { can } = usePermissions();
  const canManage = can('telephony:manage');
  // Where numbers can't be bought, say so rather than "activate first".
  let noNumbersHint = isConfigured ? tp.noNumbersConfigured : tp.noNumbersUnconfigured;
  if (!isFeatureAvailable('phone-number-purchase')) noNumbersHint = tp.noNumbersPurchaseUnavailable;
  const [selectedNumber, setSelectedNumber] = useState<VoipPhoneNumber | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRecordCalls, setEditRecordCalls] = useState(false);
  const [editAssignedUserId, setEditAssignedUserId] = useState('');
  const [fixing, setFixing] = useState<VoipPhoneNumber | null>(null);

  // Mutation hooks. Each one refetches the list, which this component reads from its props.
  const updateMutation = useUpdatePhoneNumber();
  const deleteMutation = useDeletePhoneNumber();
  const setDefaultMutation = useSetDefaultPhoneNumber();
  const emergencyMutation = useRegisterEmergency();

  const isSaving = updateMutation.isPending;
  const isDeleting = deleteMutation.isPending;

  const handleRegisterEmergency = (phone: VoipPhoneNumber) => {
    emergencyMutation.mutate(
      { id: phone.id },
      {
        onSuccess: () => toast.success(tp.emergency.sent),
        onError: (error) =>
          toast.error(
            isApiError(error) && error.code === 'EMERGENCY_UNAVAILABLE' ? tp.emergency.unavailable : tp.emergency.failed,
          ),
      },
    );
  };

  const handleSetDefault = (numberId: string) => {
    setDefaultMutation.mutate(numberId, {
      onSuccess: () => {
        toast.success(tp.messages.defaultUpdated);
      },
      onError: () => {
        toast.error(tp.messages.defaultFailed);
      },
    });
  };

  const handleEdit = (phoneNumber: VoipPhoneNumber) => {
    setSelectedNumber(phoneNumber);
    setEditDisplayName(phoneNumber.displayName || '');
    setEditRecordCalls(phoneNumber.enableRecording === true);
    setEditAssignedUserId(phoneNumber.assignedUserId ?? '');
    setIsEditDialogOpen(true);
  };

  const handleSaveEdit = () => {
    if (!selectedNumber) return;
    // Sent only when it changed, so a number whose member has left can still be renamed.
    const reassigned =
      canAssignMember(selectedNumber) && editAssignedUserId !== (selectedNumber.assignedUserId ?? '');
    updateMutation.mutate(
      {
        id: selectedNumber.id,
        data: {
          displayName: editDisplayName || null,
          ...(canRecordCalls(selectedNumber) ? { enableRecording: editRecordCalls } : {}),
          ...(reassigned ? { assignedUserId: editAssignedUserId || null } : {}),
        },
      },
      {
        onSuccess: () => {
          toast.success(tp.messages.updated);
          setIsEditDialogOpen(false);
        },
        onError: () => {
          toast.error(tp.messages.updateFailed);
        },
      },
    );
  };

  const handleDelete = () => {
    if (!selectedNumber) return;
    deleteMutation.mutate(selectedNumber.id, {
      onSuccess: () => {
        toast.success(tp.messages.removed);
        setIsDeleteDialogOpen(false);
      },
      onError: () => {
        toast.error(tp.messages.removeFailed);
      },
    });
  };

  const columns = buildPhoneNumberColumns(tp, {
    onSetDefault: handleSetDefault,
    onEdit: handleEdit,
    onDelete: (phoneNumber) => {
      setSelectedNumber(phoneNumber);
      setIsDeleteDialogOpen(true);
    },
    onFix: setFixing,
    onRegisterEmergency: handleRegisterEmergency,
    canManage,
  });

  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const filterConfigs: FilterConfig[] = useMemo(() => {
    const countries = Array.from(
      new Set(phoneNumbers.map((p) => p.countryCode).filter(Boolean) as string[]),
    ).sort((a, b) => a.localeCompare(b));
    return [
      {
        field: 'type',
        label: tp.columns.type,
        filterType: 'select',
        options: NUMBER_TYPES.map((t) => ({ value: t.value, label: tp.numberTypes[t.labelKey] })),
      },
      {
        field: 'country',
        label: tp.columns.country,
        filterType: 'select',
        searchable: true,
        options: countries.map((c) => ({
          value: c,
          label: COUNTRIES.find((co) => co.code === c)?.name ?? c,
        })),
      },
    ];
  }, [phoneNumbers, tp]);

  const filteredPhoneNumbers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return phoneNumbers.filter((p) => {
      for (const f of activeFilters) {
        if (!f.value) continue;
        if (f.field === 'type' && normalizeNumberType(p.numberType) !== f.value) return false;
        if (f.field === 'country' && p.countryCode !== f.value) return false;
      }
      if (q) {
        const haystack = [
          p.phoneNumber,
          p.formattedNumber,
          p.displayName,
          p.countryCode,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [phoneNumbers, activeFilters, searchQuery]);

  const table = useReactTable({
    data: filteredPhoneNumbers,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{tp.title}</h1>
        <p className="text-muted-foreground">{tp.description}</p>
      </div>

      <PendingPortsSection />

      <NumberAttentionSection
        phoneNumbers={phoneNumbers}
        formatNumber={displayNumber}
        onFix={setFixing}
        canManage={canManage}
      />

      <div className="space-y-3">
        {/* Filters */}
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
            <ExpandingSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={tp.searchPlaceholder} />
            {isFeatureAvailable('phone-number-purchase') && canManage && (
              <>
                {NUMBER_PORTING_OFFERED && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={!isConfigured}
                    onClick={() => router.push('/settings/apps/phone-numbers/port')}
                  >
                    {tp.portButton}
                  </Button>
                )}
                <Button
                  size="sm"
                  className="h-8"
                  disabled={!isConfigured}
                  onClick={() => router.push('/settings/apps/phone-numbers/new-number')}
                >
                  <Plus className="h-4 w-4 mr-0.5" />
                  {tp.buyButton}
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-md border">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <TableHead key={header.id} className="text-[13.5px]" style={{ width: header.getSize() }}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows?.length ? (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="h-[42px] py-0 px-3" style={{ width: cell.column.getSize() }}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-24 text-center">
                    <p className="text-sm font-medium">{tp.noNumbers}</p>
                    <p className="text-xs mt-1 text-muted-foreground">{noNumbersHint}</p>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Edit Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tp.editDialog.title}</DialogTitle>
            <DialogDescription>
              {tp.editDialog.description}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>{tp.editDialog.phoneNumberLabel}</Label>
              <Input
                value={
                  selectedNumber?.formattedNumber ||
                  formatPhoneNumber(selectedNumber?.phoneNumber || '')
                }
                disabled
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="displayName">{tp.editDialog.displayNameLabel}</Label>
              <Input
                id="displayName"
                value={editDisplayName}
                onChange={(e) => setEditDisplayName(e.target.value)}
                placeholder={tp.editDialog.displayNamePlaceholder}
              />
              <p className="text-sm text-muted-foreground">
                {tp.editDialog.displayNameDescription}
              </p>
            </div>
            {selectedNumber && canRecordCalls(selectedNumber) && (
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="recordCalls">{tp.editDialog.recordCallsLabel}</Label>
                  <p id="recordCallsDescription" className="text-sm text-muted-foreground">
                    {tp.editDialog.recordCallsDescription}
                  </p>
                </div>
                <Switch
                  id="recordCalls"
                  checked={editRecordCalls}
                  onCheckedChange={setEditRecordCalls}
                  aria-describedby="recordCallsDescription"
                />
              </div>
            )}
            {selectedNumber && canAssignMember(selectedNumber) && (
              <div className="space-y-2">
                <Label htmlFor="assignedMember">{tp.editDialog.assignedMemberLabel}</Label>
                <MemberSelect
                  id="assignedMember"
                  value={editAssignedUserId}
                  onChange={setEditAssignedUserId}
                  placeholder={tp.editDialog.assignedMemberNobody}
                  disabled={!canManage}
                />
                <p className="text-sm text-muted-foreground" data-testid="phone-number-routing-hint">
                  {tp.editDialog.routingHint}
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditDialogOpen(false)}>
              {tp.editDialog.cancel}
            </Button>
            <Button onClick={handleSaveEdit} disabled={isSaving}>
              {isSaving ? (
                <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" />{tp.editDialog.saving}</>
              ) : (
                tp.editDialog.save
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tp.deleteDialog.title}</DialogTitle>
            <DialogDescription>
              {selectedNumber?.provider === 'didww' ? tp.status.releaseDescription : tp.deleteDialog.description}
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <p className="font-mono text-center text-lg">
              {selectedNumber?.formattedNumber ||
                formatPhoneNumber(selectedNumber?.phoneNumber || '')}
            </p>
            {selectedNumber?.displayName && (
              <p className="text-center text-muted-foreground">
                {selectedNumber.displayName}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
              {tp.deleteDialog.cancel}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={isDeleting}>
              {isDeleting ? (
                <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" />{tp.deleteDialog.removing}</>
              ) : (
                tp.deleteDialog.remove
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ResubmitVerificationDialog
        phone={fixing}
        displayNumber={fixing ? displayNumber(fixing) : ''}
        onOpenChange={(open) => {
          if (!open) setFixing(null);
        }}
      />
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Pending ports section — shown above the main numbers list whenever the
// workspace has port-in orders that haven't reached 'completed' or 'cancelled'.
// ──────────────────────────────────────────────────────────────────────────────

const PENDING_STATUSES: Set<PortingOrderStatus> = new Set([
  'draft',
  'awaiting_documents',
  'submitted',
  'in_process',
  'exception',
]);

function PendingPortsSection() {
  const router = useRouter();
  const { data: orders } = usePortingOrders();
  const tp = getTranslations('settings').phoneNumbers;
  const pending = (orders ?? []).filter((o) => PENDING_STATUSES.has(o.status));
  if (pending.length === 0) return null;

  return (
    <div className="mb-6 rounded-md border bg-muted/20 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">{tp.pendingPorts}</h3>
          <p className="text-xs text-muted-foreground">
            {tp.pendingPortsDescription}
          </p>
        </div>
      </div>
      <div className="space-y-2">
        {pending.map((order) => (
          <div
            key={order.id}
            className="flex items-center justify-between rounded border bg-background p-3"
          >
            <div className="flex items-center gap-3">
              <span className="font-medium">{order.formattedNumber ?? order.phoneNumber}</span>
              <Badge variant={order.status === 'exception' ? 'destructive' : 'outline'}>
                {order.status.replace('_', ' ')}
              </Badge>
              {order.substatus && (
                <span className="text-xs text-muted-foreground">{order.substatus}</span>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.push(`/settings/apps/phone-numbers/port/${order.id}`)}
            >
              {tp.viewButton}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
