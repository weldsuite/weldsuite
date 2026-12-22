import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { NUMBER_PORTING_OFFERED } from '@/lib/telephony/porting';
import { PortNumberWizard } from './wizard';

export default function PortNumberPage() {
  return NUMBER_PORTING_OFFERED ? <PortNumberWizard /> : <EditionUnavailablePage />;
}
