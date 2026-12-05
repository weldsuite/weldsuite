import type { LucideIcon } from 'lucide-react';
import { en } from '@weldsuite/i18n/locales/en';
import { getTranslations } from '@/lib/i18n';
import {
  MessageSquare,
  Mail,
  Phone,
  Globe,
  Send,
  MessageCircle,
  Users,
} from 'lucide-react';

type HelpdeskProviderType = 'oauth2' | 'token' | 'wizard';

export type HelpdeskProviderId =
  | 'discord'
  | 'slack'
  | 'teams'
  | 'facebook'
  | 'instagram'
  | 'twitter'
  | 'whatsapp'
  | 'telegram'
  | 'gmail'
  | 'outlook'
  | 'imap';

interface HelpdeskProviderBase {
  id: HelpdeskProviderId;
  name: string;
  type: HelpdeskProviderType;
  icon: LucideIcon;
  color: string;
  // OAuth2 configuration
  scopes?: string[];
  authorizationUrl?: string;
  tokenUrl?: string;
  // Environment variable names for credentials
  clientIdEnvVar?: string;
  clientSecretEnvVar?: string;
  // Documentation
  docsUrl?: string;
}

export interface HelpdeskProviderConfig extends HelpdeskProviderBase {
  description: string;
  features: string[];
  // Setup steps shown to user
  setupSteps: string[];
}

type HelpdeskProviderText = Pick<HelpdeskProviderConfig, 'description' | 'features' | 'setupSteps'>;

/** The provider's description, features and setup steps in the active language. */
function providerText(id: HelpdeskProviderId): HelpdeskProviderText {
  // A partial locale may lack the namespace: fall back to English.
  const texts = getTranslations('settings')?.helpdeskProviders ?? en.settings.helpdeskProviders;
  const text: HelpdeskProviderText = texts[id];
  return { description: text.description, features: [...text.features], setupSteps: [...text.setupSteps] };
}

/** Everything about a provider that is not text a person reads. */
const PROVIDER_BASE: Record<HelpdeskProviderId, HelpdeskProviderBase> = {
  discord: {
    id: 'discord',
    name: 'Discord',
    type: 'oauth2',
    icon: MessageCircle,
    color: '#5865F2',
    // identify: get user info, bot: add bot to guild, guilds: see user's guilds
    scopes: ['identify', 'bot', 'guilds'],
    authorizationUrl: 'https://discord.com/api/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    clientIdEnvVar: 'DISCORD_CLIENT_ID',
    clientSecretEnvVar: 'DISCORD_CLIENT_SECRET',
    docsUrl: 'https://discord.com/developers/docs',
  },
  slack: {
    id: 'slack',
    name: 'Slack',
    type: 'oauth2',
    icon: MessageSquare,
    color: '#4A154B',
    scopes: [
      'channels:history',
      'channels:read',
      'chat:write',
      'im:history',
      'im:read',
      'im:write',
      'users:read',
    ],
    authorizationUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    clientIdEnvVar: 'SLACK_CLIENT_ID',
    clientSecretEnvVar: 'SLACK_CLIENT_SECRET',
    docsUrl: 'https://api.slack.com/docs',
  },
  teams: {
    id: 'teams',
    name: 'Microsoft Teams',
    type: 'oauth2',
    icon: Users,
    color: '#6264A7',
    scopes: [
      'https://graph.microsoft.com/ChannelMessage.Read.All',
      'https://graph.microsoft.com/ChannelMessage.Send',
      'https://graph.microsoft.com/Chat.ReadWrite',
      'https://graph.microsoft.com/User.Read',
    ],
    authorizationUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    clientIdEnvVar: 'AZURE_AD_CLIENT_ID',
    clientSecretEnvVar: 'AZURE_AD_CLIENT_SECRET',
    docsUrl: 'https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview',
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook Messenger',
    type: 'oauth2',
    icon: MessageSquare,
    color: '#1877F2',
    scopes: [
      'pages_messaging',
      'pages_read_engagement',
      'pages_manage_metadata',
      'public_profile',
    ],
    authorizationUrl: 'https://www.facebook.com/v18.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v18.0/oauth/access_token',
    clientIdEnvVar: 'FACEBOOK_APP_ID',
    clientSecretEnvVar: 'FACEBOOK_APP_SECRET',
    docsUrl: 'https://developers.facebook.com/docs/messenger-platform',
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    type: 'oauth2',
    icon: Globe,
    color: '#E4405F',
    scopes: [
      'instagram_basic',
      'instagram_manage_messages',
      'pages_messaging',
    ],
    authorizationUrl: 'https://www.facebook.com/v18.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v18.0/oauth/access_token',
    clientIdEnvVar: 'FACEBOOK_APP_ID',
    clientSecretEnvVar: 'FACEBOOK_APP_SECRET',
    docsUrl: 'https://developers.facebook.com/docs/instagram-api',
  },
  twitter: {
    id: 'twitter',
    name: 'Twitter / X',
    type: 'oauth2',
    icon: Globe,
    color: '#1DA1F2',
    scopes: [
      'tweet.read',
      'tweet.write',
      'users.read',
      'dm.read',
      'dm.write',
    ],
    authorizationUrl: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    clientIdEnvVar: 'TWITTER_CLIENT_ID',
    clientSecretEnvVar: 'TWITTER_CLIENT_SECRET',
    docsUrl: 'https://developer.twitter.com/en/docs',
  },
  whatsapp: {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    type: 'oauth2',
    icon: Phone,
    color: '#25D366',
    scopes: [
      'whatsapp_business_messaging',
      'whatsapp_business_management',
    ],
    authorizationUrl: 'https://www.facebook.com/v18.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v18.0/oauth/access_token',
    clientIdEnvVar: 'FACEBOOK_APP_ID',
    clientSecretEnvVar: 'FACEBOOK_APP_SECRET',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp',
  },
  telegram: {
    id: 'telegram',
    name: 'Telegram',
    type: 'token',
    icon: Send,
    color: '#0088CC',
    docsUrl: 'https://core.telegram.org/bots',
  },
  gmail: {
    id: 'gmail',
    name: 'Gmail',
    type: 'oauth2',
    icon: Mail,
    color: '#EA4335',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify',
    ],
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    clientIdEnvVar: 'GOOGLE_CLIENT_ID',
    clientSecretEnvVar: 'GOOGLE_CLIENT_SECRET',
    docsUrl: 'https://developers.google.com/gmail/api',
  },
  outlook: {
    id: 'outlook',
    name: 'Outlook',
    type: 'oauth2',
    icon: Mail,
    color: '#0078D4',
    scopes: [
      'https://graph.microsoft.com/Mail.Read',
      'https://graph.microsoft.com/Mail.Send',
      'https://graph.microsoft.com/User.Read',
    ],
    authorizationUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    clientIdEnvVar: 'AZURE_AD_CLIENT_ID',
    clientSecretEnvVar: 'AZURE_AD_CLIENT_SECRET',
    docsUrl: 'https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview',
  },
  imap: {
    id: 'imap',
    name: 'Email (IMAP)',
    type: 'wizard',
    icon: Mail,
    color: '#6B7280',
    docsUrl: 'https://support.google.com/mail/answer/7126229',
  },
};

/**
 * Helpdesk channel integration provider configurations.
 * Used for OAuth flows and integration setup UI. The text fields resolve when
 * they are read, so they follow the language at render time.
 */
export const HELPDESK_PROVIDERS = Object.fromEntries(
  (Object.keys(PROVIDER_BASE) as HelpdeskProviderId[]).map((id) => [
    id,
    Object.defineProperties({ ...PROVIDER_BASE[id] }, {
      description: { enumerable: true, get: () => providerText(id).description },
      features: { enumerable: true, get: () => providerText(id).features },
      setupSteps: { enumerable: true, get: () => providerText(id).setupSteps },
    }),
  ]),
) as Record<HelpdeskProviderId, HelpdeskProviderConfig>;
