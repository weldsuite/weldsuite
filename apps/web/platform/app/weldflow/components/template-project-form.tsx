import { useState, type FormEvent } from 'react';
import { format, isValid, parse } from 'date-fns';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { DialogFooter } from '@weldsuite/ui/components/dialog';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import type { InstantiateTemplateInput } from '@weldsuite/app-api-client/domains/project-closing';
import { useI18n } from '@/lib/i18n/provider';
import { formatMediumDate, useDateLocale } from '@/lib/i18n/date-locale';
import { useProjectTemplate } from '@/hooks/queries/use-project-closing-queries';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { apiMessage } from '@/app/weldflow/project/[projectId]/close/_lib/api-error';

const DAY = 'yyyy-MM-dd';
/** A role left empty; a Select item cannot have an empty value. */
const NOBODY = 'nobody';

interface TemplateProjectFormProps {
  templateId: string;
  defaultName?: string;
  /** `yyyy-MM-dd`; today when empty. */
  defaultStartDate?: string;
  /** Creates the project. A throw is shown to the person and keeps the form open. */
  onSubmit: (input: InstantiateTemplateInput) => Promise<void>;
  onCancel: () => void;
}

/** Name, start date and a person per role: what a template needs to become a project. */
export function TemplateProjectForm({ templateId, defaultName, defaultStartDate, onSubmit, onCancel }: Readonly<TemplateProjectFormProps>) {
  const { t, language } = useI18n();
  const { dateFnsLocale } = useDateLocale();
  const copy = t.flowClosing.templates.use;
  const template = useProjectTemplate(templateId);
  const members = useWorkspaceMemberDirectory();
  const [name, setName] = useState(defaultName ?? '');
  const [startDate, setStartDate] = useState(() => defaultStartDate || format(new Date(), DAY));
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  if (template.isError) return <InlineError>{copy.loadFailed}</InlineError>;
  if (!template.data) return <InlineSpinner />;

  const parsedStart = startDate ? parse(startDate, DAY, new Date()) : undefined;
  const start = parsedStart && isValid(parsedStart) ? parsedStart : undefined;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !name.trim() || !start) return;
    setSubmitting(true);
    try {
      await onSubmit({
        name: name.trim(),
        startDate,
        roles: Object.fromEntries(Object.entries(roles).filter(([, userId]) => userId !== NOBODY)),
      });
    } catch (error) {
      toast.error(apiMessage(error, copy.failed));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="template-project-name">{copy.name}</Label>
        <Input id="template-project-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="template-project-start">{copy.start}</Label>
        <DatePicker
          id="template-project-start"
          className="w-full"
          date={start}
          onDateChange={(date) => setStartDate(date ? format(date, DAY) : '')}
          locale={dateFnsLocale}
          formatDate={(date) => formatMediumDate(date, language)}
        />
      </div>
      {template.data.blueprint.roles.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{copy.roles}</legend>
          {template.data.blueprint.roles.map((role) => (
            <div key={role.key} className="grid grid-cols-2 items-center gap-3">
              <Label htmlFor={`template-role-${role.key}`} className="font-normal">{role.label}</Label>
              <Select value={roles[role.key] ?? NOBODY} onValueChange={(userId) => setRoles((prev) => ({ ...prev, [role.key]: userId }))}>
                <SelectTrigger id={`template-role-${role.key}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOBODY}>{copy.nobody}</SelectItem>
                  {(members.data?.data ?? []).map((member) => (
                    <SelectItem key={member.userId} value={member.userId}>
                      {member.name || member.email || member.userId}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </fieldset>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          {t.flowClosing.shared.cancel}
        </Button>
        <Button type="submit" disabled={submitting || !name.trim() || !start}>
          {submitting ? copy.creating : copy.create}
        </Button>
      </DialogFooter>
    </form>
  );
}
