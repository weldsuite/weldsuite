/**
 * The lines of a form (a bill, a journal entry) as a table that shares its
 * width among its columns, and that stacks each line, with a label above every
 * field, once its card is too narrow for them side by side: a tablet, a phone,
 * or a page with the original document next to the form.
 */

import type { ComponentProps } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { cn } from '@/lib/utils';

export function LineTable({ className, ...props }: ComponentProps<typeof Table>) {
  return (
    <div className="@container">
      <Table className={cn('block @4xl:table @4xl:table-fixed', className)} {...props} />
    </div>
  );
}

/** The column titles; a stacked line has them above its fields instead. */
export function LineTableHeader(props: ComponentProps<typeof TableHeader>) {
  return <TableHeader className="hidden @4xl:table-header-group" {...props} />;
}

export function LineTableHead({ className, ...props }: ComponentProps<typeof TableHead>) {
  return <TableHead className={cn('px-2 whitespace-normal', className)} {...props} />;
}

export function LineTableBody(props: ComponentProps<typeof TableBody>) {
  return <TableBody className="block @4xl:table-row-group" {...props} />;
}

/** A line. Stacked it is a grid of six columns, which `LineCell`'s `col-span-*` classes divide. */
export function LineRow({ className, ...props }: ComponentProps<typeof TableRow>) {
  return <TableRow className={cn('relative grid grid-cols-6 gap-3 py-3 @4xl:static @4xl:table-row', className)} {...props} />;
}

/** A field of a line. `label` names it while the line is stacked. */
export function LineCell({
  label,
  className,
  children,
  ...props
}: ComponentProps<typeof TableCell> & Readonly<{ label?: string }>) {
  return (
    <TableCell className={cn('col-span-6 block min-w-0 p-0 whitespace-normal @4xl:table-cell @4xl:p-2', className)} {...props}>
      {label ? (
        // The field carries the same words as its accessible name.
        <span className="mb-1.5 block text-xs font-medium text-muted-foreground @4xl:hidden" aria-hidden="true">
          {label}
        </span>
      ) : null}
      {children}
    </TableCell>
  );
}

/** The remove button of a line: in the corner of a stacked line, else in the last column. */
export function LineRemoveCell({ className, ...props }: ComponentProps<typeof TableCell>) {
  return <TableCell className={cn('absolute top-1 right-0 p-0 @4xl:static @4xl:table-cell @4xl:p-2', className)} {...props} />;
}
