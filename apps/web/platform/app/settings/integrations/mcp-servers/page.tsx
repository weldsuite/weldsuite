
import { useState } from 'react';
import { getTranslations } from '@/lib/i18n';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Badge } from '@weldsuite/ui/components/badge';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@weldsuite/ui/components/dialog';
import { Separator } from '@weldsuite/ui/components/separator';
import { IntegrationDetailLayout } from '@/components/settings';
import {
  Plus,
  Trash2,
  RefreshCw,
  Zap,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Pencil,
  Globe,
  FileText,
} from 'lucide-react';
import { toast } from 'sonner';
import { integrationKeys } from '@/hooks/queries/use-integration-queries';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { plural } from '@weldsuite/i18n/plural';
import { getLocale } from '@weldsuite/i18n';

// ============================================================================
// Types
// ============================================================================

interface McpConnection {
  id: string;
  provider: string;
  name: string | null;
  status: string;
  settings: {
    transportType?: string;
    url?: string;
    authType?: string;
    headerName?: string;
    discoveredTools?: Array<{ name: string; description: string }>;
    lastDiscoveredAt?: string;
  } | null;
  lastError: string | null;
  connectedAt: string | null;
  createdAt: string;
}

interface McpFormData {
  name: string;
  url: string;
  authType: 'none' | 'bearer' | 'api_key' | 'header';
  headerName: string;
  accessToken: string;
}

const DEFAULT_FORM: McpFormData = {
  name: '',
  url: '',
  authType: 'none',
  headerName: '',
  accessToken: '',
};

const mcpIcon = (
  <img
    src="https://upload.wikimedia.org/wikipedia/commons/f/fe/Model_Context_Protocol_logo.svg"
    className="h-7 w-7 dark:invert"
    // i18n-ignore: brand name
    alt="MCP Servers"
  />
);

function getConnectionStatusStyle(status: string) {
  if (status === 'active') return { color: 'text-emerald-600 dark:text-emerald-400', Icon: CheckCircle2 };
  if (status === 'error') return { color: 'text-red-500', Icon: XCircle };
  return { color: 'text-muted-foreground', Icon: AlertCircle };
}

// ============================================================================
// Component
// ============================================================================

export default function McpServersPage() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  const ts = getTranslations('settings');
  const tm = ts.mcpServers;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<McpFormData>(DEFAULT_FORM);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);

  // Fetch MCP connections
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['mcp-connections'],
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: McpConnection[] }>('/integrations/connections');
      return (res.data || []).filter((c) => c.provider === 'mcp_server');
    },
  });

  // Create
  const createMutation = useMutation({
    mutationFn: async (formData: McpFormData) => {
      const client = await getClient();
      return client.post('/integrations/connections', {
        provider: 'mcp_server',
        name: formData.name,
        settings: {
          transportType: 'streamable-http',
          url: formData.url,
          authType: formData.authType,
          headerName: formData.authType === 'header' ? formData.headerName : undefined,
        },
        accessToken: formData.accessToken || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mcp-connections'] });
      queryClient.invalidateQueries({ queryKey: integrationKeys.connections() });
      setDialogOpen(false);
      setForm(DEFAULT_FORM);
      toast.success(tm.messages.added);
    },
    onError: () => toast.error(tm.messages.addFailed),
  });

  // Update
  const updateMutation = useMutation({
    mutationFn: async ({ id, formData }: { id: string; formData: McpFormData }) => {
      const client = await getClient();
      return client.patch(`/integrations/connections/${id}`, {
        name: formData.name,
        settings: {
          transportType: 'streamable-http',
          url: formData.url,
          authType: formData.authType,
          headerName: formData.authType === 'header' ? formData.headerName : undefined,
        },
        accessToken: formData.accessToken || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mcp-connections'] });
      queryClient.invalidateQueries({ queryKey: integrationKeys.connections() });
      setDialogOpen(false);
      setEditingId(null);
      setForm(DEFAULT_FORM);
      toast.success(tm.messages.updated);
    },
    onError: () => toast.error(tm.messages.updateFailed),
  });

  // Delete
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      return client.delete(`/integrations/connections/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mcp-connections'] });
      queryClient.invalidateQueries({ queryKey: integrationKeys.connections() });
      setDeleteConfirmId(null);
      toast.success(tm.messages.removed);
    },
    onError: () => toast.error(tm.messages.removeFailed),
  });

  // Test connectivity
  const testConnection = async (id: string) => {
    setTestingId(id);
    try {
      const client = await getClient();
      const res = await client.post<{ data: { connected: boolean; error?: string } }>(
        `/integrations/connections/${id}/test`,
        {},
      );
      if (res.data?.connected) {
        toast.success(tm.messages.connectionSuccess);
      } else {
        toast.error(res.data?.error || tm.messages.connectionFailed);
      }
      queryClient.invalidateQueries({ queryKey: ['mcp-connections'] });
    } catch {
      toast.error(tm.messages.connectionFailed);
    } finally {
      setTestingId(null);
    }
  };

  // Discover tools
  const discoverTools = async (id: string) => {
    setDiscoveringId(id);
    try {
      const client = await getClient();
      const res = await client.post<{ data: { tools: Array<{ name: string }>; lastDiscoveredAt: string } }>(
        `/integrations/connections/${id}/discover-tools`,
        {},
      );
      const count = res.data?.tools?.length || 0;
      toast.success(plural(count, { one: tm.messages.discoveredTools, other: tm.messages.discoveredToolsPlural }, getLocale()));
      queryClient.invalidateQueries({ queryKey: ['mcp-connections'] });
      queryClient.invalidateQueries({ queryKey: ['integration-connections-mcp'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tm.messages.discoverToolsFailed);
    } finally {
      setDiscoveringId(null);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setDialogOpen(true);
  };

  const openEdit = (conn: McpConnection) => {
    setEditingId(conn.id);
    setForm({
      name: conn.name || '',
      url: conn.settings?.url || '',
      authType: (conn.settings?.authType as McpFormData['authType']) || 'none',
      headerName: conn.settings?.headerName || '',
      accessToken: '', // Don't show existing token
    });
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!form.name.trim()) {
      toast.error(tm.messages.nameRequired);
      return;
    }
    if (!form.url.trim()) {
      toast.error(tm.messages.urlRequired);
      return;
    }
    if (editingId) {
      updateMutation.mutate({ id: editingId, formData: form });
    } else {
      createMutation.mutate(form);
    }
  };

  const connections = data ?? [];
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const connected = connections.length > 0;

  let tokenLabel = tm.dialog.headerValueLabel;
  if (form.authType === 'bearer') tokenLabel = tm.dialog.tokenLabel;
  else if (form.authType === 'api_key') tokenLabel = tm.dialog.apiKeyLabel;

  let submitLabel = tm.dialog.add;
  if (isSaving) submitLabel = tm.dialog.saving;
  else if (editingId) submitLabel = tm.dialog.save;

  const columns: ListTableColumn<(typeof connections)[number]>[] = [
    {
      id: 'name',
      header: tm.dialog.nameLabel,
      width: 'min-w-[220px] flex-1',
      cell: (conn) => {
        const tools = conn.settings?.discoveredTools || [];
        const { color: statusColor, Icon: StatusIcon } = getConnectionStatusStyle(conn.status);
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium">{conn.name || tm.unnamed}</span>
              <StatusIcon className={`h-4 w-4 shrink-0 ${statusColor}`} />
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              {conn.settings?.authType && conn.settings.authType !== 'none' && (
                <Badge variant="outline" className="text-xs">
                  {tm.authBadge.replace('{type}', conn.settings.authType)}
                </Badge>
              )}
              <Badge variant="secondary" className="text-xs">
                {plural(tools.length, { one: tm.toolsCount, other: tm.toolsCountPlural }, getLocale())}
              </Badge>
            </div>
            {conn.lastError && <p className="mt-1 truncate text-xs text-red-500">{conn.lastError}</p>}
          </div>
        );
      },
    },
    {
      id: 'url',
      header: tm.dialog.urlLabel,
      width: 'min-w-[160px] flex-1',
      cell: (conn) => (
        <span className="truncate text-xs text-muted-foreground">{conn.settings?.url || tm.noUrl}</span>
      ),
    },
    {
      id: 'lastDiscovered',
      header: tm.lastDiscovered,
      width: 'w-[140px]',
      cell: (conn) =>
        conn.settings?.lastDiscoveredAt ? (
          <span className="text-sm tabular-nums">
            {new Date(conn.settings.lastDiscoveredAt).toLocaleDateString(getIntlLocale(getLocale()))}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">-</span>
        ),
    },
  ];

  const actions: ListTableAction<(typeof connections)[number]>[] = [
    { id: 'edit', label: tm.menu.edit, icon: Pencil, onClick: openEdit },
    {
      id: 'test',
      label: tm.menu.testConnection,
      icon: Zap,
      disabled: (conn) => testingId === conn.id,
      onClick: (conn) => testConnection(conn.id),
    },
    {
      id: 'discover',
      label: tm.menu.discoverTools,
      icon: RefreshCw,
      disabled: (conn) => discoveringId === conn.id,
      onClick: (conn) => discoverTools(conn.id),
    },
    {
      id: 'remove',
      label: tm.menu.remove,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      onClick: (conn) => setDeleteConfirmId(conn.id),
    },
  ];

  return (
    <>
      <IntegrationDetailLayout
        name={tm.name}
        description={tm.description}
        category="AI"
        icon={mcpIcon}
        connected={connected}
        isLoading={isLoading}
        isWorking={isSaving || deleteMutation.isPending}
        connectLabel={tm.addServer}
        disconnectLabel={tm.dialog.cancel}
        onConnect={openCreate}
        onDisconnect={undefined}
        canManage={!connected}
        provider="WeldSuite"
        resources={[
          { label: ts.integrations.website, href: 'https://modelcontextprotocol.io', icon: Globe },
          { label: ts.integrations.documentation, href: 'https://modelcontextprotocol.io/docs', icon: FileText },
        ]}
        overview={tm.description}
      >
        {/* Add Server button always visible in content area */}
        <div className="flex items-center justify-between mb-4">
          {connected && (
            <h2 className="text-[0.7rem] font-semibold text-muted-foreground tracking-wider uppercase">
              {tm.connectedServers}
            </h2>
          )}
          <Button onClick={openCreate} size="sm" className={connected ? '' : 'ml-auto'}>
            <Plus />
            {tm.addServer}
          </Button>
        </div>

        {isError && !data && <ErrorState onRetry={() => void refetch()} />}
        {data && (
          <ListTable
            columns={columns}
            data={connections}
            // Framed like the other settings lists, and kept as a table (frame and
            // column headers) with one line inside when there is nothing to list.
            className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
            rowKey={(conn) => conn.id}
            rowLabel={(conn) => conn.name || tm.unnamed}
            onRowClick={openEdit}
            actions={actions}
            emptyMessage={<span className="text-sm">{tm.noServers}</span>}
            headerWhenEmpty
          />
        )}
      </IntegrationDetailLayout>

      {/* Add/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId ? tm.dialog.editTitle : tm.dialog.addTitle}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div>
              <label className="text-sm font-medium">{tm.dialog.nameLabel}</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={tm.dialog.namePlaceholder}
                className="mt-1.5"
              />
            </div>

            <div>
              <label className="text-sm font-medium">{tm.dialog.urlLabel}</label>
              <p className="text-xs text-muted-foreground mt-0.5 mb-1.5">
                {tm.dialog.urlDescription}
              </p>
              <Input
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder={tm.dialog.urlPlaceholder}
                type="url"
              />
            </div>

            <Separator />

            <div>
              <label className="text-sm font-medium">{tm.dialog.authLabel}</label>
              <Select
                value={form.authType}
                onValueChange={(v) => setForm({ ...form, authType: v as McpFormData['authType'] })}
              >
                <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{tm.dialog.authNone}</SelectItem>
                  <SelectItem value="bearer">{tm.dialog.authBearer}</SelectItem>
                  <SelectItem value="api_key">{tm.dialog.authApiKey}</SelectItem>
                  <SelectItem value="header">{tm.dialog.authHeader}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.authType === 'header' && (
              <div>
                <label className="text-sm font-medium">{tm.dialog.headerNameLabel}</label>
                <Input
                  value={form.headerName}
                  onChange={(e) => setForm({ ...form, headerName: e.target.value })}
                  placeholder={tm.dialog.headerNamePlaceholder}
                  className="mt-1.5"
                />
              </div>
            )}

            {form.authType !== 'none' && (
              <div>
                <label className="text-sm font-medium">
                  {tokenLabel}
                </label>
                <Input
                  value={form.accessToken}
                  onChange={(e) => setForm({ ...form, accessToken: e.target.value })}
                  placeholder={editingId ? tm.dialog.tokenPlaceholderNew : tm.dialog.tokenPlaceholder}
                  type="password"
                  className="mt-1.5"
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{tm.dialog.cancel}</Button>
            <Button onClick={handleSubmit} disabled={isSaving}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={!!deleteConfirmId} onOpenChange={() => setDeleteConfirmId(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{tm.deleteDialog.title}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {tm.deleteDialog.description}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteConfirmId(null)}>{tm.deleteDialog.cancel}</Button>
            <Button
              variant="destructive"
              onClick={() => deleteConfirmId && deleteMutation.mutate(deleteConfirmId)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? tm.deleteDialog.removing : tm.deleteDialog.remove}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
