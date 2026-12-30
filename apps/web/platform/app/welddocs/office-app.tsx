import { useCallback } from 'react';
import { FileText } from 'lucide-react';
import type { DocSnapshot } from '@weldsuite/docs-engine';
import { useCan } from '@weldsuite/permissions/react';
import { EmptyStateIllustration } from '@/components/entity-list';
import type { OfficeApp } from '@/components/office-home/office-app';
import { filePath } from '@/components/office-home/paths';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { useDocMutations, useEveryDoc, type DocMeta } from './store/use-doc-store';

/** Opens a document in WeldDocs, or in the preview. */
export function useOpenDoc() {
  const { push } = useRouter();
  return useCallback((doc: Pick<DocMeta, 'id'>) => push(filePath('welddocs', doc.id)), [push]);
}

/** Makes a document (in `folderId`, or in My Drive) and opens it. */
export function useStartDoc(folderId?: string) {
  const { create } = useDocMutations();
  const open = useOpenDoc();
  return (name: string, snapshot?: DocSnapshot) => {
    if (create.isPending) return;
    // A failed create leaves nothing to open.
    void create.mutateAsync({ name, snapshot, folderId }).then(open, () => undefined);
  };
}

/** A page with lines of text, for the empty list. */
function DocsIllustration() {
  return (
    <EmptyStateIllustration>
      <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="26" y="12" width="68" height="96" rx="6" className="fill-white dark:fill-white/[0.03]" />
        <rect x="26" y="12" width="68" height="96" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
        <line x1="38" y1="32" x2="70" y2="32" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="2" opacity="0.7" />
        <line x1="38" y1="46" x2="82" y2="46" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.5" />
        <line x1="38" y1="56" x2="82" y2="56" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.5" />
        <line x1="38" y1="66" x2="74" y2="66" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.5" />
        <line x1="38" y1="80" x2="82" y2="80" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.4" />
        <line x1="38" y1="90" x2="64" y2="90" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.4" />
      </svg>
    </EmptyStateIllustration>
  );
}

/** WeldDocs for the shared list, Shared with me, folder and Templates pages. */
export const docsOffice: OfficeApp<DocMeta> = {
  key: 'welddocs',
  resource: 'docs',
  icon: FileText,
  illustration: <DocsIllustration />,
  useTexts: () => {
    const { home } = useI18n().t.welddocs;
    return { ...home, create: home.newDoc };
  },
  useEveryFile: useEveryDoc,
  useActions: () => {
    const { rename, move, remove } = useDocMutations();
    const canUpdate = useCan('docs:update');
    const canDelete = useCan('docs:delete');
    return {
      rename: canUpdate ? (doc, name) => rename.mutate({ id: doc.id, name }) : undefined,
      move: canUpdate ? (doc, folderId) => move.mutate({ id: doc.id, folderId }) : undefined,
      remove: canDelete ? (doc) => remove.mutate(doc.id) : undefined,
    };
  },
  useCreateBlank: (folderId) => {
    const { untitled } = useI18n().t.welddocs.home;
    const start = useStartDoc(folderId);
    return () => start(untitled);
  },
};
