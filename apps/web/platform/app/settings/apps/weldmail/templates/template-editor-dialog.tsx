import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import type { MailTemplateRow } from '@weldsuite/app-api-client/domains/mail-templates';
import { useCreateMailTemplate, useUpdateMailTemplate } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { htmlToPlainText } from '@/app/weldmail/lib/compose-body';
import { templateVariableDefinitions } from '@/app/weldmail/lib/mail-templates';
import { sanitizeTemplateHtml } from '@/app/weldmail/lib/signature';
import { SignatureContentEditor } from '../signatures/signature-content-editor';
import { SignatureImageError, useSignatureImageUpload } from '../signatures/use-signature-image-upload';

type Field = 'name' | 'subject' | 'content';
const FIELDS: Field[] = ['name', 'subject', 'content'];

/** Creates or edits one email template: its name, subject and body, all with `{{variables}}`. */
export function TemplateEditorDialog({
  open,
  onOpenChange,
  template,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The template being edited; none to create one. */
  template: MailTemplateRow | null;
}>) {
  const { t } = useI18n();
  const ts = getTranslations('settings').weldmail.templates;
  const createTemplate = useCreateMailTemplate();
  const updateTemplate = useUpdateMailTemplate();
  const images = useSignatureImageUpload();

  const id = useId();
  const editorRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [isSaving, setIsSaving] = useState(false);

  // Load the form each time the dialog opens. The editor mounts with the dialog,
  // so its content is written once it is there.
  useEffect(() => {
    if (!open) return undefined;
    setName(template?.name ?? '');
    setSubject(template?.subject ?? '');
    setErrors({});
    const timer = setTimeout(() => {
      if (editorRef.current) editorRef.current.innerHTML = sanitizeTemplateHtml(template?.htmlContent ?? '');
    }, 0);
    return () => clearTimeout(timer);
  }, [open, template]);

  const clearError = (field: Field) => setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));

  const focusField = (field: Field) => {
    if (field === 'content') editorRef.current?.focus();
    else document.getElementById(`${id}-${field}`)?.focus();
  };

  const handleSave = async () => {
    let htmlContent = sanitizeTemplateHtml(editorRef.current?.innerHTML ?? '').trim();
    const missing: Partial<Record<Field, string>> = {};
    if (!name.trim()) missing.name = ts.messages.nameRequired;
    if (!subject.trim()) missing.subject = ts.messages.subjectRequired;
    if (!htmlToPlainText(htmlContent) && !/<img\s/i.test(htmlContent)) missing.content = ts.messages.contentRequired;
    setErrors(missing);
    const first = FIELDS.find((field) => missing[field]);
    if (first) {
      focusField(first);
      return;
    }

    setIsSaving(true);
    try {
      htmlContent = await images.hostEmbeddedImages(htmlContent);
      const content = { subject: subject.trim(), htmlContent, textContent: htmlToPlainText(htmlContent) };
      const variables = templateVariableDefinitions(content, template?.variables);
      const data = { name: name.trim(), ...content, variables };
      if (template) {
        await updateTemplate.mutateAsync({ id: template.id, ...data });
        toast.success(ts.messages.updated);
      } else {
        await createTemplate.mutateAsync(data);
        toast.success(ts.messages.created);
      }
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof SignatureImageError ? error.message : ts.messages.saveFailed);
    } finally {
      setIsSaving(false);
    }
  };

  const errorText = (field: Field) =>
    errors[field] && (
      <p id={`${id}-${field}-error`} role="alert" className="text-xs text-destructive">
        {errors[field]}
      </p>
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{template ? ts.editTemplate : ts.newTemplate}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>{ts.name}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={255}
              required
              autoComplete="off"
              placeholder={ts.namePlaceholder}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? `${id}-name-error` : undefined}
              onChange={(e) => {
                setName(e.target.value);
                clearError('name');
              }}
              data-testid="template-name-input"
            />
            {errorText('name')}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-subject`}>{ts.subject}</Label>
            <Input
              id={`${id}-subject`}
              value={subject}
              maxLength={998}
              required
              autoComplete="off"
              placeholder={ts.subjectPlaceholder}
              aria-invalid={errors.subject ? true : undefined}
              aria-describedby={errors.subject ? `${id}-subject-error` : undefined}
              onChange={(e) => {
                setSubject(e.target.value);
                clearError('subject');
              }}
              data-testid="template-subject-input"
            />
            {errorText('subject')}
          </div>

          <div className="space-y-1.5" onInput={() => clearError('content')}>
            <Label id={`${id}-content`}>{ts.content}</Label>
            <SignatureContentEditor
              editorRef={editorRef}
              labelId={`${id}-content`}
              hintId={`${id}-hint`}
              onUploadImage={images.upload}
              isUploading={images.isUploading}
              placeholder={ts.contentPlaceholder}
              sanitize={sanitizeTemplateHtml}
              allowVariables
              testId="template-content-editor"
            />
            {errorText('content')}
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">
              {ts.contentHint}
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t.common.actions.cancel}
          </Button>
          <Button
            type="button"
            onClick={() => void handleSave()}
            disabled={isSaving || images.isUploading}
            data-testid="template-save-btn"
          >
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t.common.actions.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
