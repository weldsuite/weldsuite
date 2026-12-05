import { useEffect, useState, useSyncExternalStore } from 'react';
import { Plus } from 'lucide-react';
import { SlideView } from '@weldsuite/slides-renderer';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@weldsuite/ui/components/context-menu';
import { PromptDialog } from '@weldsuite/ui/components/prompt-dialog';
import { useI18n } from '@/lib/i18n/provider';
import { useResolveSrc } from './editor-env';
import { layoutLabel, layoutUses, masterOf } from './model/design';
import type { SlidesController } from './model/slides-controller';
import { useDesignDisplay } from './use-page-display';

const THUMB_DELAY_MS = 350;

function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return out;
}

function Thumb({ controller: ctl, id, version, label }: { controller: SlidesController; id: string; version: number; label: string }) {
  const resolveSrc = useResolveSrc();
  const display = useDesignDisplay(ctl.p, id, version);
  return (
    <span className="block overflow-hidden rounded-md bg-white" style={{ contentVisibility: 'auto' }}>
      <SlideView display={display} resolveSrc={resolveSrc} label={label} />
    </span>
  );
}

/**
 * The filmstrip of the master view: the slide master on top, its layouts
 * below. Select one to edit it; add, duplicate, rename and delete layouts.
 */
export function DesignStrip({ controller: ctl, inSheet }: { controller: SlidesController; inSheet?: boolean }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const tm = t.weldslides.master;
  const master = masterOf(ctl.p, ctl.designId);
  const layouts = master ? ctl.p.layouts(master.id) : [];
  const thumbVersion = useDebounced(ctl.contentVersion, THUMB_DELAY_MS);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const canEdit = !ctl.readOnly;
  if (!master) return null;

  const items = [{ id: master.id, label: tm.masterName, uses: 0, isMaster: true }, ...layouts.map((l) => ({ id: l.id, label: layoutLabel(l, t.weldslides.layoutTypes, tm.unnamed), uses: layoutUses(ctl.p, l.id), isMaster: false }))];
  const renamingLayout = renaming ? ctl.p.get(renaming, 'layout') : undefined;

  return (
    <nav className={inSheet ? 'flex w-full flex-col' : 'hidden w-52 shrink-0 flex-col border-r bg-muted/30 md:flex'} aria-label={tm.layouts} data-slot="design-strip">
      <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {items.map((item) => (
          <li key={item.id}>
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  aria-current={ctl.designId === item.id ? 'true' : undefined}
                  onClick={() => ctl.goToDesign(item.id)}
                  className={`flex w-full flex-col gap-1 rounded-lg p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${ctl.designId === item.id ? 'bg-primary/10 ring-2 ring-primary' : 'hover:bg-accent'}`}
                >
                  <Thumb controller={ctl} id={item.id} version={thumbVersion} label={item.label} />
                  <span className="truncate px-0.5 text-xs font-medium">{item.label}</span>
                  {!item.isMaster && <span className="px-0.5 text-xs text-muted-foreground">{format(tm.usedBy, { count: item.uses })}</span>}
                </button>
              </ContextMenuTrigger>
              {canEdit && !item.isMaster && (
                <ContextMenuContent>
                  <ContextMenuItem onSelect={() => ctl.addLayout()}>{tm.newLayout}</ContextMenuItem>
                  <ContextMenuItem onSelect={() => ctl.duplicateLayout(item.id)}>{tm.duplicate}</ContextMenuItem>
                  <ContextMenuItem onSelect={() => setRenaming(item.id)}>{tm.rename}</ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem disabled={layouts.length <= 1} onSelect={() => setDeleting(item.id)}>
                    {tm.delete}
                  </ContextMenuItem>
                </ContextMenuContent>
              )}
            </ContextMenu>
          </li>
        ))}
      </ul>
      {canEdit && (
        <button type="button" onClick={() => ctl.addLayout()} className="flex h-10 shrink-0 items-center justify-center gap-1 border-t text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
          <Plus className="size-4" />
          {tm.newLayout}
        </button>
      )}
      <PromptDialog
        open={!!renaming}
        onOpenChange={(open) => !open && setRenaming(null)}
        title={tm.rename}
        label={tm.nameLabel}
        defaultValue={renamingLayout?.name ?? ''}
        onConfirm={(name) => {
          if (renaming) ctl.renameLayout(renaming, name);
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={tm.delete}
        description={layouts.length <= 1 ? tm.lastLayout : tm.deleteBody}
        variant="destructive"
        confirmDisabled={layouts.length <= 1}
        onConfirm={() => {
          if (deleting) ctl.deleteLayout(deleting);
          setDeleting(null);
        }}
      />
    </nav>
  );
}
