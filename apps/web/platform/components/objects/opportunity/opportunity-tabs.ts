import {
  LayoutGrid,
  SquareActivity,
  Building,
  Users,
  Mail,
  Phone,
  StickyNote,
  Video,
  SquareCheck,
  Folder,
  History,
} from 'lucide-react';
import type { ObjectPanelTabDescriptor } from '@/components/object-panel';

/**
 * Tab descriptors for the opportunity panel — object-specific set (no chat,
 * adds linked Company + Contacts as first-class tabs since every deal has at
 * least one of each). Tabs other than Details / Activity / Company / Contacts
 * render `ComingSoonTab` until the cross-module rewrites land.
 */
export interface OpportunityTab extends ObjectPanelTabDescriptor {
  id:
    | 'overview'
    | 'activity'
    | 'company'
    | 'contacts'
    | 'emails'
    | 'calls'
    | 'notes'
    | 'meetings'
    | 'tasks'
    | 'files'
    | 'audit';
  defaultVisibleInPanel?: boolean;
  defaultVisibleInFullscreen?: boolean;
  required?: boolean;
}

/** A tab without its label: the label is the UI language's, see `t.platformShell.objectTabs`. */
export type OpportunityTabSpec = Omit<OpportunityTab, 'label'>;

export const OPPORTUNITY_TABS: OpportunityTabSpec[] = [
  { id: 'overview', icon: LayoutGrid, required: true, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'activity', icon: SquareActivity, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'company', icon: Building, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'contacts', icon: Users, defaultVisibleInFullscreen: true },
  { id: 'emails', icon: Mail, defaultVisibleInFullscreen: true },
  { id: 'calls', icon: Phone, defaultVisibleInFullscreen: true },
  { id: 'notes', icon: StickyNote, defaultVisibleInFullscreen: true },
  { id: 'meetings', icon: Video, defaultVisibleInFullscreen: true },
  { id: 'tasks', icon: SquareCheck, defaultVisibleInFullscreen: true },
  { id: 'files', icon: Folder, defaultVisibleInFullscreen: true },
  { id: 'audit', icon: History, defaultVisibleInFullscreen: true },
];
