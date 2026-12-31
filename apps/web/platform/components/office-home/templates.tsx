import { useMemo, useState, type ReactNode } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { FilterPills, type ActiveFilter } from '@/components/entity-list';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { OfficeApp, OfficeAppFile } from './office-app';

/** The two places a template is shown: the start strip, and larger on the Templates page. */
export type TemplateSize = 'strip' | 'page';

export interface OfficeTemplate {
  id: string;
  name: string;
  /** More words the search finds it by. */
  keywords?: string;
  category?: string;
  /** What fills its tile: a picture of the file it makes. */
  picture: (size: TemplateSize) => ReactNode;
  /** Makes a file of it, and opens that. */
  onPick: () => void;
}

/** A picture of a sheet of paper in a tile, with some of the tile on either side of it and its bottom cut off. */
export function PaperPicture({ width, children }: Readonly<{ width: string | number; children: ReactNode }>) {
  return (
    <span className="absolute left-1/2 top-3 block h-full -translate-x-1/2 overflow-hidden rounded-t-sm bg-white shadow-sm ring-1 ring-black/10" style={{ width }}>
      {children}
    </span>
  );
}

/** One template. The picture's text is not read out, nor found by the browser's search (`inert`). */
function TemplateCard({ template, size, tall, disabled, className }: Readonly<{ template: OfficeTemplate; size: TemplateSize; tall?: boolean; disabled?: boolean; className: string }>) {
  return (
    <button type="button" disabled={disabled} onClick={template.onPick} className={cn('group flex flex-col items-stretch gap-1.5 text-left', className)}>
      <span
        className={cn('relative block w-full overflow-hidden rounded-lg border bg-background transition group-enabled:group-hover:border-primary', tall ? 'h-60' : 'aspect-[4/3]')}
        aria-hidden
        inert
      >
        {template.picture(size)}
      </span>
      <span className="truncate text-sm font-medium">{template.name}</span>
    </button>
  );
}

/** The template cards in the start strip, after the blank file and the import. */
export function TemplateStripCards({ templates }: Readonly<{ templates: OfficeTemplate[] }>) {
  return templates.map((template) => <TemplateCard key={template.id} template={template} size="strip" className="w-44 shrink-0" />);
}

export interface TemplateSection {
  /** Over its cards; without one they have no heading. */
  title?: string;
  templates: OfficeTemplate[];
}

/** An app's Templates page: every template at a size you can read, to start a file from. */
export function OfficeTemplatesPage<T extends OfficeAppFile>({
  app,
  sections,
  categories,
  tall = false,
}: Readonly<{
  app: OfficeApp<T>;
  sections: TemplateSection[];
  /** What the templates can be filtered by, when there are kinds of them. */
  categories?: { label: string; options: { value: string; label: string }[] };
  /** Tiles higher than wide, for pages. */
  tall?: boolean;
}>) {
  const { t, language } = useI18n();
  const texts = app.useTexts();
  const canCreate = useCan(`${app.resource}:create`);
  const createBlank = app.useCreateBlank();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ActiveFilter[]>([]);

  const query = search.trim().toLocaleLowerCase(language);
  const shown = useMemo(() => {
    const fits = ({ name, keywords = '', category }: OfficeTemplate) =>
      `${name} ${keywords}`.toLocaleLowerCase(language).includes(query) && filters.every(({ value }) => !value || value === category);
    return sections.map((section) => ({ ...section, templates: section.templates.filter(fits) })).filter((section) => section.templates.length > 0);
  }, [sections, query, filters, language]);

  return (
    <div className="flex w-full flex-col">
      <ListToolbar
        filterSlot={
          categories && (
            <FilterPills
              filters={filters}
              filterConfigs={[{ field: 'category', label: categories.label, operators: ['is'], options: categories.options }]}
              maxFilters={1}
              onFiltersChange={setFilters}
            />
          )
        }
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t.common.officeFiles.searchTemplates}
        createButton={canCreate ? { label: texts.create, onClick: createBlank } : undefined}
      />
      {shown.length === 0 && <p className="px-4 py-16 text-center text-sm text-muted-foreground">{t.common.officeFiles.noTemplates}</p>}
      {shown.map(({ title, templates }, i) => (
        <section key={title ?? i} aria-label={title} className="flex flex-col gap-3 p-4">
          {title && <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,100%),1fr))] gap-x-4 gap-y-6">
            {/* Without the right to make files they are only to look at. */}
            {templates.map((template) => (
              <TemplateCard key={template.id} template={template} size="page" tall={tall} disabled={!canCreate} className="min-w-0" />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
