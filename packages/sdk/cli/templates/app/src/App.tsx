import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, CircleDot, ListTodo, Plus, User } from 'lucide-react';
import { useCollection, useWeldApp } from '@weldsuite/app-sdk/react';
import {
  Alert,
  Button,
  EmptyState,
  EntityGrid,
  SplitView,
  type GridColumnDef,
} from '@weldsuite/app-sdk/ui';
import { ItemPanel, NewItemPanel } from './ItemPanel';
import {
  formatDate,
  ITEM_STATUSES,
  statusStyles,
  type Item,
  type ItemFields,
  type ItemRecord,
} from './items';
import { fill, gridLabels, useStrings } from './strings';

/**
 * The app's first screen, laid out like WeldCRM's People: the items in a grid
 * that fills the frame, and the open item's panel beside it.
 */
export default function App() {
  const { bridge, user, locale } = useWeldApp();
  const t = useStrings();
  const items = useCollection<Item>('items');
  const [records, setRecords] = useState<ItemRecord[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let cancelled = false;
    items
      .list({ limit: 100 })
      .then((page) => {
        if (!cancelled) setRecords(page.data);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [items]);

  const all = records ?? [];
  const open = all.find((record) => record.id === openId);

  /** Runs a storage call; when it fails, the error shows as a toast. */
  const attempt = async (work: () => Promise<void>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch (cause) {
      void bridge.toast(cause instanceof Error ? cause.message : t.error, 'error');
      return false;
    }
  };

  /** Saves the whole document: `update` replaces it, it doesn't merge. */
  const save = (record: ItemRecord, changes: Partial<Item>) =>
    attempt(async () => {
      const updated = await items.update(record.id, { ...record.data, ...changes });
      setRecords((prev) => (prev ?? []).map((r) => (r.id === updated.id ? updated : r)));
    });

  const create = (fields: ItemFields) =>
    attempt(async () => {
      const created = await items.create({ ...fields, owner: user?.name ?? '' });
      setRecords((prev) => [created, ...(prev ?? [])]);
      setAdding(false);
      setOpenId(created.id);
      void bridge.toast(t.toast.created, 'success');
    });

  const remove = async (ids: string[]) => {
    const only = ids.length === 1 ? all.find((record) => record.id === ids[0]) : undefined;
    const confirmed = await bridge.confirm({
      title: only
        ? fill(t.remove.titleOne, { name: only.data.name })
        : fill(t.remove.titleMany, { count: ids.length }),
      description: t.remove.body,
      confirmLabel: t.panel.delete,
      cancelLabel: t.form.cancel,
      destructive: true,
    });
    if (!confirmed) return;
    const results = await Promise.allSettled(ids.map((id) => items.remove(id)));
    const gone = new Set(ids.filter((_, index) => results[index].status === 'fulfilled'));
    setRecords((prev) => (prev ?? []).filter((record) => !gone.has(record.id)));
    if (openId && gone.has(openId)) setOpenId(null);
    if (gone.size < ids.length) void bridge.toast(t.error, 'error');
    else void bridge.toast(gone.size === 1 ? t.remove.doneOne : fill(t.remove.doneMany, { count: gone.size }));
  };

  const startAdding = () => {
    setOpenId(null);
    setAdding(true);
  };

  const columns = useMemo<GridColumnDef<ItemRecord>[]>(
    () => [
      { id: 'name', name: t.fields.name, type: 'text', width: 280, getValue: (r) => r.data.name },
      {
        id: 'status',
        name: t.fields.status,
        type: 'single-select',
        width: 140,
        icon: CircleDot,
        options: [...ITEM_STATUSES],
        selectConfig: statusStyles(t),
        getValue: (r) => r.data.status,
        // One click on a status edits it in the grid; onUpdateEntity saves it.
        setValue: (_, value) => ({ status: value }),
      },
      { id: 'owner', name: t.fields.owner, type: 'text', width: 180, icon: User, getValue: (r) => r.data.owner },
      {
        id: 'created',
        name: t.fields.created,
        type: 'date',
        width: 160,
        icon: CalendarDays,
        getValue: (r) => r.createdAt,
        render: (r) => formatDate(r.createdAt, locale),
      },
    ],
    [t, locale],
  );

  let panel: ReactNode = null;
  if (adding) {
    panel = <NewItemPanel onCreate={create} onClose={() => setAdding(false)} />;
  } else if (open) {
    panel = (
      <ItemPanel
        key={open.id}
        item={open}
        onSave={async (fields) => {
          const saved = await save(open, fields);
          if (saved) void bridge.toast(t.toast.saved, 'success');
          return saved;
        }}
        onDelete={() => void remove([open.id])}
        onClose={() => setOpenId(null)}
      />
    );
  }

  let emptyState: ReactNode;
  if (loadFailed) {
    emptyState = <Alert variant="destructive">{t.items.loadFailed}</Alert>;
  } else if (records?.length === 0) {
    emptyState = (
      <EmptyState
        icon={<ListTodo aria-hidden />}
        title={t.items.emptyTitle}
        description={t.items.emptyBody}
        action={
          <Button size="sm" onClick={startAdding}>
            <Plus size={16} aria-hidden />
            {t.items.new}
          </Button>
        }
      />
    );
  }

  return (
    <SplitView className="app-screen" panel={panel}>
      <EntityGrid<ItemRecord>
        config={{
          entityName: t.items.one,
          entityNamePlural: t.items.many,
          columns,
          getEntityId: (r) => r.id,
          getEntityName: (r) => r.data.name,
          showAvatar: true,
          enableRowSelection: true,
        }}
        actions={{
          // `changes` is what a column's setValue returned, e.g. { status: 'done' }.
          onUpdateEntity: async (id, changes) => {
            const record = all.find((r) => r.id === id);
            return { success: !!record && (await save(record, changes as Partial<Item>)) };
          },
          onRowClick: (r) => {
            setAdding(false);
            setOpenId(r.id);
          },
          onCreateEntity: startAdding,
          onBulkDelete: remove,
        }}
        entities={all}
        isLoading={records === null && !loadFailed}
        searchPlaceholder={t.items.search}
        labels={gridLabels(t)}
        emptyState={emptyState}
        activeEntityId={open?.id ?? null}
      />
    </SplitView>
  );
}
