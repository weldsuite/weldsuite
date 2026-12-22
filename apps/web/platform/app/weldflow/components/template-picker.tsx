import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import { useProjectTemplates } from '@/hooks/queries/use-project-closing-queries';

/** A Select item cannot have an empty value. */
const BLANK = 'blank';

/**
 * "Start from" on the dialogs that create a project: blank, or a saved template.
 * Renders nothing while there is no template to pick.
 */
export function TemplatePicker({ value, onChange }: Readonly<{ value: string; onChange: (templateId: string) => void }>) {
  const { t } = useI18n();
  const copy = t.flowClosing.templates.use;
  const templates = useProjectTemplates();

  if (!templates.data?.length) return null;

  return (
    <div className="space-y-2">
      <Label htmlFor="project-template">{copy.startFrom}</Label>
      <Select value={value || BLANK} onValueChange={(next) => onChange(next === BLANK ? '' : next)}>
        <SelectTrigger id="project-template" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={BLANK}>{copy.blank}</SelectItem>
          {templates.data.map((template) => (
            <SelectItem key={template.id} value={template.id}>
              {template.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
