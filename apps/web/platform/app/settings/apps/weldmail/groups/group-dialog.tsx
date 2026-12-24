import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Switch } from '@weldsuite/ui/components/switch';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { isSharedWeldMailDomain } from '@weldsuite/app-api-client/schemas/outbound-mail';
import { useMailDomains, useWeldMailDomain } from '@/hooks/queries/use-mail-queries';
import { useCreateMailGroup, useUpdateMailGroup } from '@/hooks/queries/use-mail-group-queries';
import { useDomains } from '@/hooks/queries/use-host-queries';
import { getTranslations } from '@/lib/i18n';
import {
  createGroupFormSchema,
  describeGroupError,
  groupFormDefaults,
  groupFormToInput,
  joinAddress,
  splitAddress,
  type GroupFormValues,
} from './group-form';

export interface GroupMailboxOption {
  id: string;
  email: string;
  name: string;
}

interface GroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group being edited; none creates one. */
  group: MailGroupRow | null;
  /** The workspace's mailboxes: the only things that can be members. */
  mailboxes: GroupMailboxOption[];
}

/**
 * Domains a new group address can be on, as the account dialog offers them: the
 * workspace's free WeldMail domain, verified mail domains, and active WeldHost
 * domains. The group's current domain stays in the list when it is edited, so
 * saving a rename of the group never asks to move the address.
 */
function useGroupDomains(open: boolean, currentDomain: string): string[] {
  const weldMailDomain = useWeldMailDomain();
  const hostDomains = useDomains({ status: 'active', pageSize: 100 });
  const mailDomains = useMailDomains(open);

  return useMemo(() => {
    const free = weldMailDomain.data?.data?.domain;
    // A plan for private people has addresses on the WeldMail domain only.
    if (weldMailDomain.data?.data?.ownDomains === false) {
      return [...new Set([...(currentDomain ? [currentDomain] : []), ...(free ? [free] : [])])];
    }
    const verified = (mailDomains.data?.data ?? [])
      .filter((d) => d.dnsStatus === 'verified' && d.isActive && !isSharedWeldMailDomain(d.domainName))
      .map((d) => d.domainName);
    const host = (hostDomains.data?.domains ?? [])
      .filter((d) => d.status === 'active' && d.fullDomain)
      .map((d) => d.fullDomain);
    return [...new Set([...(currentDomain ? [currentDomain] : []), ...(free ? [free] : []), ...verified, ...host])];
  }, [weldMailDomain.data, mailDomains.data, hostDomains.data, currentDomain]);
}

/**
 * Create or edit a group: its name, address, member mailboxes and whether
 * members may send as it. A failed save (address taken, domain not allowed) is
 * shown in the dialog, not only as a toast, so what to fix stays in view.
 */
export function GroupDialog({ open, onOpenChange, group, mailboxes }: Readonly<GroupDialogProps>) {
  const tg = getTranslations('settings').weldmail.groups;
  const td = tg.dialog;
  const createGroup = useCreateMailGroup();
  const updateGroup = useUpdateMailGroup();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const editing = group !== null;
  const domains = useGroupDomains(open, group ? splitAddress(group.email).domain : '');
  const schema = useMemo(() => createGroupFormSchema(tg.validation), [tg.validation]);
  const form = useForm<GroupFormValues>({
    resolver: zodResolver(schema),
    defaultValues: groupFormDefaults(group, domains[0] ?? ''),
  });

  // Starts every opening from the group (or empty), without the last error.
  useEffect(() => {
    if (!open) return;
    setSubmitError(null);
    form.reset(groupFormDefaults(group, domains[0] ?? ''));
    // `domains` only seeds the default domain; later loads are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, group, form]);

  // Domains arrive after the dialog opens: preselect the first one for a new group.
  const domainValue = form.watch('domain');
  useEffect(() => {
    if (open && !editing && !domainValue && domains[0]) form.setValue('domain', domains[0]);
  }, [open, editing, domainValue, domains, form]);

  const localPart = form.watch('localPart');
  const memberOptions = useMemo(
    () => mailboxes.map((m) => ({ value: m.id, label: m.name || m.email, description: m.name && m.name !== m.email ? m.email : undefined })),
    [mailboxes],
  );
  const pending = createGroup.isPending || updateGroup.isPending;

  const onSubmit = async (values: GroupFormValues) => {
    setSubmitError(null);
    const input = groupFormToInput(values);
    try {
      if (group) {
        await updateGroup.mutateAsync({ id: group.id, ...input });
        toast.success(tg.messages.updated);
      } else {
        await createGroup.mutateAsync(input);
        toast.success(tg.messages.created);
      }
      onOpenChange(false);
    } catch (err) {
      setSubmitError(describeGroupError(err, tg.errors));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[540px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? td.editTitle : td.createTitle}</DialogTitle>
          <DialogDescription>{td.description}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <ErrorBanner error={submitError} />

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{td.name}</FormLabel>
                  <FormControl>
                    <Input placeholder={td.namePlaceholder} autoComplete="off" {...field} />
                  </FormControl>
                  <FormDescription>{td.nameHelp}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="space-y-2">
              <div className="flex gap-2 items-start">
                <FormField
                  control={form.control}
                  name="localPart"
                  render={({ field }) => (
                    <FormItem className="flex-1 min-w-0">
                      <FormLabel>{td.address}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={td.addressPlaceholder}
                          autoComplete="off"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          inputMode="email"
                          {...field}
                          onChange={(e) => field.onChange(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="domain"
                  render={({ field }) => (
                    <FormItem className="min-w-0 sm:w-56">
                      <FormLabel>{td.domain}</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange} disabled={domains.length === 0}>
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder={td.chooseDomain} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {domains.map((domain) => (
                            <SelectItem key={domain} value={domain}>
                              @{domain}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              {domains.length === 0 && <InfoBanner variant="warning">{td.noDomains}</InfoBanner>}
              {localPart && domainValue && (
                <p className="text-xs text-muted-foreground">
                  {td.addressWillBe} <strong>{joinAddress(localPart, domainValue)}</strong>
                </p>
              )}
            </div>

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{td.descriptionLabel}</FormLabel>
                  <FormControl>
                    <Textarea rows={2} placeholder={td.descriptionPlaceholder} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="memberAccountIds"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{td.members}</FormLabel>
                  <FormControl>
                    <MultiSelect
                      modal
                      options={memberOptions}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={td.membersPlaceholder}
                      searchPlaceholder={td.membersSearch}
                      emptyText={td.membersEmpty}
                      aria-label={td.members}
                    />
                  </FormControl>
                  <FormDescription>{td.membersHelp}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="allowSendAs"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between gap-4 rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>{td.allowSendAs}</FormLabel>
                    <FormDescription>{td.allowSendAsHelp}</FormDescription>
                  </div>
                  <FormControl>
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between gap-4 rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>{td.isActive}</FormLabel>
                    <FormDescription>{td.isActiveHelp}</FormDescription>
                  </div>
                  <FormControl>
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {td.cancel}
              </Button>
              <Button type="submit" disabled={pending} data-testid="group-save-btn">
                {pending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                {editing ? td.save : td.create}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
