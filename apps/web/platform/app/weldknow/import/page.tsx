/** Bringing in pages somebody already has: choose the files, see what is in them, choose the teamspace. */
import { useId, useState } from 'react';
import { FileText, FileUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Dropzone } from '@weldsuite/ui/components/dropzone';
import { Progress } from '@weldsuite/ui/components/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { fill } from '@/components/weldagent/visuals/fill';
import { knowledgeKeys, useKnowledgeSpaces, type KnowledgePage, type KnowledgeSpace } from '@/hooks/queries/use-knowledge-queries';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { useKnowFormat } from '../assistant/format';
import { KnowGate } from '../assistant/gate';
import { WeldKnowListSkeleton } from '../skeletons';
import { withPageLinks } from './page-links';
import { MAX_IMPORT_BYTES, readFiles, type ImportPage, type ReadFiles } from './read-files';

function depthOf(page: ImportPage, byKey: ReadonlyMap<string, ImportPage>): number {
  let depth = 0;
  for (let at = page.parent; at; at = byKey.get(at)?.parent ?? null) depth += 1;
  return depth;
}

/** Makes the pages one by one, each under the page it was under; says how far it is. */
function useBringIn() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return async (pages: readonly ImportPage[], spaceId: string, onStep: (done: number) => void) => {
    const { toBlocks } = await import('./to-blocks');
    const client = await getClient();
    const made = new Map<string, string>();
    const linked: Array<{ id: string; key: string; blocks: Record<string, unknown>[] }> = [];
    for (const [index, page] of pages.entries()) {
      try {
        const blocks = toBlocks(page);
        const { data } = await client.post<{ data: KnowledgePage }>('/knowledge/pages', {
          spaceId,
          parentId: (page.parent && made.get(page.parent)) || null,
          title: page.title,
          contentJson: blocks,
        });
        made.set(page.key, data.id);
        linked.push({ id: data.id, key: page.key, blocks });
      } catch {
        // The others still come along; the count says how many did not.
      }
      onStep(index + 1);
    }
    // A link can go to a page that is made later, so links come last.
    for (const { id, key, blocks } of linked) {
      const contentJson = withPageLinks(blocks, key, made);
      if (contentJson) await client.put(`/knowledge/pages/${id}/content`, { contentJson }).catch(() => undefined);
    }
    void qc.invalidateQueries({ queryKey: knowledgeKeys.all });
    return [...made.values()];
  };
}

function Found({ read, onRemove }: Readonly<{ read: ReadFiles; onRemove?: (key: string) => void }>) {
  const copy = useI18n().t.weldknowAssistant.import;
  const { plural } = useKnowFormat();
  const byKey = new Map(read.pages.map((page) => [page.key, page]));
  return (
    <section aria-labelledby="know-import-found">
      <h2 id="know-import-found" className="mb-2 text-sm font-medium">
        {read.pages.length > 0 ? plural(read.pages.length, copy.found) : copy.none}
      </h2>
      {read.pages.length > 0 ? (
        <ul className="max-h-96 divide-y overflow-y-auto rounded-2xl border bg-card">
          {read.pages.map((page) => (
            <li key={page.key} className="flex items-center gap-2.5 py-2 pr-2" style={{ paddingInlineStart: `${1 + depthOf(page, byKey) * 1.25}rem` }}>
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm">{page.title}</span>
              {onRemove ? (
                <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label={fill(copy.remove, { title: page.title })} onClick={() => onRemove(page.key)}>
                  <X className="size-4" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {read.skipped > 0 ? <p className="mt-2 text-[13px] text-muted-foreground">{plural(read.skipped, copy.skipped)}</p> : null}
    </section>
  );
}

function ImportPages({ spaces }: Readonly<{ spaces: readonly KnowledgeSpace[] }>) {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.import;
  const { plural } = useKnowFormat();
  const router = useRouter();
  const spaceSelectId = useId();
  const bringIn = useBringIn();
  const writable = spaces.filter((space) => space.canWrite);
  // What a team brings in is for the team.
  const [spaceId, setSpaceId] = useState(() => (writable.find((space) => space.kind === 'team') ?? writable[0])?.id ?? '');
  const [read, setRead] = useState<ReadFiles | null>(null);
  const [reading, setReading] = useState(false);
  const [done, setDone] = useState<number | null>(null);

  const take = (files: File[]) => {
    if (files.length === 0) {
      toast.error(copy.tooBig);
      return;
    }
    setReading(true);
    readFiles(files)
      .then(setRead)
      .catch(() => toast.error(copy.none))
      .finally(() => setReading(false));
  };

  const start = async () => {
    if (!read) return;
    const total = read.pages.length;
    setDone(0);
    try {
      const made = await bringIn(read.pages, spaceId, setDone);
      if (made.length === 0) toast.error(copy.failed);
      else {
        if (made.length === total) toast.success(plural(total, copy.doneToast));
        else toast.warning(fill(copy.partly, { done: made.length, total }));
        router.push(`/weldknow/page/${made[0]}`);
      }
    } catch {
      toast.error(copy.failed);
    } finally {
      setDone(null);
    }
  };
  const remove = (key: string) =>
    setRead((now) =>
      now && {
        ...now,
        // Its own pages move up to where it was.
        pages: now.pages
          .filter((page) => page.key !== key)
          .map((page) => (page.parent === key ? { ...page, parent: now.pages.find((other) => other.key === key)?.parent ?? null } : page)),
      },
    );

  return (
    <div className="mx-auto w-full max-w-[51rem] space-y-6 px-6 pb-10 pt-6">
      <header className="space-y-1">
        <h1 className="text-[29px] font-medium leading-tight tracking-tight">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </header>
      <Dropzone
        maxSize={MAX_IMPORT_BYTES}
        disabled={reading || done !== null}
        onDrop={(files) => take(files)}
        className="gap-2 whitespace-normal rounded-2xl px-6 py-10 font-normal"
      >
        <FileUp className="size-7 text-muted-foreground" aria-hidden="true" />
        <span className="text-[15px]">
          {copy.drop} <span className="font-medium underline underline-offset-4">{copy.choose}</span>
        </span>
        <span className="text-[13px] text-muted-foreground">{copy.accepts}</span>
      </Dropzone>
      <div aria-live="polite" className="space-y-6">
        {read && !reading ? <Found read={read} onRemove={done === null ? remove : undefined} /> : null}
      </div>
      {read && read.pages.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={spaceSelectId} className="text-sm">{copy.space}</label>
          <Select value={spaceId} onValueChange={setSpaceId} disabled={done !== null}>
            <SelectTrigger id={spaceSelectId} className="w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {writable.map((space) => (
                <SelectItem key={space.id} value={space.id}>
                  {space.kind === 'personal' ? t.weldknow.space.privateSpaceName : space.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button disabled={!spaceId || done !== null} onClick={() => void start()}>
            {plural(read.pages.length, copy.start)}
          </Button>
          {done === null ? null : (
            <div className="w-full space-y-1.5" role="status">
              <Progress value={(done / read.pages.length) * 100} aria-label={copy.title} />
              <p className="text-[13px] tabular-nums text-muted-foreground">{fill(copy.progress, { done, total: read.pages.length })}</p>
            </div>
          )}
        </div>
      ) : null}
      <p className="text-[13px] text-muted-foreground">{copy.images}</p>
    </div>
  );
}

export default function KnowImportPage() {
  const query = useKnowledgeSpaces(useCan('knowledge:read'));
  return (
    <div className="h-full overflow-y-auto">
      <KnowGate permission="knowledge:create" query={{ data: query.data?.data, isError: query.isError, refetch: query.refetch }} skeleton={<WeldKnowListSkeleton />}>
        {(spaces) => <ImportPages spaces={spaces} />}
      </KnowGate>
    </div>
  );
}
