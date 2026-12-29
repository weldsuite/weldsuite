import {
  ChartLine,
  ChartNoAxesGantt,
  SquareActivity,
  Building,
  Mail,
  Phone,
  SquareKanban,
  StickyNote,
  Video,
  SquareCheck,
  Folder,
  FileText,
  History,
  Wallet,
} from 'lucide-react';
import type { ObjectPanelTabDescriptor } from '@/components/object-panel';

/**
 * Tab descriptors for the person panel — same shape as the customer panel,
 * but the third tab is "Companies" (affiliated companies) instead of
 * "Contacts" because the Companies + People refactor inverted the
 * relationship. Tabs other than Details + Companies render
 * `ComingSoonTab` until the cross-module rewrites land.
 */
export interface PersonTab extends ObjectPanelTabDescriptor {
  id:
    | 'overview'
    | 'activity'
    | 'companies'
    | 'emails'
    | 'calls'
    | 'deals'
    | 'notes'
    | 'meetings'
    | 'tasks'
    | 'files'
    | 'forms'
    | 'finance'
    | 'usage'
    | 'audit';
  defaultVisibleInPanel?: boolean;
  defaultVisibleInFullscreen?: boolean;
  required?: boolean;
}

/** A tab without its label: the label is the UI language's, see `t.platformShell.objectTabs`. */
export type PersonTabSpec = Omit<PersonTab, 'label'>;

export const PERSON_TABS: PersonTabSpec[] = [
  { id: 'overview', icon: ChartNoAxesGantt, required: true, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'activity', icon: SquareActivity, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'companies', icon: Building, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'emails', icon: Mail, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'calls', icon: Phone, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'deals', icon: SquareKanban, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'notes', icon: StickyNote, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'meetings', icon: Video, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'tasks', icon: SquareCheck, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'files', icon: Folder, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'forms', icon: FileText, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  // WeldBooks contact page: only where the edition has it and the member can read invoices, see `personTabs`.
  { id: 'finance', icon: Wallet, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  // The person's WeldPanel users (ADR PANEL-017): only where WeldPanel runs and profiles are readable, see `personTabs`.
  { id: 'usage', icon: ChartLine, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'audit', icon: History, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
];

/**
 * The tabs a member gets: Finance only where the edition has the WeldBooks contact page and invoices are readable,
 * Product usage only where WeldPanel's users can be shown.
 */
export function personTabs(showFinance: boolean, showUsage = false): PersonTabSpec[] {
  return PERSON_TABS.filter((tab) => (tab.id !== 'finance' || showFinance) && (tab.id !== 'usage' || showUsage));
}
