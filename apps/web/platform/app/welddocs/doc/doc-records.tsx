import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { liveReferences } from '@weldsuite/docs-engine';
import { uniqueRefs, useRecordViews } from '@/components/record-views/use-record-views';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import type { DocController } from '../editor/model/doc-controller';
import { chipTextOf, recordRef } from '../editor/model/records';
import { docsQueryKey } from '../store/use-doc-store';

/**
 * Tells the document's record chips what to show: each record as this person
 * may see it, kept up to date while the document is open. Draws nothing.
 */
export function DocRecords({ controller }: Readonly<{ controller: DocController }>) {
  const { docs } = useAppApi();
  const { t } = useI18n();
  const strings = t.welddocs.records;
  const contentVersion = useSyncExternalStore(controller.subscribe, () => controller.contentVersion);
  const found = useMemo(
    () => uniqueRefs(liveReferences(controller.doc).chips.flatMap((chip) => recordRef(chip) ?? [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, contentVersion],
  );
  const { data } = useRecordViews([...docsQueryKey, 'records'], found, docs.records);
  useEffect(() => controller.setChipText((chip) => chipTextOf(chip, data, strings)), [controller, data, strings]);
  return null;
}
