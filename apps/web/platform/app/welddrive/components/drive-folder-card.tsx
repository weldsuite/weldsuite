import { Folder } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DriveFolder } from '@/lib/api/domains/welddrive';
import { useI18n } from '@/lib/i18n/provider';
import { DriveCardMenu, DriveRestrictedIcon, onCardKeyDown } from './drive-file-card';
import { folderColorClass } from './drive-utils';

interface DriveFolderCardProps {
  folder: DriveFolder;
  isSelected?: boolean;
  /** A click or a tap. */
  onPress: (e: React.MouseEvent) => void;
  /** Space on the focused card. */
  onSelect: (e: React.KeyboardEvent) => void;
  /** A double-click. */
  onDoublePress: () => void;
  /** Enter on the focused card. */
  onOpen: () => void;
  /** Holding a finger on the card (`useTouchItems`). */
  touch?: React.DOMAttributes<HTMLElement>;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** The content of the card's ⋮ menu, the same one the list row has. */
  menu: React.ReactNode;
  /** Shown instead of "Folder": when a folder in the trash is deleted for good. */
  note?: React.ReactNode;
}

export function DriveFolderCard({ folder, isSelected, onPress, onSelect, onDoublePress, onOpen, touch, onContextMenu, menu, note }: Readonly<DriveFolderCardProps>) {
  const { t } = useI18n();
  return (
    // A div acting as a button, not a <button>: the ⋮ menu inside it is a button of its own.
    <div
      role="button"
      tabIndex={0}
      aria-label={folder.name}
      aria-pressed={!!isSelected}
      {...touch}
      onClick={(e) => {
        // Menu content is portaled but still bubbles through the React tree: ignore it.
        if (e.currentTarget.contains(e.target as Node)) onPress(e);
      }}
      onDoubleClick={(e) => {
        if (e.currentTarget.contains(e.target as Node)) onDoublePress();
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => onCardKeyDown(e, { select: onSelect, open: onOpen })}
      className={cn(
        "group relative flex flex-col rounded-xl border bg-card text-card-foreground transition-colors overflow-hidden text-left w-full cursor-pointer select-none outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        isSelected
          ? 'border-primary bg-primary/5 dark:bg-primary/10'
          : 'border-border/60 hover:border-border',
      )}
    >
      <div className="h-24 md:h-32 bg-muted/50 flex items-center justify-center">
        <Folder
          className={cn('h-14 w-14', folderColorClass(folder.color))}
          fill="currentColor"
          strokeWidth={1}
        />
      </div>
      <div className="py-3 pl-3 pr-2 flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium flex items-center gap-1" title={folder.name}>
            <span className="truncate">{folder.name}</span>
            {folder.effectiveAccess === 'restricted' && <DriveRestrictedIcon />}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">{note ?? t.welddrive.common.folder}</p>
        </div>
        <DriveCardMenu>{menu}</DriveCardMenu>
      </div>
    </div>
  );
}
