
import * as React from "react"
import { useRouter } from '@/lib/router'
import { useI18n } from '@/lib/i18n/provider'
import type { TranslationNamespaces } from '@/lib/i18n'
import { ChevronRight, Factory } from "lucide-react"
import { PageLoader } from "@weldsuite/ui/components/page-loader"
import { Button } from "@weldsuite/ui/components/button"
import { Badge } from "@weldsuite/ui/components/badge"
import { cn } from "@/lib/utils"
import { useIntegrationConnections } from '@/hooks/queries/use-integration-queries'
import { useChannelIntegrations } from '@/hooks/queries/use-helpdesk-integration-queries'
import { useGithubConnection } from '@/hooks/queries/use-github-queries'
import { useConnectorCatalog } from '@/hooks/queries/use-connector-queries'
import { useWorkflowIntegrations } from '@/hooks/queries/use-workflow-integration-queries'
import { LISTED_WORKFLOW_PROVIDERS, liveConnection, workflowProviderIconUrl } from '@/app/settings/integrations/workflow/providers'
import { isRouteOffered } from '@/lib/edition-routes'
import { EmptyState } from "@weldsuite/ui/components/empty-state"
import { OutsideEuBadge, OutsideEuNotice } from '@/components/outside-eu/outside-eu-notice'

type IntegrationListStrings = TranslationNamespaces['settings']['integrations']['list']

interface Integration {
  id: string
  name: string
  description: string
  category: string
  icon: React.ReactNode
  connected: boolean
  configurable: boolean
  href?: string
}

function BrandLogo({ slug, alt, className = 'h-6 w-6' }: Readonly<{ slug: string; alt: string; className?: string }>) {
  return (
    <img
      src={`https://api.iconify.design/logos:${slug}.svg`}
      alt={alt}
      className={className}
      loading="lazy"
    />
  )
}

const integrationDefinitions: (Omit<Integration, 'connected' | 'description'> & {
  descriptionKey: keyof IntegrationListStrings['descriptions']
})[] = [
  {
    id: 'attio',
    name: 'Attio',
    descriptionKey: 'attio',
    category: 'CRM',
    icon: (
      <img
        src="https://icons.duckduckgo.com/ip3/attio.com.ico"
        // i18n-ignore: brand name
        alt="Attio"
        className="h-6 w-6 rounded-[4px]"
        loading="lazy"
      />
    ),
    configurable: true,
  },
  {
    id: 'salesforce',
    name: 'Salesforce',
    descriptionKey: 'salesforce',
    category: 'CRM',
    // i18n-ignore: brand name
    icon: <BrandLogo slug="salesforce" alt="Salesforce" />,
    configurable: true,
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    descriptionKey: 'hubspot',
    category: 'CRM',
    icon: (
      <img
        src="https://uxwing.com/wp-content/themes/uxwing/download/brands-and-social-media/hubspot-icon.svg"
        // i18n-ignore: brand name
        alt="HubSpot"
        className="h-[22px] w-[22px]"
        loading="lazy"
      />
    ),
    configurable: true,
  },
  {
    id: 'discord',
    name: 'Discord',
    descriptionKey: 'discord',
    category: 'Support',
    icon: (
      <img
        src="https://www.svgrepo.com/show/349338/discord.svg"
        // i18n-ignore: brand name
        alt="Discord"
        className="h-[26px] w-[26px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/discord',
  },
  {
    id: 'slack',
    name: 'Slack',
    descriptionKey: 'slack',
    category: 'Communication',
    icon: (
      <img
        src="https://upload.wikimedia.org/wikipedia/commons/d/d5/Slack_icon_2019.svg"
        alt="Slack"
        className="h-[20px] w-[20px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/slack',
  },
  {
    id: 'mcp_servers',
    name: 'MCP Servers',
    descriptionKey: 'mcpServers',
    category: 'AI',
    icon: (
      <img
        src="https://upload.wikimedia.org/wikipedia/commons/f/fe/Model_Context_Protocol_logo.svg"
        // i18n-ignore: brand name
        alt="MCP Servers"
        className="h-[21px] w-[21px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/mcp-servers',
  },
  {
    id: 'google_calendar',
    name: 'Google Calendar',
    descriptionKey: 'googleCalendar',
    category: 'Calendar',
    // i18n-ignore: brand name
    icon: <BrandLogo slug="google-calendar" alt="Google Calendar" className="h-5 w-5" />,
    configurable: true,
    href: '/settings/integrations/google-calendar',
  },
  {
    id: 'github',
    name: 'GitHub',
    descriptionKey: 'github',
    category: 'Developer Tools',
    icon: (
      <img
        src="https://upload.wikimedia.org/wikipedia/commons/9/91/Octicons-mark-github.svg"
        alt="GitHub"
        className="h-6 w-6"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/github',
  },
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    descriptionKey: 'woocommerce',
    category: 'E-Commerce',
    icon: <BrandLogo slug="woocommerce" alt="WooCommerce" />,
    configurable: true,
    href: '/settings/integrations/woocommerce',
  },
  {
    id: 'shopify',
    name: 'Shopify',
    descriptionKey: 'shopify',
    category: 'E-Commerce',
    icon: <BrandLogo slug="shopify" alt="Shopify" />,
    configurable: true,
    href: '/settings/integrations/shopify',
  },
  {
    id: 'moneybird',
    name: 'Moneybird',
    descriptionKey: 'moneybird',
    category: 'Accounting',
    icon: (
      <img
        src="https://icons.duckduckgo.com/ip3/moneybird.com.ico"
        // i18n-ignore: brand name
        alt="Moneybird"
        className="h-6 w-6 rounded-[4px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/moneybird',
  },
  {
    id: 'picqer',
    name: 'Picqer',
    descriptionKey: 'picqer',
    category: 'Warehouse',
    icon: (
      <img
        src="https://icons.duckduckgo.com/ip3/picqer.com.ico"
        // i18n-ignore: brand name
        alt="Picqer"
        className="h-6 w-6 rounded-[4px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/picqer',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    descriptionKey: 'stripe',
    category: 'Accounting',
    icon: (
      <img
        src="https://icons.duckduckgo.com/ip3/stripe.com.ico"
        alt="Stripe"
        className="h-6 w-6 rounded-[4px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: '/settings/integrations/stripe',
  },
  {
    id: 'odoo',
    name: 'Odoo',
    descriptionKey: 'odoo',
    category: 'ERP',
    icon: <Factory className="h-5 w-5 text-muted-foreground" aria-hidden="true" />,
    configurable: true,
    href: '/settings/integrations/odoo',
  },
  // The providers only workflow steps use; Slack, Google Calendar and GitHub
  // are listed above with the page their other uses share.
  ...LISTED_WORKFLOW_PROVIDERS.filter((provider) => !provider.ownPage).map((provider) => ({
    id: provider.type,
    name: provider.name,
    descriptionKey: provider.descriptionKey,
    category: provider.category,
    icon: (
      <img
        src={workflowProviderIconUrl(provider)}
        alt={provider.name}
        className="h-6 w-6 rounded-[4px]"
        loading="lazy"
      />
    ),
    configurable: true,
    href: `/settings/integrations/${provider.slug}`,
  })),
]

/** Connectors the backend may leave out of its catalog on this edition (Odoo runs only on the Kubernetes editions). */
const EDITION_CONNECTORS = new Set(['odoo'])
const CONNECTOR_IDS = new Set(['woocommerce', 'shopify', 'moneybird', 'stripe', 'picqer', 'odoo'])

const CATEGORY_ORDER = ['CRM', 'E-Commerce', 'Warehouse', 'Accounting', 'ERP', 'Communication', 'Productivity', 'Support', 'Calendar', 'AI', 'Developer Tools']

const CATEGORY_LABEL_KEYS: Record<string, keyof IntegrationListStrings['categories']> = {
  CRM: 'crm',
  'E-Commerce': 'ecommerce',
  Warehouse: 'warehouse',
  Accounting: 'accounting',
  ERP: 'erp',
  Communication: 'communication',
  Productivity: 'productivity',
  Support: 'support',
  Calendar: 'calendar',
  AI: 'ai',
  'Developer Tools': 'developerTools',
}

export function IntegrationsSection() {
  const router = useRouter()
  const { t } = useI18n()
  const list = t.settings.integrations.list
  const categoryLabel = (category: string) => {
    const key = CATEGORY_LABEL_KEYS[category]
    return key ? list.categories[key] : category
  }
  const [hoveredIntegration, setHoveredIntegration] = React.useState<string | null>(null)

  const { data: integrationConnectionsResult, isLoading: connectionsLoading } = useIntegrationConnections()
  const { data: channelIntegrationsResult, isLoading: channelLoading } = useChannelIntegrations()
  const { data: githubConnectionResult } = useGithubConnection()
  const { data: connectorCatalogResult, isLoading: connectorCatalogLoading } = useConnectorCatalog()
  const { data: workflowConnectionsResult } = useWorkflowIntegrations()

  const integrations = React.useMemo(() => {
    const crmConnections = integrationConnectionsResult?.data ?? []
    const isProviderConnected = (provider: string) =>
      crmConnections.some(c => c.provider === provider && c.status !== 'inactive')
    const mcpCount = crmConnections.filter(c => c.provider === 'mcp_server' && c.status === 'active').length

    // Cast through `unknown`, not the documented `Helpdesk.Api.ChannelIntegration`
    // shape: that type references an undefined `ChannelIntegrationStatus`
    // (lib/api/types/apps/helpdesk.types.ts), so trusting it here would just
    // trade one `any` for a broken type.
    const channelIntegrations = (
      (channelIntegrationsResult?.data as unknown as { integrations?: Array<{ provider: string; status: string }> })
        ?.integrations ?? []
    )
    const discordConnected = channelIntegrations.some(c => c.provider === 'discord' && c.status === 'connected')
    const slackConnected = channelIntegrations.some(c => c.provider === 'slack' && c.status === 'connected')
    const githubConnection = githubConnectionResult?.data
    const githubConnected = !!githubConnection && githubConnection.status === 'active'
    const connectorCatalog = connectorCatalogResult?.data ?? []
    const connectorConnected = (provider: string) =>
      connectorCatalog.some((entry) => entry.provider === provider && entry.connectionCount > 0)
    const workflowRows = workflowConnectionsResult?.data ?? []
    const workflowConnected = (type: string) => Boolean(liveConnection(workflowRows, type))

    // Edition flags: only integrations whose page this deployment serves
    // (`lib/edition-routes.ts`: syncs and webhooks the backend runs, MCP servers with WeldAgent),
    // and connectors the backend's catalog offers.
    const offered = integrationDefinitions.filter(def =>
      isRouteOffered(def.href || `/settings/integrations/${def.id}`) &&
      (!EDITION_CONNECTORS.has(def.id) || connectorCatalog.some((entry) => entry.provider === def.id))
    )
    return offered.map(def => {
      let connected = false
      if (def.id === 'discord') connected = discordConnected
      else if (def.id === 'slack') connected = slackConnected || workflowConnected('slack')
      else if (def.id === 'mcp_servers') connected = mcpCount > 0
      else if (def.id === 'github') connected = githubConnected
      else if (def.id === 'google_calendar') connected = isProviderConnected(def.id) || workflowConnected('google_calendar')
      else if (CONNECTOR_IDS.has(def.id)) connected = connectorConnected(def.id)
      else if (['attio', 'salesforce', 'hubspot'].includes(def.id)) connected = isProviderConnected(def.id)
      else connected = workflowConnected(def.id)
      const { descriptionKey, ...rest } = def
      return { ...rest, description: list.descriptions[descriptionKey], connected }
    })
  }, [integrationConnectionsResult, channelIntegrationsResult, githubConnectionResult, connectorCatalogResult, workflowConnectionsResult, list])

  const { integrationsByCategory, sortedCategories } = React.useMemo(() => {
    const grouped: Record<string, Integration[]> = {}
    integrations.forEach((integration) => {
      if (!grouped[integration.category]) grouped[integration.category] = []
      grouped[integration.category].push(integration)
    })
    const sorted = CATEGORY_ORDER.filter(cat => grouped[cat])
    Object.keys(grouped).forEach(cat => {
      if (!sorted.includes(cat)) sorted.push(cat)
    })
    return { integrationsByCategory: grouped, sortedCategories: sorted }
  }, [integrations])

  const scrollToCategory = (category: string) => {
    const element = document.getElementById(`category-${category.replace(/\s+/g, '-').toLowerCase()}`)
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  if (connectionsLoading || channelLoading || connectorCatalogLoading) {
    return <PageLoader fullScreen={false} />
  }

  if (integrations.length === 0) {
    return (
      <div className="mx-auto w-full max-w-[1150px] p-6">
        <EmptyState title={list.noneOfferedTitle} description={list.noneOfferedDescription} />
      </div>
    )
  }

  return (
    <div className="flex justify-center min-h-full relative">
      <div className="w-full max-w-[1150px] flex relative">
          {/* Categories Section */}
          <div className="hidden md:flex md:w-60 md:shrink-0 py-6 md:pl-8 border-r border-border">
            <div className="sticky top-6 w-full">
              <h2 className="text-[0.7rem] font-semibold text-muted-foreground tracking-wider mb-4 uppercase">
                {list.categoriesHeading}
              </h2>
              <div className="flex flex-col gap-1">
                {sortedCategories.map((category) => (
                  <Button
                    key={category}
                    variant="ghost"
                    onClick={() => scrollToCategory(category)}
                    className={cn(
                      'py-2 px-3 text-left text-sm border-none rounded-lg cursor-pointer transition-all -ml-3 mr-3',
                      'hover:bg-accent hover:text-foreground',
                      'text-muted-foreground font-normal'
                    )}
                  >
                    {categoryLabel(category)}
                  </Button>
                ))}
              </div>
            </div>
          </div>

          {/* Integrations Content */}
          <div className="flex-1 p-4 md:p-6 md:pl-8">
            {/* EU edition: integrations outside the EU that are switched off, and where to switch them on. */}
            <OutsideEuNotice services={integrations.map((integration) => integration.id)} className="mb-6" />
            {sortedCategories.map((category, index) => (
              <div
                key={category}
                id={`category-${category.replace(/\s+/g, '-').toLowerCase()}`}
                className="scroll-mt-6"
              >
                {index > 0 && (
                  <div className="border-t border-dashed border-border my-8" />
                )}
                <h2 className="text-[0.7rem] font-semibold text-muted-foreground tracking-wider mb-4 uppercase">
                  {categoryLabel(category)}
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {integrationsByCategory[category].map((integration) => (
                    <button
                      type="button"
                      key={integration.id}
                      className="block w-full text-left bg-card border border-border rounded-xl p-4 cursor-pointer transition-all relative hover:bg-accent/50 hover:border-border/80"
                      onMouseEnter={() => setHoveredIntegration(integration.id)}
                      onMouseLeave={() => setHoveredIntegration(null)}
                      onClick={() => router.push(integration.href || `/settings/integrations/${integration.id}`)}
                    >
                      {integration.connected && hoveredIntegration !== integration.id && (
                        <Badge className="absolute top-3 right-3 rounded bg-blue-100 text-blue-600 border-transparent dark:bg-blue-950 dark:text-blue-400">
                          {list.connected}
                        </Badge>
                      )}
                      {hoveredIntegration === integration.id && (
                        <ChevronRight className="absolute top-5 right-4 z-10 h-4 w-4 text-muted-foreground" />
                      )}
                      <span className="flex flex-col gap-3">
                        <span className="flex items-start gap-3">
                          <span className="w-10 h-10 rounded-[0.625rem] bg-white dark:bg-background border border-gray-200 dark:border-border flex items-center justify-center shrink-0">
                            {integration.icon}
                          </span>
                          <span className="block relative top-px">
                            <span className="flex items-center gap-1.5 mb-px">
                              <span className="block text-[0.9375rem] font-semibold text-foreground m-0">
                                {integration.name}
                              </span>
                              {/* EU edition: the data leaves the EU (ADR OPS-026). */}
                              <OutsideEuBadge code={integration.id} />
                            </span>
                            <span className="block text-xs text-muted-foreground m-0">
                              {categoryLabel(integration.category)}
                            </span>
                          </span>
                        </span>
                        <span className="block text-sm text-muted-foreground m-0 leading-[1.4] line-clamp-2">
                          {integration.description}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="pb-8" />
          </div>
        </div>
      </div>
  )
}
