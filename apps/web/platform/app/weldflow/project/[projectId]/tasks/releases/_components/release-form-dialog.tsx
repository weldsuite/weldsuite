/** New release, or Edit release: name, target date and description. */

import { useId, useState, type FormEvent } from 'react';
import { format as formatDay } from 'date-fns';
import { toast } from 'sonner';
import type { ProjectRelease } from '@weldsuite/app-api-client/schemas/flow-agile';
import { Button } from '@weldsuite/ui/components/button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Field, FieldLabel } from '@weldsuite/ui/components/field';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { dayToDate } from '@/app/weldflow/lib/releases';
import { useCreateRelease, useUpdateRelease } from '@/hooks/queries/use-flow-agile-queries';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { apiMessage } from '../../../close/_lib/api-error';

interface FormProps {
  projectId: string;
  /** The release to edit; without one the form creates one. */
  release?: ProjectRelease;
  onClose: () => void;
}

function ReleaseForm({ projectId, release, onClose }: Readonly<FormProps>) {
  const { t } = useI18n();
  const copy = t.flowReleases.form;
  const shared = t.flowAgile.shared;
  const { formatMedium } = useDateLocale();
  const create = useCreateRelease(projectId);
  const update = useUpdateRelease(projectId);
  const id = useId();
  const [name, setName] = useState(release?.name ?? '');
  const [targetDate, setTargetDate] = useState(() => dayToDate(release?.targetDate));
  const [description, setDescription] = useState(release?.description ?? '');
  const pending = create.isPending || update.isPending;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || pending) return;
    const input = {
      name: name.trim(),
      targetDate: targetDate ? formatDay(targetDate, 'yyyy-MM-dd') : null,
      description: description.trim() || null,
    };
    try {
      if (release) await update.mutateAsync({ id: release.id, input });
      else await create.mutateAsync(input);
      toast.success(release ? copy.saved : copy.created);
      onClose();
    } catch (error) {
      toast.error(apiMessage(error, copy.failed));
    }
  };

  let submitLabel = release ? shared.save : copy.create;
  if (pending) submitLabel = shared.saving;

  return (
    <form onSubmit={submit} className="contents">
      <div className="grid gap-4 py-1">
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>{copy.name}</FieldLabel>
          <Input
            id={`${id}-name`}
            autoFocus
            required
            maxLength={120}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={copy.namePlaceholder}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-date`}>{copy.targetDate}</FieldLabel>
          <DatePicker id={`${id}-date`} date={targetDate} onDateChange={setTargetDate} placeholder={copy.pickDate} formatDate={formatMedium} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-description`}>{copy.description}</FieldLabel>
          <Textarea
            id={`${id}-description`}
            rows={3}
            maxLength={5000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={copy.descriptionPlaceholder}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {shared.cancel}
        </Button>
        <Button type="submit" disabled={!name.trim() || pending}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The form mounts per opening, so it starts from the release as it is then. */
export function ReleaseFormDialog({
  open,
  onOpenChange,
  projectId,
  release,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; projectId: string; release?: ProjectRelease }>) {
  const { t } = useI18n();
  const copy = t.flowReleases.form;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{release ? copy.editTitle : copy.createTitle}</DialogTitle>
        </DialogHeader>
        {open ? <ReleaseForm projectId={projectId} release={release} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
