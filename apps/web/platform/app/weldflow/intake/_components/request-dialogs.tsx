import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { format, isValid, parse } from 'date-fns';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { InstantiateTemplateInput } from '@weldsuite/app-api-client/domains/project-closing';
import type { ProjectRequest } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { useI18n } from '@/lib/i18n/provider';
import { formatMediumDate, useDateLocale } from '@/lib/i18n/date-locale';
import { numberFieldText, parseLocaleNumber } from '@/lib/i18n/parse-number';
import { useAppApi } from '@/lib/api/use-app-api';
import { useCreateProjectFromTemplate } from '@/hooks/queries/use-project-closing-queries';
import { TemplatePicker } from '@/app/weldflow/components/template-picker';
import { TemplateProjectForm } from '@/app/weldflow/components/template-project-form';
import { useConvertProjectRequest, useCreateProjectRequest, useUpdateProjectRequest } from '@/hooks/queries/use-flow-portfolio-queries';
import { projectKeys } from '@/hooks/queries/use-projects-queries';
import { formatMoney, needsText, parseNeededSkills } from '../_lib/intake';

const DATE = /^(\d{4}-\d{2}-\d{2})?$/;
const DAY = 'yyyy-MM-dd';

/** A `yyyy-MM-dd` value as a date, or undefined when empty or not a date. */
function toDay(value: string): Date | undefined {
  const parsed = value ? parse(value, DAY, new Date()) : undefined;
  return parsed && isValid(parsed) ? parsed : undefined;
}
/** Amounts are typed as the person's own language writes them ("120,000" in English, "45.000" in Dutch). */
const requestSchema = (intlLocale: string, errors: { titleRequired: string; amountInvalid: string }) => {
  const amount = z
    .string()
    .refine((value) => value.trim() === '' || (parseLocaleNumber(value, intlLocale) ?? -1) >= 0, errors.amountInvalid);
  return z.object({
    title: z.string().trim().min(1, errors.titleRequired).max(255),
    businessCase: z.string().max(10_000),
    estimatedCost: amount,
    estimatedValue: amount,
    desiredStart: z.string().regex(DATE),
    desiredEnd: z.string().regex(DATE),
    needs: z.string().max(1000),
  });
};
type RequestValues = z.infer<ReturnType<typeof requestSchema>>;

/** File a new project request, or edit one that is still new or being assessed. */
export function RequestFormDialog({ open, request, onClose, onSaved }: Readonly<{ open: boolean; request: ProjectRequest | null; onClose: () => void; onSaved: (id: string) => void }>) {
  const { t, language } = useI18n();
  const { dateFnsLocale, intlLocale } = useDateLocale();
  const copy = t.flowPortfolio.intake.form;
  const schema = useMemo(
    () => requestSchema(intlLocale, { titleRequired: t.flowApprovals.changes.form.titleRequired, amountInvalid: t.flowPortfolio.common.amountInvalid }),
    [intlLocale, t],
  );
  const create = useCreateProjectRequest();
  const update = useUpdateProjectRequest();
  const form = useForm<RequestValues>({
    resolver: zodResolver(schema),
    defaultValues: { title: '', businessCase: '', estimatedCost: '', estimatedValue: '', desiredStart: '', desiredEnd: '', needs: '' },
  });
  const startDay = toDay(form.watch('desiredStart'));
  useEffect(() => {
    if (!open) return;
    form.reset({
      title: request?.title ?? '',
      businessCase: request?.businessCase ?? '',
      estimatedCost: numberFieldText(request?.estimatedCost, intlLocale),
      estimatedValue: numberFieldText(request?.estimatedValue, intlLocale),
      desiredStart: request?.desiredStart ?? '',
      desiredEnd: request?.desiredEnd ?? '',
      needs: request ? needsText(request.neededSkills) : '',
    });
  }, [open, request, form, intlLocale]);
  const submit = form.handleSubmit((values) => {
    const input = {
      title: values.title,
      businessCase: values.businessCase.trim() === '' ? null : values.businessCase,
      estimatedCost: parseLocaleNumber(values.estimatedCost, intlLocale),
      estimatedValue: parseLocaleNumber(values.estimatedValue, intlLocale),
      desiredStart: values.desiredStart || null,
      desiredEnd: values.desiredEnd || null,
      neededSkills: parseNeededSkills(values.needs),
    };
    const done = (id: string, message: string) => {
      toast.success(message);
      onSaved(id);
      onClose();
    };
    const failed = () => toast.error(t.flowPortfolio.common.saveFailed);
    if (request) update.mutate({ id: request.id, input }, { onSuccess: () => done(request.id, copy.updated), onError: failed });
    else create.mutate(input, { onSuccess: (res) => done(res.data.id, copy.created), onError: failed });
  });
  const invalid = (name: keyof RequestValues) => (form.formState.errors[name] ? <p className="mt-1 text-xs text-destructive">{form.formState.errors[name]?.message || t.flowPortfolio.common.saveFailed}</p> : null);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{request ? copy.editTitle : copy.newTitle}</DialogTitle>
          <DialogDescription className="sr-only">{copy.newTitle}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <div>
            <Label htmlFor="pr-title">{copy.title}</Label>
            <Input id="pr-title" className="mt-1.5" {...form.register('title')} />
            {invalid('title')}
          </div>
          <div>
            <Label htmlFor="pr-case">{copy.businessCase}</Label>
            <Textarea id="pr-case" rows={3} className="mt-1.5" {...form.register('businessCase')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="pr-cost">{copy.cost}</Label>
              <Input id="pr-cost" inputMode="decimal" className="mt-1.5" {...form.register('estimatedCost')} />
              {invalid('estimatedCost')}
            </div>
            <div>
              <Label htmlFor="pr-value">{copy.value}</Label>
              <Input id="pr-value" inputMode="decimal" className="mt-1.5" {...form.register('estimatedValue')} />
              {invalid('estimatedValue')}
            </div>
            {(['desiredStart', 'desiredEnd'] as const).map((name) => {
              const id = name === 'desiredStart' ? 'pr-start' : 'pr-end';
              return (
                <div key={name}>
                  <Label htmlFor={id}>{name === 'desiredStart' ? copy.start : copy.end}</Label>
                  <Controller
                    control={form.control}
                    name={name}
                    render={({ field }) => (
                      <DatePicker
                        id={id}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        className="mt-1.5 w-full"
                        date={toDay(field.value)}
                        onDateChange={(date) => field.onChange(date ? format(date, DAY) : '')}
                        placeholder={copy.pickDate}
                        locale={dateFnsLocale}
                        formatDate={(date) => formatMediumDate(date, language)}
                        // The wanted end can't come before the wanted start.
                        disabledDays={name === 'desiredEnd' && startDay ? { before: startDay } : undefined}
                      />
                    )}
                  />
                </div>
              );
            })}
          </div>
          <div>
            <Label htmlFor="pr-needs">{copy.skills}</Label>
            <Input id="pr-needs" className="mt-1.5" {...form.register('needs')} />
            <p className="mt-1 text-xs text-muted-foreground">{copy.skillsHint}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.flowPortfolio.common.cancel}
            </Button>
            <Button type="submit" disabled={create.isPending || update.isPending}>
              {request ? t.flowPortfolio.common.save : copy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const projectSchema = z.object({ name: z.string().trim().min(1).max(255), startDate: z.string().regex(DATE), endDate: z.string().regex(DATE) });
type ProjectValues = z.infer<typeof projectSchema>;

/** "Create project": makes the project with the normal create endpoint, then links it to the approved request. */
export function CreateProjectDialog({ request, onClose }: Readonly<{ request: ProjectRequest | null; onClose: () => void }>) {
  const { t, format, language } = useI18n();
  const copy = t.flowPortfolio.intake.createProject;
  const { projects } = useAppApi();
  const convert = useConvertProjectRequest();
  const queryClient = useQueryClient();
  // The project made for this request: a retry after a failed convert must reuse it.
  const createdRef = useRef<{ requestId: string; projectId: string } | null>(null);
  const createFromTemplate = useCreateProjectFromTemplate();
  const [templateId, setTemplateId] = useState('');
  const form = useForm<ProjectValues>({ resolver: zodResolver(projectSchema), defaultValues: { name: '', startDate: '', endDate: '' } });
  useEffect(() => {
    if (request) form.reset({ name: request.title, startDate: request.desiredStart ?? '', endDate: request.desiredEnd ?? '' });
    setTemplateId('');
  }, [request, form]);
  /** Links the project made for this request; a retry after a failed link reuses it. */
  const link = async (requestId: string, create: () => Promise<string>) => {
    if (createdRef.current?.requestId !== requestId) {
      createdRef.current = { requestId, projectId: await create() };
      void queryClient.invalidateQueries({ queryKey: projectKeys.all });
    }
    await convert.mutateAsync({ id: requestId, input: { projectId: createdRef.current.projectId } });
    createdRef.current = null;
    toast.success(copy.done);
    onClose();
  };
  const submitFromTemplate = async (data: InstantiateTemplateInput) => {
    if (!request) return;
    await link(request.id, async () => (await createFromTemplate.mutateAsync({ id: templateId, data })).data.project.id);
  };
  const submit = form.handleSubmit(async (values) => {
    if (!request) return;
    try {
      await link(request.id, async () => {
        const created = await projects.create({
          name: values.name,
          ...(values.startDate ? { startDate: values.startDate } : {}),
          ...(values.endDate ? { endDate: values.endDate } : {}),
        });
        return created.data.id;
      });
    } catch {
      toast.error(t.flowPortfolio.common.saveFailed);
    }
  });
  return (
    <Dialog open={request !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{format(copy.title, { code: request?.code ?? '' })}</DialogTitle>
          <DialogDescription>
            {copy.description}
            {request?.estimatedCost ? ` ${format(copy.budget, { amount: formatMoney(request.estimatedCost, language) })}` : null}
          </DialogDescription>
        </DialogHeader>
        {request ? <TemplatePicker value={templateId} onChange={setTemplateId} /> : null}
        {request && templateId ? (
          <TemplateProjectForm
            key={templateId}
            templateId={templateId}
            defaultName={form.getValues('name')}
            defaultStartDate={form.getValues('startDate')}
            onSubmit={submitFromTemplate}
            onCancel={onClose}
          />
        ) : (
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <div>
            <Label htmlFor="cp-name">{copy.name}</Label>
            <Input id="cp-name" className="mt-1.5" {...form.register('name')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="cp-start">{copy.start}</Label>
              <Input id="cp-start" type="date" className="mt-1.5" {...form.register('startDate')} />
            </div>
            <div>
              <Label htmlFor="cp-end">{copy.end}</Label>
              <Input id="cp-end" type="date" className="mt-1.5" {...form.register('endDate')} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.flowPortfolio.common.cancel}
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {copy.submit}
            </Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
