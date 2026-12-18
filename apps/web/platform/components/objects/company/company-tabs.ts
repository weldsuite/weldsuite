import {
  ChartLine,
  ChartNoAxesGantt,
  SquareActivity,
  User,
  Mail,
  Phone,
  SquareKanban,
  StickyNote,
  Video,
  SquareCheck,
  Folder,
  History,
  Store,
  Wallet,
} from 'lucide-react';
import type { ObjectPanelTabDescriptor } from '@/components/object-panel';

/**
 * Tab descriptors for the company panel — same set + ordering as the
 * legacy customer panel so the two feel identical, with a single difference:
 * the Contacts tab is labelled "People" because the Companies + People
 * refactor renamed the entity. Tabs other than Details + Contacts/People
 * render `ComingSoonTab` until the cross-module Phase 9 rewrites land.
 */
export interface CompanyTab extends ObjectPanelTabDescriptor {
  id:
    | 'overview'
    | 'activity'
    | 'people'
    | 'emails'
    | 'calls'
    | 'deals'
    | 'notes'
    | 'meetings'
    | 'tasks'
    | 'files'
    | 'audit'
    | 'buyers'
    | 'finance'
    | 'usage';
  defaultVisibleInPanel?: boolean;
  defaultVisibleInFullscreen?: boolean;
  required?: boolean;
}

/** A tab without its label: the label is the UI language's, see `t.platformShell.objectTabs`. */
export type CompanyTabSpec = Omit<CompanyTab, 'label'>;

export const COMPANY_TABS: CompanyTabSpec[] = [
  { id: 'overview', icon: ChartNoAxesGantt, required: true, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'activity', icon: SquareActivity, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'people', icon: User, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'emails', icon: Mail, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'calls', icon: Phone, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'deals', icon: SquareKanban, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'notes', icon: StickyNote, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'meetings', icon: Video, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'tasks', icon: SquareCheck, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'files', icon: Folder, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  // WeldBooks contact page: only where the edition has it and the member can read invoices, see `companyTabs`.
  { id: 'finance', icon: Wallet, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  // WeldPanel groups of the company (ADR PANEL-017): only where WeldPanel runs and profiles are readable, see `companyTabs`.
  { id: 'usage', icon: ChartLine, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'audit', icon: History, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  // WeldCommerce (phase 6): only where WeldCommerce is offered and the member can read companies, see `companyTabs`.
  { id: 'buyers', icon: Store, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
];

/**
 * The tabs a member gets: Buyers only where WeldCommerce is offered (edition) and companies are readable, Finance
 * only where the edition has the WeldBooks contact page and invoices are readable, Product usage only where
 * WeldPanel's groups can be shown.
 */
export function companyTabs(showBuyers: boolean, showFinance = false, showUsage = false): CompanyTabSpec[] {
  return COMPANY_TABS.filter(
    (tab) => (tab.id !== 'buyers' || showBuyers) && (tab.id !== 'finance' || showFinance) && (tab.id !== 'usage' || showUsage),
  );
}

/** Whether the Product usage tab applies: WeldPanel installed, analytics in the edition, profiles readable. */
export function canShowUsage(panelInstalled: boolean, analyticsOffered: boolean, canReadProfiles: boolean): boolean {
  return panelInstalled && analyticsOffered && canReadProfiles;
}

/** Whether the Finance tab applies, from the edition and the member's permission to read invoices. */
export function canShowFinance(contactPageOffered: boolean, canReadInvoices: boolean): boolean {
  return contactPageOffered && canReadInvoices;
}

/** Whether the Buyers tab applies, from the edition and the member's permission to read companies. */
export function canShowBuyers(commerceOffered: boolean, canReadCompanies: boolean): boolean {
  return commerceOffered && canReadCompanies;
}
