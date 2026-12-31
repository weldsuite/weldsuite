import { TEMPLATE_CATEGORIES } from '@weldsuite/app-api-client/schemas/boards';
import { OfficeTemplatesPage, type TemplateSection } from '@/components/office-home/templates';
import { useI18n } from '@/lib/i18n/provider';
import { boardsOffice } from './office-app';
import { useBoardTemplates, useSavedTemplates } from './use-board-templates';

/** WeldBoard's templates, after the boards the team saved as templates when there are any. */
export default function WeldBoardTemplates() {
  const tt = useI18n().t.weldboard.templates;
  const builtIn = useBoardTemplates();
  const saved = useSavedTemplates();
  const sections: TemplateSection[] = saved.length
    ? [
        { title: tt.workspace, templates: saved },
        { title: tt.builtIn, templates: builtIn },
      ]
    : [{ templates: builtIn }];
  const inUse = new Set([...saved, ...builtIn].map(({ category }) => category));
  const options = TEMPLATE_CATEGORIES.filter((category) => inUse.has(category)).map((value) => ({ value, label: tt.categories[value] }));
  return <OfficeTemplatesPage app={boardsOffice} sections={sections} categories={{ label: tt.category, options }} />;
}
