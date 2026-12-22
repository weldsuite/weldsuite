/**
 * Settings → Apps → WeldPass → Templates (ADR PASS-012): the workspace's own
 * item templates, and the built-in ones to copy from. Everyone who uses
 * WeldPass sees them; people who manage passwords change them.
 */

import { useState } from 'react';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { usePermissions } from '@weldsuite/permissions/react';
import type { WeldPassTemplate } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { MAX_WORKSPACE_TEMPLATES } from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import {
  builtinTemplateChoices,
  type TemplateChoice,
} from '@weldsuite/app-api-client/schemas/weldpass-templates';
import {
  useDeleteWeldPassTemplate,
  useWeldPassTemplates,
} from '@/hooks/queries/use-weldpass-passwords-queries';
import { useI18n } from '@/lib/i18n/provider';
import { errorMessage } from '@/app/weldpass/components/shared';
import { ItemIcon } from '@/app/weldpass/passwords/components/item-type-icon';
import { usePasswordsT } from '@/app/weldpass/passwords/lib/use-passwords-t';
import { useBuiltinTemplateText } from '@/app/weldpass/passwords/lib/use-template-choices';
import { TemplateFormDialog, type TemplateDraft } from './template-form-dialog';

type Editing =
  | { kind: 'create'; draft?: TemplateDraft }
  | { kind: 'edit'; template: WeldPassTemplate }
  | null;

function FieldList({ fields, empty }: Readonly<{ fields: readonly { label: string }[]; empty: string }>) {
  if (fields.length === 0) return <span className="text-muted-foreground">{empty}</span>;
  return <span className="text-muted-foreground">{fields.map((field) => field.label).join(', ')}</span>;
}

export function TemplatesTab() {
  const { t } = useI18n();
  const tt = t.settings.weldpass.templates;
  const tp = usePasswordsT();
  const { can } = usePermissions();
  const canManage = can('passwords:manage');
  const builtInText = useBuiltinTemplateText();
  const { data: templates, isLoading, isError, refetch } = useWeldPassTemplates();
  const deleteTemplate = useDeleteWeldPassTemplate();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<WeldPassTemplate | null>(null);

  const builtIn = builtinTemplateChoices(builtInText);
  const own = [...(templates ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
  const atLimit = own.length >= MAX_WORKSPACE_TEMPLATES;
  const fill = (text: string, name: string) => text.replace('{name}', name);

  function duplicate(choice: TemplateChoice | WeldPassTemplate) {
    setEditing({
      kind: 'create',
      draft: {
        name: fill(tt.copyName, choice.name),
        icon: choice.icon,
        type: choice.type,
        fields: choice.fields,
      },
    });
  }

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await deleteTemplate.mutateAsync(deleting.id);
      toast.success(tt.deleted);
      setDeleting(null);
    } catch (error) {
      toast.error(errorMessage(error, tt.deleteFailed));
    }
  }

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">{tt.description}</p>
      {!canManage && <InfoBanner>{tt.readOnlyHint}</InfoBanner>}

      <SettingsSection title={tt.ownTitle} description={tt.ownDescription}>
        {canManage && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={() => setEditing({ kind: 'create' })} disabled={atLimit}>
              <Plus />
              {tt.add}
            </Button>
            {atLimit && (
              <p className="text-xs text-muted-foreground">
                {tt.limit.replace('{max}', String(MAX_WORKSPACE_TEMPLATES))}
              </p>
            )}
          </div>
        )}
        {isLoading && <InlineSpinner />}
        {!isLoading && (isError || !templates) && (
          <ErrorState message={tt.loadFailed} onRetry={() => void refetch()} />
        )}
        {templates && (
          // A focusable, named region, so the table scrolls by keyboard on a narrow screen.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          <section tabIndex={0} aria-labelledby="weldpass-templates-caption" className="rounded-md border">
            <Table>
              <caption id="weldpass-templates-caption" className="sr-only">
                {tt.ownCaption}
              </caption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{tt.name}</TableHead>
                  <TableHead scope="col">{tt.type}</TableHead>
                  <TableHead scope="col">{tt.fields}</TableHead>
                  {canManage && (
                    <TableHead scope="col">
                      <span className="sr-only">{tt.actions}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {own.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={canManage ? 4 : 3} className="h-24 text-center text-sm text-muted-foreground">
                      {tt.empty}
                    </TableCell>
                  </TableRow>
                )}
                {own.map((template) => (
                  <TableRow key={template.id}>
                    <TableHead scope="row" className="font-medium">
                      <span className="flex items-center gap-2">
                        <ItemIcon
                          type={template.type}
                          icon={template.icon}
                          className="text-muted-foreground"
                        />
                        {template.name}
                      </span>
                    </TableHead>
                    <TableCell className="whitespace-nowrap">{tp(`types.${template.type}`)}</TableCell>
                    <TableCell>
                      <FieldList fields={template.fields} empty={tt.noFields} />
                    </TableCell>
                    {canManage && (
                      <TableCell className="text-right">
                        <span className="inline-flex gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={fill(tt.editLabel, template.name)}
                            title={fill(tt.editLabel, template.name)}
                            onClick={() => setEditing({ kind: 'edit', template })}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={fill(tt.duplicateLabel, template.name)}
                            title={fill(tt.duplicateLabel, template.name)}
                            onClick={() => duplicate(template)}
                            disabled={atLimit}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={fill(tt.deleteLabel, template.name)}
                            title={fill(tt.deleteLabel, template.name)}
                            onClick={() => setDeleting(template)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </span>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        )}
      </SettingsSection>

      <SettingsSection title={tt.builtInTitle} description={tt.builtInDescription}>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <section tabIndex={0} aria-labelledby="weldpass-builtin-templates-caption" className="rounded-md border">
          <Table>
            <caption id="weldpass-builtin-templates-caption" className="sr-only">
              {tt.builtInCaption}
            </caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{tt.name}</TableHead>
                <TableHead scope="col">{tt.type}</TableHead>
                <TableHead scope="col">{tt.fields}</TableHead>
                {canManage && (
                  <TableHead scope="col">
                    <span className="sr-only">{tt.actions}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {builtIn.map((choice) => (
                <TableRow key={choice.id}>
                  <TableHead scope="row" className="font-medium">
                    <span className="flex items-center gap-2">
                      <ItemIcon type={choice.type} icon={choice.icon} className="text-muted-foreground" />
                      {choice.name}
                    </span>
                  </TableHead>
                  <TableCell className="whitespace-nowrap">{tp(`types.${choice.type}`)}</TableCell>
                  <TableCell>
                    <FieldList fields={choice.fields} empty={tt.noFields} />
                  </TableCell>
                  {canManage && (
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={fill(tt.duplicateLabel, choice.name)}
                        onClick={() => duplicate(choice)}
                        disabled={atLimit}
                      >
                        {tt.duplicate}
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </SettingsSection>

      {editing && (
        <TemplateFormDialog
          templateId={editing.kind === 'edit' ? editing.template.id : undefined}
          draft={editing.kind === 'edit' ? editing.template : editing.draft}
          onClose={() => setEditing(null)}
          onSaved={() => {
            toast.success(tt.saved);
            setEditing(null);
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={fill(tt.deleteTitle, deleting?.name ?? '')}
        description={tt.deleteDescription}
        confirmLabel={tt.delete}
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </div>
  );
}
