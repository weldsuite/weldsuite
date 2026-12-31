import { OfficeTemplatesPage } from '@/components/office-home/templates';
import { docsOffice } from './office-app';
import { useDocTemplates } from './use-doc-templates';

export default function WeldDocsTemplates() {
  return <OfficeTemplatesPage app={docsOffice} sections={[{ templates: useDocTemplates() }]} tall />;
}
