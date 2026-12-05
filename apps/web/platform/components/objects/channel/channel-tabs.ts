import { Users, MessagesSquare, Paperclip, Bookmark } from 'lucide-react';
import type { ObjectPanelTabDescriptor } from '@/components/object-panel';

export interface ChannelTab extends ObjectPanelTabDescriptor {
  id: 'people' | 'threads' | 'attachments' | 'bookmarks';
  defaultVisibleInPanel?: boolean;
  defaultVisibleInFullscreen?: boolean;
  required?: boolean;
}

/** A tab without its label: the label is the UI language's, see `t.platformShell.objectTabs`. */
export type ChannelTabSpec = Omit<ChannelTab, 'label'>;

export const CHANNEL_TABS: ChannelTabSpec[] = [
  { id: 'people', icon: Users, required: true, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'threads', icon: MessagesSquare, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'attachments', icon: Paperclip, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
  { id: 'bookmarks', icon: Bookmark, defaultVisibleInPanel: true, defaultVisibleInFullscreen: true },
];
