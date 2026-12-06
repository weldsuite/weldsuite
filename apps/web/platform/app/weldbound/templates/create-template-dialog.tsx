import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { useBoundStarterTemplates, useCreateBoundTemplate } from '@/hooks/queries/use-bound-queries';
import { emptyDocument } from '../editor/document-ops';

const BLANK = '__blank__';

interface CreateTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (templateId: string) => void;
}

/** A new template: a name, and either a blank document or one of the starters shipped with WeldBound. */
export function CreateTemplateDialog({ open, onOpenChange, onCreated }: Readonly<CreateTemplateDialogProps>) {
  const t = useTranslations();
  const starters = useBoundStarterTemplates();
  const create = useCreateBoundTemplate();
  const [name, setName] = useState('');
  const [choice, setChoice] = useState(BLANK);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const starter = starters.data?.find((entry) => entry.key === choice);
    try {
      const res = await create.mutateAsync({ name: trimmed, document: starter?.document ?? emptyDocument() });
      setName('');
      setChoice(BLANK);
      onCreated(res.data.id);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.templates.createFailed'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{t('weldbound.templates.create.title')}</DialogTitle>
            <DialogDescription>{t('weldbound.templates.create.description')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="weldbound-template-name">{t('weldbound.templates.create.name')}</Label>
            <Input id="weldbound-template-name" value={name} maxLength={255} required autoFocus onChange={(event) => setName(event.target.value)} />
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium">{t('weldbound.templates.create.startFrom')}</legend>
            {starters.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : starters.isError ? (
              <ErrorState message={t('weldbound.templates.create.startersFailed')} onRetry={() => void starters.refetch()} />
            ) : (
              <RadioGroup value={choice} onValueChange={setChoice} className="max-h-64 gap-2 overflow-y-auto">
                {[{ key: BLANK, name: t('weldbound.templates.create.blank'), description: t('weldbound.templates.create.blankDescription') }, ...(starters.data ?? [])].map((option) => (
                  <label key={option.key} htmlFor={`weldbound-starter-${option.key}`} className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                    <RadioGroupItem id={`weldbound-starter-${option.key}`} value={option.key} className="mt-0.5" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{option.name}</span>
                      {option.description && <span className="block text-xs text-muted-foreground">{option.description}</span>}
                    </span>
                  </label>
                ))}
              </RadioGroup>
            )}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
              {t('common.actions.cancel')}
            </Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              {t('weldbound.templates.create.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
