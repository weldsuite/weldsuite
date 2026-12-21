import type { OutsideEuService } from '@weldsuite/app-api-client/schemas/outside-eu-services';
import { cn } from '@/lib/utils';

const iconify = (slug: string) => `https://api.iconify.design/logos/${slug}.svg`;

/**
 * Each known service's logo, from the same sources the Integrations page uses
 * (`components/settings/integrations-section.tsx`). `invert` is for a black
 * logo on the dark theme.
 */
const LOGOS: Readonly<Record<string, { src: string; invert?: boolean; size?: string }>> = {
  telnyx: { src: 'https://icons.duckduckgo.com/ip3/telnyx.com.ico', size: 'h-6 w-6 rounded-[4px]' },
  cloudflare: { src: iconify('cloudflare-icon') },
  google: { src: iconify('google-icon'), size: 'h-5 w-5' },
  microsoft: { src: iconify('microsoft-icon'), size: 'h-5 w-5' },
  slack: { src: iconify('slack-icon'), size: 'h-5 w-5' },
  discord: { src: iconify('discord-icon') },
  hubspot: {
    src: 'https://uxwing.com/wp-content/themes/uxwing/download/brands-and-social-media/hubspot-icon.svg',
    size: 'h-[22px] w-[22px]',
  },
  attio: { src: 'https://icons.duckduckgo.com/ip3/attio.com.ico', size: 'h-6 w-6 rounded-[4px]' },
  github: { src: iconify('github-icon'), invert: true },
  gitlab: { src: iconify('gitlab-icon') },
  // The `atlassian` service is Bitbucket.
  atlassian: { src: iconify('bitbucket') },
  shopify: { src: iconify('shopify'), size: 'h-[22px] w-[22px]' },
  square: { src: 'https://icons.duckduckgo.com/ip3/squareup.com.ico', size: 'h-6 w-6 rounded-[4px]' },
  twilio: { src: iconify('twilio-icon') },
  notion: { src: iconify('notion-icon'), invert: true },
  airtable: { src: iconify('airtable') },
  asana: { src: iconify('asana-icon') },
};

/** The service's logo in the rounded square the Integrations page uses; its initial for one this build doesn't know. */
export function ServiceLogo({ service }: Readonly<{ service: Pick<OutsideEuService, 'id' | 'name'> }>) {
  const logo = LOGOS[service.id];
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[0.625rem] border border-gray-200 bg-white dark:border-border dark:bg-background"
    >
      {logo ? (
        <img
          src={logo.src}
          alt=""
          loading="lazy"
          className={cn(logo.size ?? 'h-6 w-6', logo.invert && 'dark:invert')}
        />
      ) : (
        <span className="text-sm font-semibold text-muted-foreground">{service.name.charAt(0).toUpperCase()}</span>
      )}
    </span>
  );
}
