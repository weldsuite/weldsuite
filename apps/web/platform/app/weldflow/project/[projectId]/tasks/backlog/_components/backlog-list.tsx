/**
 * The rows of one section (a sprint or the backlog) as a list named after it
 * and a sortable drop target, so an empty section accepts items too. The
 * Backlog list renders each of its groups' rows in one.
 */

import type { ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { cn } from '@/lib/utils';
import type { BacklogItem } from '@/app/weldflow/lib/backlog';

export function SectionDropZone({
  sectionId,
  items,
  label,
  children,
}: Readonly<{ sectionId: string; items: readonly BacklogItem[]; label: string; children: ReactNode }>) {
  const { setNodeRef, isOver } = useDroppable({ id: sectionId });
  return (
    <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
      <ol ref={setNodeRef} aria-label={label} className={cn('m-0 list-none p-0 transition-colors', isOver && 'bg-blue-50/60 dark:bg-blue-500/5')}>
        {children}
      </ol>
    </SortableContext>
  );
}

/** What an empty section says, in a row of the list. */
export function SectionEmptyRow({ children }: Readonly<{ children: ReactNode }>) {
  return <li className="list-none border-b border-gray-200/70 px-4 py-3 text-sm text-muted-foreground dark:border-border">{children}</li>;
}
