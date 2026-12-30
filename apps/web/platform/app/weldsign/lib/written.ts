/** Whether a document was written in WeldSign, so it can be opened and changed again. */

import { useMemo } from 'react';
import { hasPdfSource } from '@weldsuite/docs-engine/pdf-source';
import { useSignDocumentContent, type SignTarget } from '@/hooks/queries/use-weldsign-queries';

export function useIsWritten(target: SignTarget, documentId: string): boolean {
  const { data } = useSignDocumentContent(target, documentId);
  return useMemo(() => !!data && hasPdfSource(new Uint8Array(data)), [data]);
}
