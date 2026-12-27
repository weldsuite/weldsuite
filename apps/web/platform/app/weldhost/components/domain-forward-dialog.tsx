import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '@weldsuite/ui/components/alert';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import type { DnsRecordInTheWay, DomainForward } from '@weldsuite/core-api-client/schemas/domain-forwards';
import { useCreateDomainForward, useUpdateDomainForward } from '@/hooks/queries/use-host-queries';
import { useI18n } from '@/lib/i18n/provider';
import { forwardHostname, forwardTarget, recordsInTheWay } from '../lib/domain-forward';
import { hostErrorMessage } from '../lib/weldreach';

interface DomainForwardDialogProps {
  domainId: string;
  domainName: string;
  /** The forward to change; without one, a new forward is added. */
  forward: DomainForward | null;
  onClose: () => void;
}

/** Adds a forward or changes one. Mounted only while it is open. */
export function DomainForwardDialog({
  domainId,
  domainName,
  forward,
  onClose,
}: Readonly<DomainForwardDialogProps>) {
  const { t } = useI18n();
  const tf = t.host.domainForwards;
  const create = useCreateDomainForward(domainId);
  const update = useUpdateDomainForward(domainId);
  const saving = create.isPending || update.isPending;
  // The records the last attempt found in the way; saving again replaces them.
  const [inTheWay, setInTheWay] = useState<DnsRecordInTheWay[] | null>(null);

  const schema = useMemo(
    () =>
      z.object({
        name: z.string().refine((name) => forwardHostname(name, domainName) !== null, tf.hostnameInvalid),
        includeWww: z.boolean(),
        target: z.string().refine((target) => forwardTarget(target) !== null, tf.targetInvalid),
        statusCode: z.enum(['301', '302']),
        keepPath: z.boolean(),
      }),
    [domainName, tf],
  );
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: {
      name: '',
      includeWww: true,
      target: forward?.targetUrl ?? '',
      statusCode: forward?.statusCode === 302 ? '302' : '301',
      keepPath: forward?.keepPath ?? true,
    },
  });
  const wholeDomain = forwardHostname(form.watch('name'), domainName) === domainName;
  const named = (text: string) => text.replace('{domain}', domainName);

  const submit = form.handleSubmit(async (values) => {
    const hostname = forwardHostname(values.name, domainName);
    const targetUrl = forwardTarget(values.target);
    if (!hostname || !targetUrl) return;
    const rule = {
      targetUrl,
      statusCode: values.statusCode === '302' ? (302 as const) : (301 as const),
      keepPath: values.keepPath,
    };
    try {
      if (forward) {
        await update.mutateAsync({ id: forward.id, data: rule });
      } else {
        await create.mutateAsync({
          ...rule,
          hostname,
          includeWww: values.includeWww && hostname === domainName,
          replaceRecords: inTheWay !== null,
        });
      }
      toast.success(forward ? tf.updated : tf.added);
      onClose();
    } catch (err) {
      const records = recordsInTheWay(err);
      if (records) setInTheWay(records);
      else toast.error(hostErrorMessage(err, forward ? tf.updateFailed : tf.addFailed, t.host.weldReach));
    }
  });

  let submitLabel = forward ? tf.save : tf.add;
  if (inTheWay) submitLabel = tf.replace;
  if (saving) submitLabel = tf.saving;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <Form {...form}>
          <form onSubmit={(event) => void submit(event)} className="space-y-5" noValidate>
            <DialogHeader>
              <DialogTitle>{forward ? tf.editTitle : named(tf.addTitle)}</DialogTitle>
              <DialogDescription>{forward ? tf.editDescription : tf.description}</DialogDescription>
            </DialogHeader>

            {!forward && (
              <div className="space-y-3">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tf.hostname}</FormLabel>
                      <div className="flex items-center gap-2">
                        <FormControl>
                          <Input
                            placeholder={tf.hostnamePlaceholder}
                            autoCapitalize="none"
                            autoCorrect="off"
                            autoComplete="off"
                            spellCheck={false}
                            {...field}
                            onChange={(event) => {
                              field.onChange(event);
                              // Another address has other records in its way.
                              setInTheWay(null);
                            }}
                          />
                        </FormControl>
                        <span className="max-w-[50%] shrink-0 truncate text-sm text-muted-foreground">
                          .{domainName}
                        </span>
                      </div>
                      <FormDescription>{named(tf.hostnameHint)}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {wholeDomain && (
                  <FormField
                    control={form.control}
                    name="includeWww"
                    render={({ field }) => (
                      <FormItem className="flex items-center gap-2 space-y-0">
                        <FormControl>
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={(checked) => {
                              field.onChange(checked === true);
                              setInTheWay(null);
                            }}
                          />
                        </FormControl>
                        <FormLabel className="font-normal">{named(tf.includeWww)}</FormLabel>
                      </FormItem>
                    )}
                  />
                )}
              </div>
            )}

            <FormField
              control={form.control}
              name="target"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tf.target}</FormLabel>
                  <FormControl>
                    <Input
                      type="url"
                      inputMode="url"
                      placeholder={tf.targetPlaceholder}
                      autoCapitalize="none"
                      autoCorrect="off"
                      autoComplete="off"
                      spellCheck={false}
                      required
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="statusCode"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tf.type}</FormLabel>
                  <FormControl>
                    <RadioGroup value={field.value} onValueChange={field.onChange} aria-label={tf.type}>
                      <RedirectType value="301" label={tf.permanent} hint={tf.permanentHint} />
                      <RedirectType value="302" label={tf.temporary} hint={tf.temporaryHint} />
                    </RadioGroup>
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="keepPath"
              render={({ field }) => (
                <FormItem className="grid grid-cols-[auto_1fr] items-start gap-x-2 gap-y-1 space-y-0">
                  <FormControl>
                    <Checkbox
                      className="mt-0.5"
                      checked={field.value}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                    />
                  </FormControl>
                  <FormLabel>{tf.keepPath}</FormLabel>
                  <FormDescription className="col-start-2">{named(tf.keepPathHint)}</FormDescription>
                </FormItem>
              )}
            />

            {inTheWay && <DnsRecordsInTheWay records={inTheWay} />}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                {tf.cancel}
              </Button>
              <Button type="submit" disabled={saving}>
                {submitLabel}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function RedirectType({ value, label, hint }: Readonly<{ value: string; label: string; hint: string }>) {
  const id = `forward-type-${value}`;
  return (
    <div className="grid grid-cols-[auto_1fr] items-start gap-x-2">
      <RadioGroupItem value={value} id={id} aria-describedby={`${id}-hint`} className="mt-0.5" />
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <p id={`${id}-hint`} className="col-start-2 text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

/** The DNS records a forward replaces, and what that does. */
function DnsRecordsInTheWay({ records }: Readonly<{ records: DnsRecordInTheWay[] }>) {
  const { t } = useI18n();
  const tf = t.host.domainForwards;
  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>{tf.inTheWayTitle}</AlertTitle>
      <AlertDescription className="min-w-0 text-current">
        <p>{tf.inTheWay}</p>
        <ul className="mt-1 w-full space-y-0.5 font-mono text-xs">
          {records.map((record) => (
            <li key={`${record.type} ${record.name} ${record.value}`} className="break-all">
              {record.type} {record.name} {record.value}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
