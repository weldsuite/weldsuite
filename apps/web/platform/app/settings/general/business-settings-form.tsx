
import { useTranslations } from '@weldsuite/i18n/client';
import { useEffect, useState, useRef, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useBlocker } from '@tanstack/react-router';
import { useOrganization } from '@/lib/auth';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { FloatingSaveBar } from '@weldsuite/ui/components/floating-save-bar';
import { Input } from '@weldsuite/ui/components/input';
import { Separator } from '@weldsuite/ui/components/separator';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { Loader2, Check, ChevronsUpDown } from 'lucide-react';
import { TIMEZONES } from '@/lib/timezones';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useWorkspaceSettings, useUpdateWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { useI18n } from '@/lib/i18n/provider';
import { CountrySelect } from '@/components/settings/country-select';
import { checkVatNumber, vatPlaceholderForCountry } from '@weldsuite/app-api-client/schemas/vat-number';
import { WorkspaceSlugCard } from './workspace-slug-card';
import { WorkspaceNameSection } from './workspace-name-section';
import { DeleteWorkspaceSection } from './delete-workspace-section';
import { useCurrentMember } from '@/hooks/use-current-member';
import { ReadOnlyNotice } from '@/components/settings/read-only-notice';
import { useMayChange } from '@/hooks/use-may-change';
import { LogoUpload } from './logo-upload';
import { businessSettingsPayload, type BusinessSettingsFormValues } from './business-settings-payload';
import { SettingsGeneralSkeleton } from '@/app/settings/skeletons';

interface VatMessages {
  /** Shown with `{country}` / `{example}` filled in when the number does not fit an EU/GB format. */
  vatInvalid: (country: string, example: string) => string;
  /** Shown when a tax ID of a country without a VAT pattern is not letters and digits. */
  taxIdInvalid: string;
}

// Contact person and address are optional, as in Settings › Legal entities and
// the API: a save of the company details alone must not be blocked (TASK-1425).
function getBusinessSettingsSchema(st: ReturnType<typeof useTranslations>, vat: VatMessages) {
  return z.object({
    timezone: z.string().optional(),
    legalName: z.string().optional(),
    tradingName: z.string().optional(),
    contactFirstName: z.string().optional(),
    contactLastName: z.string().optional(),
    email: z
      .string()
      .optional()
      .refine(
        (value) => !value?.trim() || z.string().email().safeParse(value.trim()).success,
        st('sweep.settings.business.validation.validEmailRequired'),
      ),
    phone: z.string().optional(),
    addressLine1: z.string().optional(),
    addressLine2: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    postalCode: z.string().optional(),
    countryCode: z.string().min(2, st('sweep.settings.business.validation.countryRequired')).max(2),
    taxId: z.string().optional(),
    registrationNumber: z.string().optional(),
  }).superRefine((data, ctx) => {
    // Same check the API runs (`@weldsuite/app-api-client/schemas/vat-number`); empty stays allowed.
    const check = checkVatNumber(data.taxId, data.countryCode);
    if (check.valid) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['taxId'],
      message: check.prefix && check.example ? vat.vatInvalid(check.prefix, check.example) : vat.taxIdInvalid,
    });
  });
}

type BusinessSettingsValues = z.infer<ReturnType<typeof getBusinessSettingsSchema>>;

interface WorkspaceBusinessSettingsData {
  timezone?: string;
  legalName?: string;
  tradingName?: string;
  contactFirstName?: string;
  contactLastName?: string;
  email?: string;
  phone?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  vatNumber?: string;
  registrationNumber?: string;
  logoUrl?: string | null;
}

export function BusinessSettingsForm({ notice }: Readonly<{ notice?: ReactNode }> = {}) {
  const { t, format } = useI18n();
  const st = useTranslations();
  const ts = t.settings.generalSettings;
  const example = (value: string) => format(ts.examplePlaceholder, { example: value });
  const { data: settingsData, isLoading } = useWorkspaceSettings();
  const { data: member } = useCurrentMember();
  const { organization } = useOrganization();
  const updateMutation = useUpdateWorkspaceSettings();
  const isSaving = updateMutation.isPending;
  const canChange = useMayChange('general:update');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [timezoneOpen, setTimezoneOpen] = useState(false);
  // What the API returned, before the form's defaults: a save sends only what differs from it.
  const loadedValues = useRef<BusinessSettingsFormValues>({ countryCode: '' });

  const form = useForm<BusinessSettingsValues>({
    resolver: zodResolver(
      getBusinessSettingsSchema(st, {
        vatInvalid: (country, example) => format(ts.validation.vatInvalid, { country, example }),
        taxIdInvalid: ts.validation.taxIdInvalid,
      }),
    ),
    defaultValues: {
      timezone: 'Europe/Amsterdam',
      legalName: '',
      tradingName: '',
      contactFirstName: '',
      contactLastName: '',
      email: '',
      phone: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      countryCode: 'NL',
      taxId: '',
      registrationNumber: '',
    },
  });

  useEffect(() => {
    if (settingsData?.data) {
      const ws = settingsData.data as WorkspaceBusinessSettingsData;
      const loaded: BusinessSettingsFormValues = {
        timezone: ws.timezone || '',
        legalName: ws.legalName || '',
        tradingName: ws.tradingName || '',
        contactFirstName: ws.contactFirstName || '',
        contactLastName: ws.contactLastName || '',
        email: ws.email || '',
        phone: ws.phone || '',
        addressLine1: ws.addressLine1 || '',
        addressLine2: ws.addressLine2 || '',
        city: ws.city || '',
        state: ws.state || '',
        postalCode: ws.postalCode || '',
        countryCode: ws.country || '',
        taxId: ws.vatNumber || '',
        registrationNumber: ws.registrationNumber || '',
      };
      loadedValues.current = loaded;
      // The settings reload after every save, the logo's own included: what is
      // typed and not saved yet stays (TASK-870).
      form.reset(
        {
          ...loaded,
          timezone: loaded.timezone || 'Europe/Amsterdam',
          countryCode: loaded.countryCode || 'NL',
        },
        { keepDirtyValues: true },
      );
      setLogoUrl(ws.logoUrl || null);
    }
  }, [settingsData, form]);

  const handleLogoUploaded = async (url: string) => {
    setLogoUrl(url);
    try {
      await updateMutation.mutateAsync({ logoUrl: url });
    } catch {
      // Toast already shown by upload component; settings save is best-effort here
    }
  };

  const handleLogoRemoved = async () => {
    setLogoUrl(null);
    try {
      await updateMutation.mutateAsync({ logoUrl: null });
      toast.success(t.settings.messages.settingsSaved);
    } catch {
      toast.error(t.settings.messages.failedToSave);
    }
  };

  const onSubmit = async (data: BusinessSettingsValues) => {
    try {
      // Only the fields the member changed: an untouched field never clears
      // what the default legal entity holds (TASK-1464).
      const payload = businessSettingsPayload(data, loadedValues.current);
      const changed = Object.keys(payload).length > 0;
      if (changed) await updateMutation.mutateAsync(payload);
      loadedValues.current = data;
      form.reset(data);
      // Enter in an unchanged form saves nothing, so it doesn't say it did.
      if (changed) toast.success(t.settings.messages.settingsSaved);
      return true;
    } catch (error) {
      console.error('Error saving settings:', error);
      toast.error(error instanceof Error ? error.message : t.settings.messages.failedToSave);
      return false;
    }
  };

  const isDirty = form.formState.isDirty;
  const { proceed, reset, status } = useBlocker({
    shouldBlockFn: () => isDirty,
    withResolver: true,
    enableBeforeUnload: isDirty,
  });
  const blocked = status === 'blocked';

  // A blocked save says so: the field errors may be below the fold (TASK-1425).
  const onInvalid = () => {
    toast.error(ts.validation.checkFields);
  };

  const handleSaveAndProceed = async () => {
    const isValid = await form.trigger();
    if (!isValid) {
      if (reset) reset();
      onInvalid();
      return;
    }
    const data = form.getValues();
    const success = await onSubmit(data);
    if (success && proceed) {
      proceed();
    }
  };

  if (isLoading) {
    return <SettingsGeneralSkeleton />;
  }

  return (
    <Form {...form}>
      <form id="business-settings" onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="space-y-8">
        {/* Page Header */}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
          <p className="text-muted-foreground">{ts.description}</p>
        </div>

        {!canChange && <ReadOnlyNotice />}

        {notice}

        {/* Workspace name */}
        <WorkspaceNameSection />

        <Separator />

        {/* Workspace identifier (slug) */}
        <WorkspaceSlugCard />

        <Separator />

        <fieldset disabled={!canChange} className="min-w-0 space-y-8">
        {/* Company Logo */}
        <LogoUpload
          currentLogoUrl={logoUrl}
          companyName={form.watch('tradingName') || form.watch('legalName') || organization?.name || ''}
          onLogoUploaded={handleLogoUploaded}
          onLogoRemoved={handleLogoRemoved}
        />

        <Separator />

        {/* Timezone */}
        <div>
          <h3 className="text-lg font-semibold mb-1">{ts.timezone.title}</h3>
          <p className="text-sm text-muted-foreground mb-4">
            {ts.timezone.description}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="timezone"
            render={({ field }) => {
              const selectedTz = TIMEZONES.find((tz) => tz.id === field.value);
              return (
                <FormItem className="flex flex-col">
                  <Popover open={timezoneOpen} onOpenChange={setTimezoneOpen}>
                    <PopoverTrigger asChild>
                      <FormControl>
                        <Button
                          type="button"
                          variant="outline"
                          role="combobox"
                          aria-expanded={timezoneOpen}
                          className={cn(
                            'w-full justify-between font-normal',
                            !selectedTz && 'text-muted-foreground'
                          )}
                        >
                          {selectedTz ? selectedTz.label : ts.timezone.placeholder}
                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </FormControl>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] p-0"
                      align="start"
                      onOpenAutoFocus={() => {
                        requestAnimationFrame(() => {
                          const list = document.querySelector<HTMLDivElement>(
                            '[data-business-timezone-list]'
                          );
                          if (!list) return;
                          const item = list.querySelector<HTMLElement>(
                            '[cmdk-item][data-selected="true"]'
                          );
                          if (!item) return;
                          const offset = item.offsetTop - list.clientHeight * 0.6 + item.clientHeight / 2;
                          list.scrollTop = Math.max(0, offset);
                        });
                      }}
                    >
                      <Command defaultValue={selectedTz?.label}>
                        <CommandInput placeholder={st('sweep.settings.business.searchTimezonePlaceholder')} />
                        <CommandList
                          data-business-timezone-list
                          className="max-h-[240px] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-muted-foreground/20 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent"
                        >
                          <CommandEmpty>{st('sweep.settings.business.noTimezoneFound')}</CommandEmpty>
                          <CommandGroup className="pr-0">
                            {TIMEZONES.map((tz) => {
                              const isCurrent = field.value === tz.id;
                              return (
                                <CommandItem
                                  key={tz.id}
                                  value={tz.label}
                                  onSelect={() => {
                                    field.onChange(tz.id);
                                    setTimezoneOpen(false);
                                  }}
                                  className={cn(
                                    'flex justify-between',
                                    isCurrent && 'bg-accent text-accent-foreground'
                                  )}
                                >
                                  {tz.label}
                                  <Check
                                    className={cn(
                                      'h-4 w-4',
                                      field.value === tz.id ? 'opacity-100' : 'opacity-0'
                                    )}
                                  />
                                </CommandItem>
                              );
                            })}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <FormMessage />
                </FormItem>
              );
            }}
          />
          </div>
        </div>

        <Separator />

        {/* Company Details */}
        <div>
          <h3 className="text-lg font-semibold mb-4">{ts.companyDetails}</h3>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="legalName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.legalName}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('Acme Corporation B.V.')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="tradingName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.tradingName}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('Acme Corp')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="taxId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.vatTaxId}</FormLabel>
                    <FormControl>
                      <Input placeholder={example(vatPlaceholderForCountry(form.watch('countryCode')))} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="registrationNumber"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.registrationNumber}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('KVK 12345678')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>
        </div>

        <Separator />

        {/* Contact Person */}
        <div>
          <h3 className="text-lg font-semibold mb-4">{ts.contactPerson}</h3>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="contactFirstName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.firstName}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('Jan')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="contactLastName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.lastName}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('de Vries')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.email}</FormLabel>
                    <FormControl>
                      <Input type="email" placeholder={example('info@example.nl')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.phone}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('+31 20 123 4567')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>
        </div>

        <Separator />

        {/* Address */}
        <div>
          <h3 className="text-lg font-semibold mb-4">{ts.address}</h3>
          <div className="space-y-4">
            <FormField
              control={form.control}
              name="addressLine1"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{ts.address}</FormLabel>
                  <FormControl>
                    <Input placeholder={example('Keizersgracht 100')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="addressLine2"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{ts.addressLine2}</FormLabel>
                  <FormControl>
                    <Input placeholder={example(ts.addressLine2Placeholder)} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="postalCode"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.postalCode}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('1015 AA')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="city"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.city}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('Amsterdam')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="state"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{ts.provinceState}</FormLabel>
                    <FormControl>
                      <Input placeholder={example('Noord-Holland')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="countryCode"
                render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <FormLabel>{ts.country}</FormLabel>
                    <FormControl>
                      <CountrySelect
                        value={field.value}
                        onChange={(code) => field.onChange(code)}
                        onBlur={field.onBlur}
                        placeholder={ts.selectCountry}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>
        </div>

        </fieldset>

        <FloatingSaveBar
          formId="business-settings"
          dirty={isDirty}
          saving={isSaving}
          onCancel={() => form.reset()}
          saveLabel={t.settings.actions.saveChanges}
        />
      </form>

      {/* Danger zone — owner-only workspace deletion. */}
      {member?.role === 'OWNER' && (
        <>
          <Separator className="my-8" />
          <DeleteWorkspaceSection />
        </>
      )}

      <Dialog
        open={blocked}
        onOpenChange={(open) => {
          if (!open && reset) reset();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{st('sweep.settings.business.unsavedChanges.title')}</DialogTitle>
            <DialogDescription>
              {st('sweep.settings.business.unsavedChanges.description')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => proceed?.()}
              disabled={isSaving}
            >
              {st('sweep.settings.business.unsavedChanges.discard')}
            </Button>
            <Button
              type="button"
              onClick={handleSaveAndProceed}
              disabled={isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  {t.settings.actions.saving}
                </>
              ) : (
                t.settings.actions.saveChanges
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Form>
  );
}
