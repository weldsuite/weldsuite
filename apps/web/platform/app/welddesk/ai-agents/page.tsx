/**
 * WeldDesk voice agents: the AI agents that answer inbound calls. On carrier
 * numbers the server runs them itself (edition feature `call-voice-agent`),
 * with a voice to choose; on Telnyx numbers each is a Telnyx AI assistant.
 */

import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { toast } from 'sonner';
import { isFeatureAvailable } from '@/lib/edition';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';

export interface DeskVoiceAgent {
  id: string;
  name: string;
  systemPrompt: string;
  greeting: string | null;
  telnyxAssistantId: string | null;
  enabled: boolean;
  forwardToE164: string | null;
  model: string | null;
  voice: string | null;
}

/** The voices an agent can have: Mistral's ids (https://docs.mistral.ai/studio/audio/text-to-speech/voices). */
const VOICES = [
  { id: 'voice_3145', name: 'Lotte', language: 'nl-NL' },
  { id: 'voice_3160', name: 'Willem', language: 'nl-NL' },
  { id: 'voice_3157', name: 'Wouter', language: 'nl-BE' },
  { id: 'voice_478', name: 'Sheila', language: 'en-US' },
  { id: 'voice_485', name: 'Rob', language: 'en-US' },
  { id: 'voice_1787', name: 'Mary', language: 'en-GB' },
  { id: 'voice_1788', name: 'David', language: 'en-GB' },
  { id: 'voice_592', name: 'Marie', language: 'fr-FR' },
  { id: 'voice_483', name: 'Elena', language: 'es-ES' },
] as const;

/** "The voice of the language": Radix items cannot be empty. */
const DEFAULT_VOICE = '__default__';

export default function VoiceAgentsPage() {
  const { t, format } = useI18n();
  const tv = t.helpdesk.voiceAgentsPage;
  const emptyForm = {
    name: '',
    systemPrompt: tv.defaultSystemPrompt,
    greeting: tv.defaultGreeting,
    enabled: true,
    forwardToE164: '',
    voice: '',
  };
  const picksVoice = isFeatureAvailable('call-voice-agent');
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DeskVoiceAgent | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [deleteTarget, setDeleteTarget] = useState<DeskVoiceAgent | null>(null);

  const { data: agents = [], isLoading, isLoadingError, refetch } = useQuery({
    queryKey: ['desk', 'phone', 'agents'],
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: DeskVoiceAgent[] }>('/desk/phone/agents');
      return res.data ?? [];
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const client = await getClient();
      const payload = {
        name: form.name.trim(),
        systemPrompt: form.systemPrompt.trim(),
        greeting: form.greeting.trim() || null,
        enabled: form.enabled,
        forwardToE164: form.forwardToE164.trim() || null,
        ...(picksVoice ? { voice: form.voice || null } : {}),
      };
      if (editing) {
        return client.patch<{ data: DeskVoiceAgent }>(`/desk/phone/agents/${editing.id}`, payload);
      }
      return client.post<{ data: DeskVoiceAgent }>('/desk/phone/agents', payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['desk', 'phone', 'agents'] });
      setOpen(false);
      setEditing(null);
      setForm(emptyForm);
      toast.success(editing ? tv.updated : tv.created);
    },
    onError: (err: Error) => toast.error(err.message || tv.saveFailed),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      await client.delete(`/desk/phone/agents/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['desk', 'phone', 'agents'] });
      setDeleteTarget(null);
      toast.success(tv.deleted);
    },
    onError: (err: Error) => toast.error(err.message || tv.deleteFailed),
  });

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setOpen(true);
  };

  const openEdit = (agent: DeskVoiceAgent) => {
    setEditing(agent);
    setForm({
      name: agent.name,
      systemPrompt: agent.systemPrompt,
      greeting: agent.greeting ?? '',
      enabled: agent.enabled,
      forwardToE164: agent.forwardToE164 ?? '',
      voice: agent.voice ?? '',
    });
    setOpen(true);
  };

  const columns: ListTableColumn<DeskVoiceAgent>[] = [
    {
      id: 'name',
      header: tv.columns.name,
      width: 'min-w-[160px] flex-1',
      cell: (agent) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{agent.name}</p>
          <p className="truncate text-xs text-muted-foreground">{agent.systemPrompt}</p>
        </div>
      ),
    },
    {
      id: 'status',
      header: tv.columns.status,
      width: 'w-[100px]',
      cell: (agent) => (
        <SoftBadge tone={agent.enabled ? 'success' : 'neutral'}>{agent.enabled ? tv.enabled : tv.disabled}</SoftBadge>
      ),
    },
    {
      id: 'transferTo',
      header: tv.columns.transferTo,
      width: 'w-[140px]',
      cell: (agent) =>
        agent.forwardToE164 ? (
          <span className="text-sm tabular-nums">{agent.forwardToE164}</span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
  ];
  // Only where an agent is a Telnyx assistant is there anything to be in sync with.
  if (agents.some((agent) => agent.telnyxAssistantId)) {
    columns.push({
      id: 'sync',
      header: tv.columns.sync,
      width: 'w-[130px]',
      cell: (agent) => (
        <span className="text-sm text-muted-foreground">
          {agent.telnyxAssistantId ? tv.syncedToTelnyx : tv.notSynced}
        </span>
      ),
    });
  }

  const actions: ListTableAction<DeskVoiceAgent>[] = [
    { id: 'edit', label: t.common.actions.edit, icon: Pencil, onClick: openEdit },
    {
      id: 'delete',
      label: tv.deleteConfirm,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      disabled: () => deleteMutation.isPending,
      onClick: (agent) => setDeleteTarget(agent),
    },
  ];

  let listContent = (
    <ListTable
      columns={columns}
      data={agents}
      // Framed like the other settings lists, and kept as a table (frame and
      // column headers) with one line inside when there is nothing to list.
      className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
      rowKey={(agent) => agent.id}
      onRowClick={openEdit}
      rowLabel={(agent) => format(tv.editAria, { name: agent.name })}
      actions={actions}
      emptyMessage={<span className="text-sm">{tv.emptyTitle}</span>}
      headerWhenEmpty
    />
  );
  if (isLoading) listContent = <SettingsTabListSkeleton header={false} />;
  else if (isLoadingError) listContent = <ErrorState onRetry={() => void refetch()} />;

  return (
    <div className="h-full overflow-auto bg-background">
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{tv.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {tv.description}
            </p>
          </div>
          <Button size="sm" className="shrink-0" onClick={openCreate}>
            <Plus />
            {tv.newAgent}
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          {tv.assignHint}{' '}
          <Link href="/settings/apps/welddesk/phone" className="underline underline-offset-2">
            {tv.phoneSettings}
          </Link>
          .
        </p>

        {listContent}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? tv.editTitle : tv.newTitle}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="va-name">{tv.name}</Label>
              <Input
                id="va-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={tv.namePlaceholder}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="va-greeting">{tv.greeting}</Label>
              <Input
                id="va-greeting"
                value={form.greeting}
                onChange={(e) => setForm((f) => ({ ...f, greeting: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="va-prompt">{tv.systemPrompt}</Label>
              <Textarea
                id="va-prompt"
                rows={5}
                value={form.systemPrompt}
                onChange={(e) => setForm((f) => ({ ...f, systemPrompt: e.target.value }))}
              />
            </div>
            {picksVoice && (
              <div className="space-y-2">
                <Label htmlFor="va-voice">{tv.voice}</Label>
                <Select
                  value={form.voice || DEFAULT_VOICE}
                  onValueChange={(v) => setForm((f) => ({ ...f, voice: v === DEFAULT_VOICE ? '' : v }))}
                >
                  <SelectTrigger id="va-voice">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_VOICE}>{tv.voiceDefault}</SelectItem>
                    {VOICES.map((voice) => (
                      <SelectItem key={voice.id} value={voice.id}>
                        {voice.name} ({t.helpdesk.phoneSettings.languages[voice.language]})
                      </SelectItem>
                    ))}
                    {form.voice && !VOICES.some((voice) => voice.id === form.voice) && (
                      <SelectItem value={form.voice}>{form.voice}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="va-forward">{tv.transferToLabel}</Label>
              <Input
                id="va-forward"
                value={form.forwardToE164}
                onChange={(e) => setForm((f) => ({ ...f, forwardToE164: e.target.value }))}
                placeholder="+15551234567"
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="va-enabled">{tv.enabled}</Label>
              <Switch
                id="va-enabled"
                checked={form.enabled}
                onCheckedChange={(enabled) => setForm((f) => ({ ...f, enabled }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button
              onClick={() => saveMutation.mutate()}
              disabled={!form.name.trim() || !form.systemPrompt.trim() || saveMutation.isPending}
            >
              {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t.common.actions.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => !next && setDeleteTarget(null)}
        title={tv.deleteTitle}
        description={format(tv.deleteDescription, { name: deleteTarget?.name ?? '' })}
        confirmLabel={tv.deleteConfirm}
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </div>
  );
}
