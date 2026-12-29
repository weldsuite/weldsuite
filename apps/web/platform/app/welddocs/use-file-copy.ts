import { useCallback } from 'react';
import { liveReferences, snapshotLive, type DocModel, type LiveObject, type LiveSnapshot } from '@weldsuite/docs-engine';
import { recordKey } from '@/components/record-views/records';
import { loadRecordViews, uniqueRefs, type RecordViews } from '@/components/record-views/use-record-views';
import { takeLiveSnapshot } from '@/components/live-blocks/snapshot';
import { useLiveSourceApi } from '@/components/live-blocks/use-live-source';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { chipLabel, recordRef } from './editor/model/records';

/** A block's source: two blocks of one source are read once. */
const sourceKey = (live: LiveObject) => `${live.type}:${live.source}`;

/**
 * The document as a file or a print can hold it: its record chips with their
 * names, and each live block as the table (a chart's numbers) this person
 * sees now, with a link to the source and when it was taken. A document with
 * nothing live comes back as it is.
 */
export function useFileCopy(): (doc: DocModel) => Promise<DocModel> {
  const { docs } = useAppApi();
  const api = useLiveSourceApi();
  const preview = usePreviewMode();
  const { t, language } = useI18n();
  return useCallback(
    async (doc) => {
      const { chips, blocks } = liveReferences(doc);
      if (!chips.length && !blocks.length) return doc;
      const now = new Date();
      const refs = uniqueRefs(chips.flatMap((chip) => recordRef(chip) ?? []));
      const sources = new Map(blocks.map((live) => [sourceKey(live), live]));
      // The signed-out preview has no workspace to read from.
      const [views, taken] = await Promise.all([
        // A file goes on without the names it could not get.
        preview ? ({} as RecordViews) : loadRecordViews(docs.records, refs).catch((): RecordViews => ({})),
        Promise.all([...sources].map(async ([key, live]) => [key, preview ? null : await takeLiveSnapshot(api, live, language, now)] as const)),
      ]);
      const snapshots = new Map(taken);
      const { kinds, unavailable } = t.welddocs.records;
      return snapshotLive(doc, {
        chip: (chip) => {
          const ref = recordRef(chip);
          if (!ref) return chip.label;
          const view = views[recordKey(ref)];
          return view ? chipLabel(view) : `${kinds[ref.kind]}: ${unavailable}`;
        },
        live: (live): LiveSnapshot | null => {
          const snapshot = snapshots.get(sourceKey(live));
          if (!snapshot) return null;
          const { empty, details, ...rest } = snapshot;
          return { ...rest, details: [details, empty].filter(Boolean).join(' · ') };
        },
      });
    },
    [api, docs, language, preview, t],
  );
}
