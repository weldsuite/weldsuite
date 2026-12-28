import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { pageDisplay, type DocLayout } from '@weldsuite/docs-engine';
import { useI18n } from '@/lib/i18n/provider';
import { useFileCopy } from '../use-file-copy';
import type { DocController } from './model/doc-controller';
import { PageContent } from './view/page-content';

/**
 * Every page, at its real size, for the browser's print dialog: rendered
 * only while printing, and the only thing visible on paper. What is live in
 * the document prints as it is now, which is read first.
 */
export function PrintView({ controller }: Readonly<{ controller: DocController }>) {
  const { t, format } = useI18n();
  const fileCopy = useFileCopy();
  const failed = format(t.welddocs.download.failed, { name: controller.options.title || t.welddocs.home.untitled });
  const [layout, setLayout] = useState<DocLayout | null>(null);

  useEffect(() => {
    let gone = false;
    const { doc } = controller;
    fileCopy(doc).then(
      (copy) => {
        if (!gone) setLayout(copy === doc ? controller.layout : controller.layoutOf(copy, false));
      },
      () => {
        if (gone) return;
        toast.error(failed);
        controller.setPrinting(false);
      },
    );
    return () => {
      gone = true;
    };
  }, [controller, failed, fileCopy]);

  return layout && <PrintPages controller={controller} layout={layout} />;
}

function PrintPages({ controller, layout }: Readonly<{ controller: DocController; layout: DocLayout }>) {
  const { language } = useI18n();
  const pages = useMemo(() => layout.update(), [layout]);
  const displays = useMemo(
    () => pages.map((p) => pageDisplay(layout, p, { title: controller.options.title, locale: language })),
    [controller, language, layout, pages],
  );
  const first = pages[0];
  const pageHeight = controller.doc.props.pageless ? 'auto' : `${first?.height ?? 0}pt`;

  useEffect(() => {
    const done = () => controller.setPrinting(false);
    window.addEventListener('afterprint', done);
    // Give the browser a frame to lay the pages out before the dialog snapshots them.
    const timer = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', done);
    };
  }, [controller]);

  if (!first) return null;
  return createPortal(
    <div className="welddocs-print" aria-hidden>
      <style>{`
        @media screen { .welddocs-print { position: fixed; left: -100000px; top: 0; } }
        @media print {
          body > *:not(.welddocs-print) { display: none !important; }
          .welddocs-print { display: block; }
          @page { size: ${first.width}pt ${pageHeight}; margin: 0; }
        }
        .welddocs-print-page { position: relative; overflow: hidden; break-after: page; page-break-after: always; }
      `}</style>
      {pages.map((p, i) => (
        <div key={i} className="welddocs-print-page" style={{ width: `${p.width}pt`, height: `${p.height}pt`, background: p.section.background ?? '#ffffff' }}>
          <PageContent items={displays[i]!} />
        </div>
      ))}
    </div>,
    document.body,
  );
}
