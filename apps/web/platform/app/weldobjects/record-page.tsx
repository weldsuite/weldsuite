'use client';

import * as React from 'react';
import { ArrowLeft, Box, Pencil, Trash2, ExternalLink, Unlink } from 'lucide-react';
import { useParams, useRouter, Link } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Badge } from '@weldsuite/ui/components/badge';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { useCustomFields, type CustomFieldDefinition } from '@/hooks/use-custom-fields';
import { FileFieldValue } from '@/components/custom-fields/file-field';
import { MemberFieldValue } from '@/components/custom-fields/member-field-value';
import { formatFieldCurrency, formatFieldNumber, optionLabel } from '@/components/custom-fields/field-values';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import {
  useCustomObjectBySlug,
  useCustomObjectRecord,
  useUpdateCustomObjectRecord,
  useDeleteCustomObjectRecord,
  useRecordRelatedPanels,
  useDetachRelated,
  type RelatedPanel,
  type RelatedEntry,
} from '@/hooks/queries/use-custom-objects-queries';
import { RecordFormDialog } from './record-form-dialog';
import { groupFields } from './field-input';
import { LinkRecordButton, canLinkMore } from './link-record-button';
import { usePermissions } from '@weldsuite/permissions/react';
import { parseCalendarDay } from '@/lib/calendar-day';
import { asText } from '@weldsuite/text';
import { CalendarDayText } from '@/components/calendar-day-text';
import { isNotFoundError } from '@/lib/api/is-not-found';
import { maxRatingOf } from '@/components/custom-fields/rating-control';
import { LoadFailed } from './load-failed';
import { ObjectRecordSkeleton } from './skeletons';
import { usePageTitle } from '@/hooks/use-page-title';

/** Render one stored value for display. Mirrors the input coercions. */
function displayValue(
  field: CustomFieldDefinition,
  value: unknown,
  labels: { yes: string; no: string },
): React.ReactNode {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return <span className="text-muted-foreground">—</span>;

  switch (field.fieldType) {
    case 'boolean':
      return value ? labels.yes : labels.no;
    case 'number':
      return <span className="tabular-nums">{formatFieldNumber(value)}</span>;
    case 'currency':
      return <span className="tabular-nums">{formatFieldCurrency(field, value)}</span>;
    case 'single_select':
      return optionLabel(field, value);
    case 'user_ref':
      return <MemberFieldValue userId={value} />;
    case 'file':
      return <FileFieldValue value={value} />;
    case 'date':
      return parseCalendarDay(value) ? <CalendarDayText value={value} /> : asText(value);
    case 'multi_select':
      return Array.isArray(value) ? (
        <div className="flex flex-wrap gap-1">
          {value.map((v) => (
            <Badge key={String(v)} variant="secondary">
              {optionLabel(field, v)}
            </Badge>
          ))}
        </div>
      ) : (
        asText(value)
      );
    case 'url': {
      // Render an anchor only for http(s). The stored value is arbitrary text —
      // records are writable through the external API and MCP tools, not just
      // the URL input — so `mailto:`, `data:` and protocol-relative `//evil`
      // can all reach this. Anything else renders as inert text.
      const raw = asText(value);
      let safe: string | null = null;
      try {
        const parsed = new URL(raw);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') safe = parsed.href;
      } catch {
        safe = null;
      }
      if (!safe) return raw;
      return (
        <a
          href={safe}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-primary hover:underline"
        >
          {raw}
          <ExternalLink className="h-3 w-3" />
        </a>
      );
    }
    case 'email':
      return (
        <a href={`mailto:${asText(value)}`} className="text-primary hover:underline">
          {asText(value)}
        </a>
      );
    case 'rating': {
      // `String.repeat` throws RangeError on a negative count, which would take
      // down the whole detail page. The star control only emits 1 to the field's maximum, but the
      // external API and MCP tools can write any number to a rating field.
      const stars = maxRatingOf(field);
      const filled = Math.min(stars, Math.max(0, Math.round(Number(value) || 0)));
      return '★'.repeat(filled) + '☆'.repeat(stars - filled);
    }
    default:
      return asText(value);
  }
}

/**
 * WeldObjects record detail.
 *
 * Field groups come from `custom_field_definitions.group` / `sortOrder`, which
 * are already stored and already editable in the field editor — so there is no
 * separate layout designer to maintain for v1.
 */
export default function CustomObjectRecordPage() {
  const params = useParams();
  const router = useRouter();
  const { t: i18n } = useI18n();
  const t = i18n.weldobjects;
  const yesNo = i18n.common.dialogs;

  const slug = (params?.slug as string) ?? '';
  const recordId = (params?.recordId as string) ?? '';

  const { data: object, isLoading: objectLoading, loadFailed: objectFailed, refetch: refetchObject } = useCustomObjectBySlug(slug);
  const { data: fieldDefs } = useCustomFields(object?.entityKey, !!object);
  const { data: record, isLoading: recordLoading, error: recordError, refetch: refetchRecord } = useCustomObjectRecord(slug, recordId);
  const { data: panels } = useRecordRelatedPanels(slug, recordId);

  const updateRecord = useUpdateCustomObjectRecord(slug);
  const deleteRecord = useDeleteCustomObjectRecord(slug);
  const detach = useDetachRelated(slug);

  const [editOpen, setEditOpen] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [toUnlink, setToUnlink] = React.useState<{ panel: RelatedPanel; related: RelatedEntry } | null>(null);
  const { can } = usePermissions();
  const canUpdate = can(`weldobjects:${slug}:update`);
  const canDelete = can(`weldobjects:${slug}:delete`);

  useBreadcrumbs(
    [
      { label: object?.labelPlural ?? '', href: `/objects/${slug}` },
      { label: record?.title || object?.labelSingular || '' },
    ],
    { enabled: !!object && !!record },
  );

  const grouped = React.useMemo(() => groupFields(fieldDefs ?? []), [fieldDefs]);

  usePageTitle([object?.labelPlural ?? '', record?.title ?? '']);

  if (objectLoading || recordLoading) {
    return <ObjectRecordSkeleton />;
  }

  if (objectFailed || (recordError && !record && !isNotFoundError(recordError))) {
    return <LoadFailed onRetry={objectFailed ? () => void refetchObject() : () => void refetchRecord()} />;
  }

  if (!object || !record) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <Box className="h-10 w-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{t.detail.notFoundTitle}</h2>
        <Button variant="outline" onClick={() => router.push(`/objects/${slug}`)}>
          {t.detail.backToList.replace('{objects}', object?.labelPlural ?? '')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => router.push(`/objects/${slug}`)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-xl font-semibold">{record.title ?? record.id}</h1>
            <p className="text-sm text-muted-foreground">{object.labelSingular}</p>
          </div>
        </div>
        <div className="flex gap-2">
          {canUpdate && (
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-2 h-4 w-4" />
              {t.detail.edit}
            </Button>
          )}
          {canDelete && (
            <Button variant="outline" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="mr-2 h-4 w-4" />
              {t.detail.delete}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 p-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {grouped.map((group) => (
            <Card key={group.group ?? '__ungrouped__'}>
              <CardHeader>
                <CardTitle className="text-base">{group.group ?? t.detail.details}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                {group.fields.map((field) => (
                  <div key={field.id} className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">{field.name}</p>
                    <div className="text-sm">
                      {displayValue(field, record.fields[field.slug], yesNo)}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="space-y-6">
          {(panels ?? []).map((panel) => (
            <Card key={panel.linkId}>
              <CardHeader>
                <CardTitle className="text-base">{panel.label}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {panel.records.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t.detail.noRelated}</p>
                ) : (
                  panel.records.map((related) => (
                    <div
                      key={related.relationId}
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                    >
                      <Link
                        href={related.href}
                        className="truncate text-sm text-primary hover:underline"
                      >
                        {related.title}
                      </Link>
                      {canUpdate && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title={t.detail.unlink}
                          aria-label={t.detail.unlinkRecord.replace('{record}', related.title)}
                          onClick={() => setToUnlink({ panel, related })}
                        >
                          <Unlink className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  ))
                )}
                {canUpdate && canLinkMore(panel) && (
                  <LinkRecordButton slug={slug} recordId={recordId} panel={panel} />
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      <RecordFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        object={object}
        fields={fieldDefs ?? []}
        initialValues={record.fields}
        onSubmit={async (values) => {
          await updateRecord.mutateAsync({ id: recordId, fields: values });
          toast.success(t.detail.saved);
        }}
      />

      <ConfirmDialog
        open={toUnlink !== null}
        onOpenChange={(open) => {
          if (!open) setToUnlink(null);
        }}
        title={t.detail.unlinkTitle.replace('{record}', toUnlink?.related.title ?? '')}
        description={t.detail.unlinkBody}
        confirmLabel={t.detail.unlink}
        variant="destructive"
        onConfirm={async () => {
          if (!toUnlink) return;
          try {
            await detach.mutateAsync({
              recordId,
              linkSlug: toUnlink.panel.linkSlug,
              targetId: toUnlink.related.id,
            });
            setToUnlink(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : t.errors.unlinkFailed);
          }
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t.detail.deleteTitle.replace('{object}', object.labelSingular)}
        description={t.detail.deleteBody}
        confirmLabel={t.detail.delete}
        variant="destructive"
        onConfirm={async () => {
          try {
            await deleteRecord.mutateAsync(recordId);
            toast.success(t.detail.deleted);
            router.push(`/objects/${slug}`);
          } catch (err) {
            // A `restrict` relationship blocks the delete — surface the API's
            // message, which names the relationships still pointing at it.
            toast.error(err instanceof Error ? err.message : t.errors.deleteFailed);
          }
        }}
      />
    </div>
  );
}
