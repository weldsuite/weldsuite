/**
 * Releases a planned release: the notes, drafted from its finished items, and
 * what happens to the items that aren't finished.
 */

import { useId, useState } from 'react';
import { toast } from 'sonner';
import type { ProjectRelease, ProjectReleaseDetail } from '@weldsuite/app-api-client/schemas/flow-agile';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Field, FieldDescription, FieldLabel } from '@weldsuite/ui/components/field';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { draftReleaseNotes, unfinishedItems } from '@/app/weldflow/lib/releases';
import { usePutOutRelease } from '@/hooks/queries/use-flow-agile-queries';
import { useI18n } from '@/lib/i18n/provider';
import { apiMessage } from '../../../../close/_lib/api-error';

type Unfinished = 'keep' | 'none' | 'move';

function PutOutForm({
  projectId,
  release,
  planned,
  onClose,
}: Readonly<{ projectId: string; release: ProjectReleaseDetail; planned: readonly ProjectRelease[]; onClose: () => void }>) {
  const { t, plural, format } = useI18n();
  const copy = t.flowReleases.out;
  const id = useId();
  const putOut = usePutOutRelease(projectId);
  const unfinished = unfinishedItems(release.items);
  const [notes, setNotes] = useState(() => release.releaseNotes ?? draftReleaseNotes(release.items, t.flowReleases.draft));
  const [choice, setChoice] = useState<Unfinished>(planned.length > 0 ? 'move' : 'none');
  const [target, setTarget] = useState(planned[0]?.id ?? '');
  const options: Unfinished[] = planned.length > 0 ? ['move', 'none', 'keep'] : ['none', 'keep'];

  const submit = () => {
    const move: Record<Unfinished, { moveUnfinishedTo?: string | null }> = {
      keep: {},
      none: { moveUnfinishedTo: null },
      move: { moveUnfinishedTo: target },
    };
    putOut.mutate(
      { id: release.id, input: { releaseNotes: notes.trim() || null, ...(unfinished.length > 0 ? move[choice] : {}) } },
      {
        onSuccess: () => {
          toast.success(format(copy.done, { name: release.name }));
          onClose();
        },
        onError: (error) => toast.error(apiMessage(error, copy.failed)),
      },
    );
  };

  return (
    <>
      <div className="grid gap-5 py-1">
        {unfinished.length > 0 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{plural(unfinished.length, copy.unfinished)}</legend>
            <RadioGroup value={choice} onValueChange={(value) => setChoice(value as Unfinished)} className="grid gap-1">
              {options.map((option) => (
                <div key={option} className="flex min-h-8 flex-wrap items-center gap-2">
                  <RadioGroupItem id={`${id}-${option}`} value={option} />
                  <Label htmlFor={`${id}-${option}`} className="font-normal">
                    {copy[option]}
                  </Label>
                  {option === 'move' && choice === 'move' ? (
                    <Select value={target} onValueChange={setTarget}>
                      <SelectTrigger aria-label={copy.moveTo} size="sm" className="w-auto min-w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {planned.map((candidate) => (
                          <SelectItem key={candidate.id} value={candidate.id}>
                            {candidate.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : null}
                </div>
              ))}
            </RadioGroup>
          </fieldset>
        ) : null}
        <Field>
          <FieldLabel htmlFor={`${id}-notes`}>{copy.notes}</FieldLabel>
          <Textarea
            id={`${id}-notes`}
            rows={10}
            maxLength={50_000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            aria-describedby={`${id}-notes-hint`}
            className="max-h-72"
          />
          <FieldDescription id={`${id}-notes-hint`}>{copy.notesHint}</FieldDescription>
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={putOut.isPending} onClick={onClose}>
          {t.flowAgile.shared.cancel}
        </Button>
        <Button type="button" disabled={putOut.isPending} onClick={submit}>
          {putOut.isPending ? copy.submitting : copy.submit}
        </Button>
      </DialogFooter>
    </>
  );
}

/** The form mounts per opening, so its draft has the items as they are then. */
export function PutOutDialog({
  open,
  onOpenChange,
  release,
  ...form
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  release: ProjectReleaseDetail;
  /** The other planned releases, where unfinished items can go. */
  planned: readonly ProjectRelease[];
}>) {
  const { t, format } = useI18n();
  const copy = t.flowReleases.out;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{format(copy.title, { name: release.name })}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {open ? <PutOutForm {...form} release={release} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
