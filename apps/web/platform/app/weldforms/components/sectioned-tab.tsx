/**
 * A form tab split into sections, laid out as WeldFlow's project settings: a
 * column of sections on the left and the open one on the right. The Settings
 * and Share tabs use it. The open section is kept in the URL (`?section=`).
 */

import type { ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { cn } from '@/lib/utils';

export interface TabSection<Id extends string> {
  id: Id;
  label: string;
  description?: string;
  /** Uses the whole column, for a preview or a list; otherwise the content keeps to a readable width. */
  wide?: boolean;
}

interface SectionedTabProps<Id extends string> {
  /** The tab's name, above the sections. */
  title: string;
  sections: ReadonlyArray<TabSection<Id>>;
  /** Shown above the open section, whichever it is. */
  notice?: ReactNode;
  children: (active: Id) => ReactNode;
}

export function SectionedTab<Id extends string>({ title, sections, notice, children }: Readonly<SectionedTabProps<Id>>) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const active = sections.find((section) => section.id === search.section) ?? sections[0];
  if (!active) return null;

  const select = (id: string) =>
    void navigate({
      to: '.',
      replace: true,
      search: (prev: Record<string, unknown>): Record<string, unknown> => ({ ...prev, section: id }),
    });

  return (
    // Room for the scrollbar in short sections too, so the columns don't move when a longer one opens.
    <div className="relative flex h-full justify-center overflow-y-auto [scrollbar-gutter:stable]">
      {/* As tall as the content (at least the tab), so the section column and its divider run to the bottom. */}
      <div className="relative flex min-h-full w-full max-w-[1150px] self-start">
        <nav className="hidden border-r border-border pt-8 pb-6 md:flex md:w-60 md:shrink-0 md:pl-8" aria-label={title}>
          <div className="sticky top-8 w-full self-start">
            <h2 className="mb-4 text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h2>
            <div className="flex flex-col gap-1">
              {sections.map((section) => {
                const isActive = section.id === active.id;
                return (
                  <Button
                    key={section.id}
                    type="button"
                    variant="ghost"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => select(section.id)}
                    className={cn(
                      '-ml-3 mr-3 cursor-pointer justify-start rounded-lg border-none px-3 py-2 text-left text-sm transition-all',
                      isActive ? 'bg-accent font-medium text-foreground' : 'font-normal text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    {section.label}
                  </Button>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="min-w-0 flex-1 p-4 md:p-6 md:pl-8">
          {/* Below md the column is hidden; the sections are picked here instead. */}
          <div className="mb-6 md:hidden">
            <Select value={active.id} onValueChange={select}>
              <SelectTrigger className="w-full" aria-label={title}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sections.map((section) => (
                  <SelectItem key={section.id} value={section.id}>
                    {section.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* The notice decides by itself whether there is anything to say. */}
          <div className="mb-6 space-y-3 empty:hidden">{notice}</div>

          <div className="pb-8">
            <h2 className="text-lg font-semibold">{active.label}</h2>
            {active.description && <p className="mt-0.5 max-w-3xl text-sm text-muted-foreground">{active.description}</p>}
          </div>

          <div className={cn('space-y-5 pb-10', !active.wide && 'max-w-3xl')}>{children(active.id)}</div>
        </div>
      </div>
    </div>
  );
}
