/**
 * The dialogs behind the call history row menu: play a call's recording, and
 * link a call to a WeldCRM person or company. Deleting uses `ConfirmDialog`.
 */

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import { useCompanies } from '@/components/objects/company/use-company-data';
import { usePeople } from '@/components/objects/person/use-person-data';
import { RecordPickerMenu, type RecordPickerKind } from '@/components/objects/_shared/record-picker-menu';
import { useDebounce } from '@/hooks/use-debounce';
import { useLinkVoipCall, useVoipCallRecordingLink } from '@/hooks/queries/use-voip-calls-queries';
import type { VoipCall } from '@/lib/api/domains/call-intelligence';
import { getTranslations } from '@/lib/i18n';

/** Whether a recording landed: `isRecorded` only says one was asked for. */
export function hasCallRecording(call: VoipCall): boolean {
  return !!(call.recordingStorageUrl || call.recordingStorageKey);
}

function RecordingPlayer({ url, failed }: Readonly<{ url?: string; failed: boolean }>) {
  const t = getTranslations('weldmeet').weldcall.callHistory.recordingDialog;
  if (url) {
    // A phone recording has no caption track; the call page holds the transcript.
    return <audio src={url} controls autoPlay className="w-full" aria-label={t.title} />;
  }
  return failed ? <InlineError>{t.failed}</InlineError> : <InlineSpinner />;
}

export function CallRecordingDialog({ call, onClose }: Readonly<{ call: VoipCall; onClose: () => void }>) {
  const t = getTranslations('weldmeet').weldcall.callHistory.recordingDialog;
  // A recording in WeldSuite's own storage plays through a short-lived link,
  // as on the call page; an older one can be a URL on the row.
  const link = useVoipCallRecordingLink(call.id, !call.recordingStorageUrl);
  const url = call.recordingStorageUrl || link.data?.url;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{call.direction === 'inbound' ? call.fromNumber : call.toNumber}</DialogDescription>
        </DialogHeader>
        <RecordingPlayer url={url} failed={link.isError} />
      </DialogContent>
    </Dialog>
  );
}

interface PickerProps {
  linkedId?: string;
  onPick: (id: string) => void;
}

function PersonLinkPicker({ linkedId, onPick }: Readonly<PickerProps>) {
  const t = getTranslations('weldmeet').weldcall.callHistory.linkDialog;
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 200);
  const query = usePeople(debounced ? { limit: 25, search: debounced } : { limit: 25, inCrm: true });
  const options = useMemo(
    () =>
      (query.data?.data ?? []).map((person) => ({
        id: person.id,
        name: person.displayName,
        detail: person.email,
        avatarUrl: person.avatarUrl,
      })),
    [query.data],
  );
  return (
    <RecordPickerMenu
      options={options}
      kind="person"
      isLoading={query.isLoading}
      loadingLabel={t.loading}
      emptyLabel={t.noResults}
      onSelect={(option) => onPick(option.id)}
      isChecked={(option) => option.id === linkedId}
      search={{ value: search, onChange: setSearch, placeholder: t.searchPeople }}
    />
  );
}

function CompanyLinkPicker({ linkedId, onPick }: Readonly<PickerProps>) {
  const t = getTranslations('weldmeet').weldcall.callHistory.linkDialog;
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 200);
  const query = useCompanies(debounced ? { limit: 25, search: debounced } : { limit: 25 });
  const options = useMemo(
    () =>
      (query.data?.data ?? []).map((company) => ({
        id: company.id,
        name: company.displayName,
        detail: company.email || company.industry,
      })),
    [query.data],
  );
  return (
    <RecordPickerMenu
      options={options}
      kind="company"
      isLoading={query.isLoading}
      loadingLabel={t.loading}
      emptyLabel={t.noResults}
      onSelect={(option) => onPick(option.id)}
      isChecked={(option) => option.id === linkedId}
      search={{ value: search, onChange: setSearch, placeholder: t.searchCompanies }}
    />
  );
}

export function LinkCallDialog({ call, onClose }: Readonly<{ call: VoipCall; onClose: () => void }>) {
  const t = getTranslations('weldmeet').weldcall.callHistory.linkDialog;
  const linkCall = useLinkVoipCall();

  const link = (kind: RecordPickerKind, id: string) => {
    if (linkCall.isPending) return;
    linkCall.mutate(
      { callId: call.id, ...(kind === 'person' ? { contactId: id } : { customerId: id }) },
      {
        onSuccess: () => {
          toast.success(t.linked);
          onClose();
        },
        onError: () => toast.error(t.failed),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="person" className="min-w-0">
          <TabsList className="w-full">
            <TabsTrigger value="person">{t.person}</TabsTrigger>
            <TabsTrigger value="company">{t.company}</TabsTrigger>
          </TabsList>
          <TabsContent value="person">
            <PersonLinkPicker linkedId={call.contactId} onPick={(id) => link('person', id)} />
          </TabsContent>
          <TabsContent value="company">
            <CompanyLinkPicker linkedId={call.customerId} onPick={(id) => link('company', id)} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
