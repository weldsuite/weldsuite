import { OfficeTemplatesPage } from '@/components/office-home/templates';
import { sheetsOffice } from './office-app';
import { useSheetTemplates } from './use-sheet-templates';

export default function WeldSheetsTemplates() {
  return <OfficeTemplatesPage app={sheetsOffice} sections={[{ templates: useSheetTemplates() }]} />;
}
