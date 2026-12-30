import { useState, type ReactNode } from 'react';
import { Link2, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { ProjectSelect } from '@/components/weldflow/project-select';
import { escapeHtml } from '@/components/task-detail/description-html';
import { useCompanies } from '@/components/objects/company/use-company-data';
import { useCreateDriveFile, useUpdateDriveFile } from '@/hooks/queries/use-drive-queries';
import { useCreateNote } from '@/hooks/queries/use-notes-queries';
import { useCreateTask } from '@/hooks/queries/use-task-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { useUser } from '@/lib/auth';
import { getDesktop } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n/provider';
import { publicLink } from '@/lib/workspace-url-rewrite';
import { CompanyPicker, type PickedCompany } from './company-picker';
import { hostOf, savedLines } from './lib';
import type { PanelPage } from './use-panel';

type SaveKind = 'task' | 'note' | 'file';

/** Which app keeps what is saved. */
const KIND_APPS: Record<SaveKind, string> = { task: 'weldflow', note: 'weldcrm', file: 'welddrive' };

/** Opens a page of the app in a tab: the panel itself never leaves its page. */
function openInApp(path: string) {
  window.open(publicLink(path), '_blank', 'noopener');
}

/** Save the website as a task, a note or a file, linked to the email or page it was opened from. */
export function SaveSection({ page }: Readonly<{ page: PanelPage }>) {
  const { t, format } = useI18n();
  const texts = t.browserPanel.save;
  const { data: installedApps } = useInstalledApps();
  const kinds = (['task', 'note', 'file'] as const).filter((each) =>
    installedApps?.some((app) => app.appCode === KIND_APPS[each]),
  );
  const [chosen, setChosen] = useState<SaveKind>('task');
  const kind = kinds.includes(chosen) ? chosen : kinds[0];
  const [comment, setComment] = useState('');
  const { source } = page;

  if (!kind) return null;
  const form = {
    page,
    comment,
    onSaved: () => setComment(''),
    commentField: (
      <div className="space-y-2">
        <Label htmlFor="save-comment">{texts.comment}</Label>
        <Textarea
          id="save-comment"
          rows={3}
          value={comment}
          placeholder={texts.commentPlaceholder}
          onChange={(event) => setComment(event.target.value)}
        />
      </div>
    ),
  };

  return (
    <div className="space-y-4">
      {kinds.length > 1 && (
        <SegmentedControl
          ariaLabel={texts.kind}
          options={kinds.map((value) => ({ value, label: texts[value] }))}
          value={kind}
          onChange={setChosen}
        />
      )}
      {kind === 'task' && <SaveTask {...form} />}
      {kind === 'note' && <SaveNote {...form} />}
      {kind === 'file' && <SaveFile {...form} />}
      {source && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          {source.messageId ? <Mail className="mt-0.5 size-3.5 shrink-0" /> : <Link2 className="mt-0.5 size-3.5 shrink-0" />}
          <span className="min-w-0 wrap-anywhere">
            {format(source.messageId ? texts.fromEmail : texts.fromPage, { title: source.title })}
          </span>
        </p>
      )}
    </div>
  );
}

interface SaveFormProps {
  page: PanelPage;
  comment: string;
  commentField: ReactNode;
  onSaved: () => void;
}

function TitleField({
  id,
  label,
  value,
  onChange,
}: Readonly<{ id: string; label: string; value: string; onChange: (value: string) => void }>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} maxLength={255} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function SaveTask({ page, comment, commentField, onSaved }: Readonly<SaveFormProps>) {
  const { t } = useI18n();
  const texts = t.browserPanel.save;
  const { user } = useUser();
  const create = useCreateTask();
  // The page's own title, until the person types another.
  const [title, setTitle] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const shown = title ?? page.title;

  const save = () =>
    create.mutate(
      {
        title: shown.trim(),
        description: savedLines(texts, page, comment).join('\n\n'),
        assigneeId: user?.id,
        projectId: projectId ?? undefined,
      },
      {
        onSuccess: (task) => {
          const id = (task.data as { id?: string } | null)?.id;
          toast.success(texts.savedTask, {
            action: id ? { label: texts.openTask, onClick: () => openInApp(`/weldflow/task/${id}`) } : undefined,
          });
          setTitle(null);
          onSaved();
        },
        onError: () => toast.error(texts.failed),
      },
    );

  return (
    <>
      <TitleField id="save-title" label={texts.title} value={shown} onChange={setTitle} />
      {commentField}
      <div className="space-y-2">
        <Label htmlFor="save-project">{texts.project}</Label>
        <ProjectSelect id="save-project" value={projectId} onChange={setProjectId} className="w-full" />
      </div>
      <Button className="w-full" disabled={create.isPending || !shown.trim()} onClick={save}>
        {texts.saveTask}
      </Button>
    </>
  );
}

function SaveNote({ page, comment, commentField, onSaved }: Readonly<SaveFormProps>) {
  const { t } = useI18n();
  const texts = t.browserPanel.save;
  const create = useCreateNote();
  const [title, setTitle] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedCompany | null>(null);
  // The company whose site this is, until another is picked.
  const { data: onSite } = useCompanies({ limit: 1, domain: hostOf(page.url) ?? '-' });
  const found = onSite?.data[0];
  const company = picked ?? (found ? { id: found.id, name: found.displayName } : null);
  const shown = title ?? page.title;

  const save = () => {
    if (!company) return;
    create.mutate(
      {
        subject: shown.trim(),
        description: savedLines(texts, page, comment)
          .map((line) => `<p>${escapeHtml(line)}</p>`)
          .join(''),
        recordKind: 'company',
        recordId: company.id,
        recordName: company.name,
      },
      {
        onSuccess: () => {
          toast.success(texts.savedNote, {
            action: {
              label: texts.openCompany,
              onClick: () => openInApp(`/weldcrm/companies?stack=company:${company.id}:panel`),
            },
          });
          setTitle(null);
          onSaved();
        },
        onError: () => toast.error(texts.failed),
      },
    );
  };

  return (
    <>
      <TitleField id="save-title" label={texts.title} value={shown} onChange={setTitle} />
      {commentField}
      <div className="space-y-2">
        <Label htmlFor="save-company">{texts.company}</Label>
        <CompanyPicker id="save-company" value={company} onChange={setPicked} />
        <p className="text-xs text-muted-foreground">{texts.noteNeedsCompany}</p>
      </div>
      <Button className="w-full" disabled={create.isPending || !company || !shown.trim()} onClick={save}>
        {texts.saveNote}
      </Button>
    </>
  );
}

function SaveFile({ page, comment, commentField, onSaved }: Readonly<SaveFormProps>) {
  const { t } = useI18n();
  const texts = t.browserPanel.save;
  const { uploadFile } = useFileUpload({ folder: 'drive' });
  const createFile = useCreateDriveFile();
  const updateFile = useUpdateDriveFile();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const shown = name ?? page.title;

  const save = async () => {
    setSaving(true);
    try {
      const capture = await getDesktop()?.browser?.panel.capture(page.tabId);
      if (!capture) {
        toast.error(texts.captureFailed);
        return;
      }
      const fileName = name === null ? capture.name : `${name.trim().replace(/\.pdf$/i, '')}.pdf`;
      const file = new File([new Uint8Array(capture.data)], fileName, { type: capture.type });
      let storageFull: string | null = null;
      const stored = await uploadFile(file, {
        onStorageFull: (message) => {
          storageFull = message;
        },
      });
      if (!stored) {
        toast.error(storageFull ?? texts.failed);
        return;
      }
      const { data } = await createFile.mutateAsync({
        fileName,
        originalName: capture.name,
        mimeType: capture.type,
        fileSize: file.size,
        fileType: 'pdf',
        storagePath: stored.fileKey,
        fileKey: stored.fileKey,
        url: stored.url,
      });
      // The file is there; without its description it's still the page.
      await updateFile
        .mutateAsync({ id: data.id, description: savedLines(texts, page, comment).join('\n') })
        .catch(() => undefined);
      toast.success(texts.savedFile, {
        action: { label: texts.openDrive, onClick: () => openInApp('/welddrive') },
      });
      setName(null);
      onSaved();
    } catch {
      toast.error(texts.failed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <TitleField id="save-title" label={texts.fileName} value={shown} onChange={setName} />
      {commentField}
      <p className="text-xs text-muted-foreground">{texts.fileHint}</p>
      <Button className="w-full" disabled={saving || page.loading || page.failed || !shown.trim()} onClick={() => void save()}>
        {texts.saveFile}
      </Button>
    </>
  );
}
