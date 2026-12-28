import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Images, Upload } from 'lucide-react';
import type { PhotoFilter } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { usePhotoMonths } from '@/hooks/queries/use-photo-queries';
import { useI18n } from '@/lib/i18n/provider';
import { PageBar } from './components/page-bar';
import { PhotoBrowser } from './components/photo-browser';
import { monthLabel } from './lib/photo-dates';
import { usePhotoSearch } from './lib/use-photo-search';
import { usePhotoUpload } from './upload-context';

const NEWEST = 'newest';

/** Jumps to a month. */
function MonthSelect({ filter, month, onChange }: Readonly<{ filter: PhotoFilter; month?: string; onChange: (month?: string) => void }>) {
  const { t } = useI18n();
  const { data: months = [] } = usePhotoMonths(filter);
  // One month needs no jumping; a month in the address that holds nothing is still named.
  if (months.length < 2 && !month) return null;
  const listed = month && !months.some((item) => item.month === month) ? [{ month, count: 0 }, ...months] : months;
  return (
    <Select value={month ?? NEWEST} onValueChange={(value) => onChange(value === NEWEST ? undefined : value)}>
      <SelectTrigger size="sm" className="w-auto" aria-label={t.weldphotos.toolbar.month}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NEWEST}>{t.weldphotos.toolbar.newest}</SelectItem>
        {listed.map((item) => (
          <SelectItem key={item.month} value={item.month}>
            {monthLabel(item.month)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The search field: what is typed shows at once, the address and the photos follow. */
function PhotoSearchField({ value, onChange }: Readonly<{ value?: string; onChange: (value?: string) => void }>) {
  const { t } = useI18n();
  const [text, setText] = useState(value ?? '');
  // The search this field put in the address itself.
  const sent = useRef(value);
  useEffect(() => {
    if (value === sent.current) return;
    // The address changed elsewhere (the menu, Back): show what it says.
    sent.current = value;
    setText(value ?? '');
  }, [value]);
  useEffect(() => {
    const next = text.trim() || undefined;
    if (next === value) return;
    const timer = setTimeout(() => {
      sent.current = next;
      onChange(next);
    }, 300);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return <SearchInput type="search" value={text} onChange={(event) => setText(event.target.value)} placeholder={t.weldphotos.toolbar.search} aria-label={t.weldphotos.toolbar.search} className="w-48 max-md:w-full" />;
}

/** Every photo of the person's own, or only their favourites. */
export default function PhotosPage({ view = 'library' }: Readonly<{ view?: 'library' | 'favorites' }>) {
  const { t } = useI18n();
  const texts = t.weldphotos;
  const { search, set } = usePhotoSearch();
  const { canUpload, choose } = usePhotoUpload();
  const favorites = view === 'favorites';
  const filter = useMemo(() => ({ view, kind: search.kind, q: search.q }), [view, search.kind, search.q]);
  const shown = useDeferredValue(filter);
  const onSearch = useCallback((q?: string) => set({ q, month: undefined }), [set]);

  const upload = canUpload && !favorites && (
    <Button size="sm" onClick={() => choose()}>
      <Upload />
      {texts.upload.button}
    </Button>
  );
  const filtered = !!search.q || !!search.kind;
  const emptyPage = favorites
    ? { icon: Heart, ...texts.empty.favorites }
    : { icon: Images, ...texts.empty.library, action: upload };

  return (
    <PhotoBrowser
      filter={shown}
      month={search.month}
      bar={
        <PageBar title={favorites ? t.navigation.moduleSidebar.weldphotos.favorites : t.navigation.moduleSidebar.weldphotos.photos}>
          {/* On a phone the title and the upload button share the first line. */}
          <div className="flex flex-wrap items-center gap-2 max-md:order-1 max-md:w-full">
            <PhotoSearchField value={search.q} onChange={onSearch} />
            <SegmentedControl
              ariaLabel={texts.toolbar.kind}
              value={search.kind ?? 'all'}
              onChange={(kind) => set({ kind: kind === 'all' ? undefined : kind, month: undefined })}
              options={[
                { value: 'all', label: texts.toolbar.all },
                { value: 'photo', label: texts.toolbar.photos },
                { value: 'video', label: texts.toolbar.videos },
              ]}
            />
            <MonthSelect filter={shown} month={search.month} onChange={(month) => set({ month })} />
          </div>
          {upload}
        </PageBar>
      }
      empty={filtered ? { icon: Images, ...texts.empty.search } : emptyPage}
    />
  );
}
