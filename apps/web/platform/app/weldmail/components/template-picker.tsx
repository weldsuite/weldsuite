/**
 * The compose toolbar button that puts an email template in the mail. It asks
 * for the values of the template's own variables first; the ones from WeldCRM
 * stay as `{{placeholders}}`, which the server fills in when the mail is sent.
 */
import { useId, useRef, useState } from 'react';
import { FileText, Loader2, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import type { MailTemplateRow } from '@weldsuite/app-api-client/domains/mail-templates';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@weldsuite/ui/components/command';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { useMailTemplates, useRenderMailTemplate } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { htmlToPlainText } from '../lib/compose-body';
import { customVariables, renderValues, variableLabel } from '../lib/mail-templates';
import { sanitizeTemplateHtml } from '../lib/signature';

export const TEMPLATE_SETTINGS_HREF = '/settings/apps/weldmail?tab=templates';

/** A template ready to go in a mail. */
export interface InsertedTemplate {
  subject: string;
  /** Safe to put in the editor. */
  html: string;
  /** The same body without markup. */
  text: string;
}

const INPUT_TYPES: Record<string, string> = { number: 'number', date: 'date' };

export function TemplatePicker({
  onInsert,
  className,
  iconClassName,
  testId = 'compose-template-btn',
}: Readonly<{
  onInsert: (template: InsertedTemplate) => void;
  className?: string;
  iconClassName?: string;
  testId?: string;
}>) {
  const { t } = useI18n();
  const strings = t.mail.templates;
  const router = useRouter();
  const permissions = usePermissionsMaybe();
  const [open, setOpen] = useState(false);
  const [filling, setFilling] = useState<MailTemplateRow | null>(null);
  const { data: templates = [], isLoading, isError } = useMailTemplates({ activeOnly: true, enabled: open });
  const render = useRenderMailTemplate();
  // Waits for the values dialog to let go of the focus: until then the editor can't take it.
  const pendingRef = useRef<InsertedTemplate | null>(null);
  // Goes up when the values dialog is cancelled: a render still running for it is dropped.
  const cancelledRef = useRef(0);

  if (permissions && !permissions.can('weldmail:templates:read')) return null;

  const insert = async (template: MailTemplateRow, values: Record<string, string>) => {
    const cancelled = cancelledRef.current;
    try {
      const rendered = await render.mutateAsync({ id: template.id, variables: renderValues(template, values) });
      if (cancelledRef.current !== cancelled) return;
      const html = sanitizeTemplateHtml(rendered.htmlContent);
      const inserted = { subject: rendered.subject, html, text: htmlToPlainText(html) };
      if (filling) {
        pendingRef.current = inserted;
        setFilling(null);
      } else {
        onInsert(inserted);
      }
    } catch {
      if (cancelledRef.current === cancelled) toast.error(strings.insertFailed);
    }
  };

  const cancelFilling = () => {
    cancelledRef.current += 1;
    setFilling(null);
  };

  const choose = (template: MailTemplateRow) => {
    setOpen(false);
    if (customVariables(template).length > 0) setFilling(template);
    else void insert(template, {});
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onMouseDown={(e) => e.preventDefault()}
            disabled={render.isPending}
            className={className}
            title={strings.insert}
            aria-label={strings.insert}
            data-testid={testId}
          >
            <FileText className={cn('h-4 w-4', iconClassName)} />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start" side="top" onCloseAutoFocus={(e) => e.preventDefault()}>
          <Command>
            <CommandInput placeholder={strings.search} />
            <CommandList>
              {isLoading && <InlineSpinner />}
              {isError && <p role="alert" className="px-3 py-2 text-sm text-destructive">{strings.loadFailed}</p>}
              {!isLoading && !isError && (
                <CommandEmpty>{templates.length === 0 ? strings.noneYet : strings.noneFound}</CommandEmpty>
              )}
              {templates.length > 0 && (
                <CommandGroup>
                  {templates.map((template) => (
                    <CommandItem
                      key={template.id}
                      value={template.id}
                      keywords={[template.name, template.subject]}
                      onSelect={() => choose(template)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate">{template.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{template.subject}</span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              <CommandSeparator alwaysRender />
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value="__manage"
                  onSelect={() => {
                    setOpen(false);
                    router.push(TEMPLATE_SETTINGS_HREF);
                  }}
                >
                  <Settings2 className="h-4 w-4" />
                  {strings.manage}
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {filling && (
        <TemplateValuesDialog
          key={filling.id}
          template={filling}
          isPending={render.isPending}
          onCancel={cancelFilling}
          onSubmit={(values) => void insert(filling, values)}
          onCloseAutoFocus={(e) => {
            const inserted = pendingRef.current;
            if (!inserted) return;
            pendingRef.current = null;
            e.preventDefault();
            onInsert(inserted);
          }}
        />
      )}
    </>
  );
}

/** Asks for the values of a template's own variables, with their saved defaults filled in. */
function TemplateValuesDialog({
  template,
  isPending,
  onCancel,
  onSubmit,
  onCloseAutoFocus,
}: Readonly<{
  template: MailTemplateRow;
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (values: Record<string, string>) => void;
  /** The dialog is gone and the focus is free to go elsewhere. */
  onCloseAutoFocus: (event: Event) => void;
}>) {
  const { t } = useI18n();
  const strings = t.mail.templates;
  const formId = useId();
  const fields = customVariables(template).map((name) => {
    const definition = template.variables?.find((variable) => variable.name === name);
    const fallback = definition?.defaultValue;
    return {
      name,
      label: definition?.description || variableLabel(name),
      type: INPUT_TYPES[definition?.type ?? ''] ?? 'text',
      initial: typeof fallback === 'string' || typeof fallback === 'number' ? String(fallback) : '',
    };
  });
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.name, field.initial])),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      {/* The compose surface sends on Ctrl+Enter, and key presses here reach it through React. */}
      <DialogContent
        className="sm:max-w-[440px]"
        onKeyDown={(e) => e.stopPropagation()}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{strings.fillTitle.replace('{name}', template.name)}</DialogTitle>
          <DialogDescription>{strings.fillDescription}</DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onSubmit(values);
          }}
        >
          {fields.map((field) => (
            <div key={field.name} className="space-y-1.5">
              <Label htmlFor={`${formId}-${field.name}`}>{field.label}</Label>
              <Input
                id={`${formId}-${field.name}`}
                name={field.name}
                type={field.type}
                step={field.type === 'number' ? 'any' : undefined}
                autoComplete="off"
                value={values[field.name]}
                onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
              />
            </div>
          ))}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t.common.actions.cancel}
          </Button>
          <Button type="submit" form={formId} disabled={isPending} data-testid="template-values-submit">
            {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {strings.insert}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
