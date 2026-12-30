import { useMemo, useState } from 'react';
import { BUILT_IN_TEMPLATES, type BuiltInTemplate, type TemplateCategory } from '@weldsuite/board-engine';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { templatePicture } from '../templates';

/** The built-in templates, searchable and by category; the list scrolls under the search row. */
function TemplatesGallery({ onPick }: Readonly<{ onPick: (template: BuiltInTemplate) => void }>) {
  const { t, language } = useI18n();
  const tt = t.weldboard.templates;
  const [category, setCategory] = useState<TemplateCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const names = tt.names as Record<string, string>;
  const descriptions = tt.descriptions as Record<string, string>;
  const shown = useMemo(
    () =>
      BUILT_IN_TEMPLATES.filter((tpl) => (category === 'all' || tpl.category === category) && (!query || `${names[tpl.id] ?? tpl.id} ${descriptions[tpl.id] ?? ''}`.toLowerCase().includes(query.toLowerCase()))),
    [category, query, names, descriptions],
  );
  const cats: (TemplateCategory | 'all')[] = ['all', 'meetings', 'ideation', 'planning', 'strategy', 'diagramming'];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tt.search} aria-label={tt.search} className="h-8 w-full sm:w-56" />
        <div className="flex flex-wrap gap-2" role="group" aria-label={tt.category}>
          {cats.map((cat) => (
            <button
              key={cat}
              type="button"
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={cn('rounded-full border px-3 py-1 text-xs', category === cat ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}
            >
              {tt.categories[cat]}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-sm text-muted-foreground">{query ? tt.noMatches.replace('{query}', query) : tt.noneInCategory}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setQuery('');
              setCategory('all');
            }}
          >
            {t.common.actions.clearSearch}
          </Button>
        </div>
      )}
      <ul className="-mx-1 grid min-h-0 flex-1 grid-cols-2 gap-3 overflow-y-auto px-1 pb-1 sm:grid-cols-3">
        {shown.map((tpl) => (
          <li key={tpl.id}>
            <button type="button" onClick={() => onPick(tpl)} className="group flex w-full flex-col gap-1.5 text-left">
              <span className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border bg-muted/40 transition group-hover:border-primary">
                <img src={templatePicture(tpl, { t, language })} alt="" className="h-full w-full object-contain" />
              </span>
              <span className="truncate text-sm font-medium">{names[tpl.id] ?? tpl.id}</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">{descriptions[tpl.id]}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TemplatesDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (template: BuiltInTemplate) => void }) {
  const { t } = useI18n();
  const tt = t.weldboard.templates;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* A steady size while filtering; the title and search stay while the list scrolls. */}
      <DialogContent className="flex h-[min(85vh,760px)] flex-col overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{tt.insertTitle}</DialogTitle>
          <DialogDescription>{tt.description}</DialogDescription>
        </DialogHeader>
        <TemplatesGallery
          onPick={(tpl) => {
            onPick(tpl);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
