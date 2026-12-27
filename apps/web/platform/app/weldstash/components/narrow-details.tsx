/**
 * The second line under a record's name in a narrow WeldStash list: what the
 * columns hidden there would have said. It goes with columns that appear from
 * a list width of 768px on, so it needs an ancestor with `@container/list`
 * (`PanelEntityList` has one; a `ListTable` is wrapped in it).
 *
 * The columns name their breakpoints in px: `@3xl` and the like are in rem,
 * which is 14px here, while the column widths they must leave room for are px.
 */

/** `label: value`, or nothing when there is no value. */
export function labelled(label: string, value: string | number | null | undefined): string | null {
  return value === null || value === undefined || value === '' ? null : `${label}: ${value}`;
}

export function NarrowDetails({ items }: Readonly<{ items: readonly (string | null | undefined)[] }>) {
  const text = items.filter(Boolean).join(' · ');
  if (!text) return null;
  return (
    <span className="line-clamp-2 text-xs font-normal break-words text-muted-foreground @[768px]/list:hidden">{text}</span>
  );
}
