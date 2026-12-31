/** Builds a link that fills in answers ahead of time or carries hidden fields. */

import { useMemo } from 'react';
import { fieldsOf } from '@weldsuite/forms-engine';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { useI18n } from '@/lib/i18n/provider';
import { buildPrefillUrl, cleanHidden, type HiddenFieldValue } from './embed-snippet';
import { KeyValueRows } from './key-value-rows';
import { LinkField } from './link-field';

/** Names the form knows: its questions' references and its hidden fields. */
export function knownNames(form: FormDetail): string[] {
  const refs = fieldsOf(form.definition).map((field) => field.ref);
  const hidden = form.definition.hidden.map((h) => h.name);
  return [...new Set([...hidden, ...refs])];
}

export function PrefillSection({
  form,
  shareable,
  rows,
  onRowsChange,
}: Readonly<{ form: FormDetail; shareable: boolean; rows: HiddenFieldValue[]; onRowsChange: (rows: HiddenFieldValue[]) => void }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.prefill;
  const suggestions = useMemo(() => knownNames(form), [form]);
  const url = shareable && form.publicUrl && cleanHidden(rows).length > 0 ? buildPrefillUrl(form.publicUrl, rows) : null;

  return (
    <>
      <KeyValueRows rows={rows} onChange={onRowsChange} suggestions={suggestions} />
      <div className="mt-8 border-t pt-8">
        <LinkField id="share-prefill-link" label={ts.result} url={url} placeholder={shareable ? ts.none : t.weldformsResults.share.link.notAvailable} />
      </div>
    </>
  );
}
