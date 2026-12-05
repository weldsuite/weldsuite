/**
 * Label Configuration
 *
 * Defines system labels (Inbox, Starred, Sent, etc.) and provides utilities
 * for unified label-based routing. Both system and user labels use the same
 * route structure: /mail/[accountId]/[labelSlug]
 */

import { getTranslations } from '@weldsuite/i18n';

export type SystemLabelSlug =
  | 'inbox'
  | 'promotions'
  | 'sent'
  | 'drafts'
  | 'starred'
  | 'important'
  | 'all'
  | 'archive'
  | 'spam'
  | 'trash'
  | 'scheduled'
  | 'snoozed';

export type FilterType = 'label' | 'virtual';

export interface SystemLabelConfig {
  slug: SystemLabelSlug;
  /** The UPPERCASE label stored in the JSONB labels array */
  systemLabel: string;
  /** Translated at read time, so it follows the UI language. */
  readonly displayName: string;
  icon: string;
  filterType: FilterType;
  /** Whether this label appears in the main mailbox list */
  isMainMailbox: boolean;
  /** Whether this label appears in the "More" section */
  isSecondary: boolean;
}

export const SYSTEM_LABELS: Record<SystemLabelSlug, SystemLabelConfig> = {
  inbox: {
    slug: 'inbox',
    systemLabel: 'INBOX',
    get displayName() {
      return getTranslations('mail').sidebar.inbox;
    },
    icon: 'Inbox',
    filterType: 'label',
    isMainMailbox: true,
    isSecondary: false,
  },
  promotions: {
    slug: 'promotions',
    systemLabel: 'PROMOTIONS',
    get displayName() {
      return getTranslations('mail').sidebar.promotions;
    },
    icon: 'Tag',
    filterType: 'label',
    isMainMailbox: true,
    isSecondary: false,
  },
  starred: {
    slug: 'starred',
    systemLabel: 'STARRED',
    get displayName() {
      return getTranslations('mail').sidebar.starred;
    },
    icon: 'Star',
    filterType: 'label',
    isMainMailbox: true,
    isSecondary: false,
  },
  sent: {
    slug: 'sent',
    systemLabel: 'SENT',
    get displayName() {
      return getTranslations('mail').sidebar.sent;
    },
    icon: 'Send',
    filterType: 'label',
    isMainMailbox: true,
    isSecondary: false,
  },
  drafts: {
    slug: 'drafts',
    systemLabel: 'DRAFTS',
    get displayName() {
      return getTranslations('mail').sidebar.drafts;
    },
    icon: 'FileText',
    filterType: 'label',
    isMainMailbox: true,
    isSecondary: false,
  },
  scheduled: {
    slug: 'scheduled',
    systemLabel: 'SCHEDULED',
    get displayName() {
      return getTranslations('mail').sidebar.scheduled;
    },
    icon: 'Clock',
    filterType: 'label',
    isMainMailbox: false,
    isSecondary: true,
  },
  snoozed: {
    slug: 'snoozed',
    systemLabel: 'SNOOZED',
    get displayName() {
      return getTranslations('mail').sidebar.snoozed;
    },
    icon: 'Clock',
    filterType: 'label',
    isMainMailbox: false,
    isSecondary: true,
  },
  important: {
    slug: 'important',
    systemLabel: 'IMPORTANT',
    get displayName() {
      return getTranslations('mail').sidebar.important;
    },
    icon: 'AlertCircle',
    filterType: 'label',
    isMainMailbox: false,
    isSecondary: true,
  },
  all: {
    slug: 'all',
    systemLabel: 'ALL',
    get displayName() {
      return getTranslations('mail').sidebar.allMail;
    },
    icon: 'Mail',
    filterType: 'virtual',
    isMainMailbox: false,
    isSecondary: true,
  },
  archive: {
    slug: 'archive',
    systemLabel: 'ARCHIVE',
    get displayName() {
      return getTranslations('mail').sidebar.archive;
    },
    icon: 'Archive',
    filterType: 'label',
    isMainMailbox: false,
    isSecondary: true,
  },
  spam: {
    slug: 'spam',
    systemLabel: 'SPAM',
    get displayName() {
      return getTranslations('mail').sidebar.spam;
    },
    icon: 'AlertCircle',
    filterType: 'label',
    isMainMailbox: false,
    isSecondary: true,
  },
  trash: {
    slug: 'trash',
    systemLabel: 'TRASH',
    get displayName() {
      return getTranslations('mail').sidebar.trash;
    },
    icon: 'Trash2',
    filterType: 'label',
    isMainMailbox: false,
    isSecondary: true,
  },
};

/**
 * Check if a slug is a system label
 */
export function isSystemLabel(slug: string): slug is SystemLabelSlug {
  return slug in SYSTEM_LABELS;
}

/**
 * Get system label configuration by slug
 */
export function getSystemLabelConfig(slug: string): SystemLabelConfig | null {
  if (isSystemLabel(slug)) {
    return SYSTEM_LABELS[slug];
  }
  return null;
}

/**
 * Get main mailbox labels (shown by default in sidebar)
 */
export function getMainMailboxLabels(): SystemLabelConfig[] {
  return Object.values(SYSTEM_LABELS).filter((l) => l.isMainMailbox);
}

/**
 * Get secondary labels (shown in "More" section)
 */
export function getSecondaryLabels(): SystemLabelConfig[] {
  return Object.values(SYSTEM_LABELS).filter((l) => l.isSecondary);
}

/**
 * Get display name for a label slug (system or user label)
 */
export function getLabelDisplayName(slug: string): string {
  const config = getSystemLabelConfig(slug);
  if (config) {
    return config.displayName;
  }
  // For user labels, return the slug with first letter capitalized
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}
