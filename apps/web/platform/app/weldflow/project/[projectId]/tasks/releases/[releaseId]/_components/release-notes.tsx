/** The release notes of a release, rendered from Markdown, with an editor in place. */

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { UNTRUSTED_MARKDOWN_COMPONENTS, untrustedUrlTransform } from '@/components/markdown/untrusted-markdown';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectRelease } from '@weldsuite/app-api-client/schemas/flow-agile';
import { Button } from '@weldsuite/ui/components/button';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useUpdateRelease } from '@/hooks/queries/use-flow-agile-queries';
import { useI18n } from '@/lib/i18n/provider';
import { apiMessage } from '../../../../close/_lib/api-error';

function NotesEditor({ projectId, release, onClose }: Readonly<{ projectId: string; release: ProjectRelease; onClose: () => void }>) {
  const { t } = useI18n();
  const shared = t.flowAgile.shared;
  const update = useUpdateRelease(projectId);
  const [draft, setDraft] = useState(release.releaseNotes ?? '');
  const save = () =>
    update.mutate(
      { id: release.id, input: { releaseNotes: draft.trim() || null } },
      {
        onSuccess: () => {
          toast.success(t.flowReleases.page.notesSaved);
          onClose();
        },
        onError: (error) => toast.error(apiMessage(error, shared.saveFailed)),
      },
    );
  return (
    <div className="space-y-2">
      <Textarea autoFocus rows={10} maxLength={50_000} value={draft} aria-label={t.flowReleases.page.notes} onChange={(event) => setDraft(event.target.value)} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          {shared.cancel}
        </Button>
        <Button type="button" size="sm" disabled={update.isPending} onClick={save}>
          {update.isPending ? shared.saving : shared.save}
        </Button>
      </div>
    </div>
  );
}

export function ReleaseNotes({ projectId, release, canWrite }: Readonly<{ projectId: string; release: ProjectRelease; canWrite: boolean }>) {
  const { t } = useI18n();
  const copy = t.flowReleases.page;
  const [editing, setEditing] = useState(false);

  let body = <p className="text-sm text-muted-foreground">{copy.notesEmpty}</p>;
  if (editing) body = <NotesEditor projectId={projectId} release={release} onClose={() => setEditing(false)} />;
  else if (release.releaseNotes) {
    body = (
      <div className="prose prose-sm max-w-none dark:prose-invert prose-headings:font-semibold">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={UNTRUSTED_MARKDOWN_COMPONENTS}
          urlTransform={untrustedUrlTransform}
        >
          {release.releaseNotes}
        </ReactMarkdown>
      </div>
    );
  }

  return (
    <section aria-labelledby="release-notes-heading" className="space-y-2 rounded-lg border border-border p-4">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 id="release-notes-heading" className="text-sm font-semibold">
          {copy.notes}
        </h2>
        {canWrite && !editing ? (
          <Button type="button" variant="ghost" size="sm" aria-label={copy.editNotes} className="h-7 w-7 p-0" onClick={() => setEditing(true)}>
            <Pencil aria-hidden className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>
      {body}
    </section>
  );
}
