import { memo, useMemo } from 'react';
import { CanvasMeasurer, DocLayout, DocModel, pageDisplay, type DisplayItem, type DocSnapshot } from '@weldsuite/docs-engine';
import { PaperPicture, type OfficeTemplate, type TemplateSize } from '@/components/office-home/templates';
import { useI18n } from '@/lib/i18n/provider';
import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';
import { PageContent } from './editor/view/page-content';
import { useStartDoc } from './office-app';
import { TEMPLATES, templateSnapshot } from './templates';

/** How wide a page is drawn in its tile, in pixels, with some of the tile on either side. */
const PAGE_WIDTH: Record<TemplateSize, number> = { strip: 136, page: 184 };
const PX_PER_PT = 96 / 72;

interface FirstPage {
  items: DisplayItem[];
  width: number;
  height: number;
}

/** The first page of a document, laid out as the editor lays it out; null where text can't be measured. */
function firstPage(snapshot: DocSnapshot, locale: string): FirstPage | null {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  const layout = new DocLayout(DocModel.fromSnapshot(snapshot), { measurer: new CanvasMeasurer(ctx) });
  const page = layout.update()[0];
  return page ? { items: pageDisplay(layout, page, { locale }), width: page.width, height: page.height } : null;
}

/** The top of a template's real first page, small. */
const PagePicture = memo(function PagePicture({ page, width }: Readonly<{ page: FirstPage | null; width: number }>) {
  return (
    <PaperPicture width={width}>
      {page && (
        <span
          className="absolute left-0 top-0 block origin-top-left"
          style={{ width: `${page.width}pt`, height: `${page.height}pt`, transform: `scale(${width / (page.width * PX_PER_PT)})` }}
        >
          <PageContent items={page.items} />
        </span>
      )}
    </PaperPicture>
  );
});

/** The document templates in the app's language, each with a picture of the page it makes. */
export function useDocTemplates(): OfficeTemplate[] {
  const { t, language } = useI18n();
  const strings = t.welddocs.templates;
  const { date } = usePreferredDateTime();
  const today = date(new Date());
  const start = useStartDoc();
  const made = useMemo(
    () =>
      TEMPLATES.map((template) => {
        const snapshot = templateSnapshot(strings, template, today);
        return { id: template.id, name: strings[template.id].name, snapshot, page: firstPage(snapshot, language) };
      }),
    [strings, today, language],
  );
  return made.map(({ id, name, snapshot, page }) => ({
    id,
    name,
    picture: (size) => <PagePicture page={page} width={PAGE_WIDTH[size]} />,
    onPick: () => start(name, snapshot),
  }));
}
