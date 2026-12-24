
import { useState, useEffect, useMemo } from 'react';
import { HostEntityFormLayout, type HostFormSection, type HostSummaryField } from '../../components/host-entity-form-layout';
import { DomainAvailabilityChecker, type TransformedDomainResult } from '../../components/domain-availability-checker';
import { Search, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { checkoutErrorMessage, isPriceChanged, redirectToCheckout } from '@/lib/host/domain-purchase-client';
import { toast } from 'sonner';
import { useAppApi } from '@/lib/api/use-app-api';
import { cn } from '@/lib/utils';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import { formatDomainPrice } from '../../lib/format-domain-price';
import { MAX_CHECKOUT_DOMAINS } from '@weldsuite/core-api-client/schemas/domains';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import { billingDetailsFromSettings, type WorkspaceBillingSettings } from '@/app/settings/billing/billing-details';

export function DomainRegistrationClient() {
  const { t, language, plural } = useI18n();
  const tr = t.host.registration;

  const rotatingPhrases = [
    t.host.registrationPhrases.nextViralIdea,
    t.host.registrationPhrases.newStartup,
    t.host.registrationPhrases.sideProject,
    t.host.registrationPhrases.onlineStore,
    t.host.registrationPhrases.personalBrand,
    t.host.registrationPhrases.portfolio,
    t.host.registrationPhrases.business,
  ];

  useBreadcrumbs([
    { label: t.host.title, href: '/weldhost' },
    { label: t.host.domains.title, href: '/weldhost/domains' },
    { label: tr.title }
  ]);

  const { domains: domainsApi } = useAppApi();
  const { data: settingsData } = useWorkspaceSettings();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );
  // A purchase is refused until the workspace's billing details are complete.
  const detailsGate = useBillingDetailsGate(tr.billingDetailsRequired);
  const [selectedDomains, setSelectedDomains] = useState<TransformedDomainResult[]>([]);
  const [autoRenew] = useState(true);
  const [isPending, setIsPending] = useState(false);
  const [priceVersion, setPriceVersion] = useState(0);
  const [expandedDomains, setExpandedDomains] = useState<Set<string>>(new Set());
  const [hasSearched, setHasSearched] = useState(false);
  const [initialSearchQuery, setInitialSearchQuery] = useState('');
  const [currentPhraseIndex, setCurrentPhraseIndex] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);

  const totalCents = selectedDomains.reduce((sum, domain) => sum + (domain.price ?? 0), 0);
  const inclVat = selectedDomains.some((d) => d.priceIncludesVat);
  const vatLabel = inclVat ? tr.inclVat : tr.exclVat;

  // Rotate phrases
  useEffect(() => {
    const interval = setInterval(() => {
      setIsAnimating(true);
      setTimeout(() => {
        setCurrentPhraseIndex((prev) => (prev + 1) % rotatingPhrases.length);
        setIsAnimating(false);
      }, 300);
    }, 3000);

    return () => clearInterval(interval);
  }, [rotatingPhrases.length]);

  const handleDomainSelect = (domain: TransformedDomainResult) => {
    const exists = selectedDomains.find((d) => d.domain_name === domain.domain_name);
    if (exists) {
      setSelectedDomains((prev) => prev.filter((d) => d.domain_name !== domain.domain_name));
      return;
    }
    if (selectedDomains.length >= MAX_CHECKOUT_DOMAINS) {
      toast.error(tr.cartLimit.replace('{max}', String(MAX_CHECKOUT_DOMAINS)));
      return;
    }
    const cartCurrency = selectedDomains.find((d) => d.currency)?.currency?.toLowerCase();
    const nextCurrency = domain.currency?.toLowerCase();
    if (cartCurrency && nextCurrency && cartCurrency !== nextCurrency) {
      toast.error(tr.mixedCurrencyCart);
      return;
    }
    setSelectedDomains((prev) => [...prev, domain]);
  };

  const handleRemoveDomain = (domainName: string) => {
    setSelectedDomains(prev => prev.filter(d => d.domain_name !== domainName));
  };

  const toggleDomainExpand = (domainName: string) => {
    setExpandedDomains(prev => {
      const newSet = new Set(prev);
      if (newSet.has(domainName)) {
        newSet.delete(domainName);
      } else {
        newSet.add(domainName);
      }
      return newSet;
    });
  };

  // The total is no longer what would be charged (the registry's price moved,
  // or the billing details led to other VAT): show the new one first.
  const refreshPrices = async () => {
    const { data } = await domainsApi.check({ domains: selectedDomains.map((d) => d.domain_name) });
    const fresh = new Map(data.map((d) => [d.domain_name.toLowerCase(), d]));
    setSelectedDomains((prev) =>
      prev.flatMap((d) => {
        const now = fresh.get(d.domain_name.toLowerCase());
        if (!now) return [d];
        return now.available && now.price !== null ? [now] : [];
      }),
    );
    setPriceVersion((version) => version + 1);
  };

  const startCheckout = async () => {
    if (selectedDomains.length === 0) {
      toast.error(tr.selectAtLeastOne);
      return;
    }

    setIsPending(true);
    try {
      // Mollie's hosted checkout; it adds VAT to the catalogue prices. For
      // private people the VAT is in the prices shown, so it charges exactly
      // the total they saw, or nothing.
      const response = await domainsApi.checkout({
        domains: selectedDomains.map((d) => d.domain_name),
        autoRenew,
        years: 1,
        privacyProtection: true,
        ...(inclVat && { expectedTotal: totalCents }),
      });
      const checkoutUrl = response.data.checkoutUrl;
      if (!checkoutUrl) {
        throw new Error('Failed to create checkout session');
      }

      toast.success(
        plural(selectedDomains.length, tr.redirectingToCheckout)
      );

      setTimeout(() => {
        redirectToCheckout(checkoutUrl);
      }, 1000);
    } catch (error) {
      setIsPending(false);
      // Missing billing details: collect them, then run the checkout again.
      if (detailsGate.intercept(error, () => void startCheckout())) return;
      if (isPriceChanged(error)) {
        try {
          await refreshPrices();
          toast.info(tr.priceChanged);
          return;
        } catch {
          // The checkout's own message says it.
        }
      }
      toast.error(checkoutErrorMessage(error, t.host.purchase.checkoutFailed));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startCheckout();
  };

  // Initial hero state - Exact Vercel style
  if (!hasSearched) {
    return (
      <div
        className="min-h-[calc(100vh-100px)] flex flex-col items-center justify-center bg-[#fafafa] dark:bg-background"
      >
        <div className="w-full max-w-[540px] text-center px-4">
          {/* Title - responsive font size */}
          <h1
            className="leading-tight font-sans text-[32px] md:text-[48px] text-[#171717] dark:text-foreground"
            style={{
              fontWeight: 575,
              letterSpacing: '-0.02em',
            }}
          >
            {tr.heroTitle}
          </h1>

          {/* Animated subtitle - responsive font size */}
          <p
            className={cn(
              "leading-tight font-sans transition-all duration-300 -mt-2 md:-mt-3 text-[32px] md:text-[48px] text-[#888888] dark:text-muted-foreground",
              isAnimating ? "opacity-0 translate-y-1" : "opacity-100 translate-y-0"
            )}
            style={{
              fontWeight: 450,
              letterSpacing: '-0.02em',
            }}
          >
            {rotatingPhrases[currentPhraseIndex]}
          </p>

          {/* Tagline */}
          <p
            className="mt-3 md:mt-4 text-sm md:text-base text-[#666666] dark:text-muted-foreground"
            style={{
              fontWeight: 400,
              fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
            }}
          >
            {tr.heroTagline}
          </p>

          {/* Search Input: narrower than the title above it */}
          <div className="relative mx-auto mt-6 max-w-[440px] md:mt-8">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              data-testid="domain-search-input"
              placeholder={tr.heroSearchPlaceholder}
              className="w-full h-[44px] pl-[44px] pr-[50px] text-sm outline-none rounded-xl bg-white dark:bg-secondary text-foreground placeholder:text-muted-foreground border border-[#eaeaea] dark:border-white/15 focus:border-[#c0c0c0] dark:focus:border-white/30 transition-colors"
              style={{
                fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              }}
              value={initialSearchQuery}
              onChange={(e) => setInitialSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.currentTarget.value.trim().length >= 2) {
                  setHasSearched(true);
                }
              }}
            />
            {/* Search button */}
            <Button
              type="button"
              variant="ghost"
              data-testid="domain-search-button"
              className={cn(
                "absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-[7px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed p-0",
                initialSearchQuery.trim().length >= 2
                  ? "bg-[#171717] dark:bg-white hover:bg-[#171717] dark:hover:bg-white"
                  : "bg-[#e5e5e5] dark:bg-secondary hover:bg-[#e5e5e5] dark:hover:bg-secondary"
              )}
              disabled={initialSearchQuery.trim().length < 2}
              onClick={() => {
                if (initialSearchQuery.trim().length >= 2) {
                  setHasSearched(true);
                }
              }}
            >
              <ChevronRight className={cn(
                "h-4 w-4",
                initialSearchQuery.trim().length >= 2
                  ? "text-white dark:text-black"
                  : "text-muted-foreground"
              )} />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // A Mollie payment is single-currency, so the cart takes whichever currency
  // the selected domains carry.
  const cartCurrency = selectedDomains.find((d) => d.currency)?.currency ?? null;

  /**
   * Prices arrive in cents. The previous formatter rendered them as decimals
   * (1125 cents became "11,25") and fell back to a literal 11.25 — a currency
   * unit summed into a cents total. A domain with no price can't be added to
   * the cart at all, so null here is an anomaly: say so, never guess a figure.
   */
  const formatPrice = (cents: number | null | undefined, currency?: string | null) =>
    formatDomainPrice(cents, currency ?? cartCurrency, language) ?? tr.priceUnavailable;

  const totalFormatted = formatPrice(totalCents);

  // Mobile summary content (shown under search on mobile)
  const mobileSummaryContent = selectedDomains.length > 0 ? (
    <div className="bg-background rounded-lg border border-border p-4 space-y-3">
      <h3 className="text-sm font-semibold">{tr.purchaseSummary}</h3>
      {selectedDomains.map((domain, index) => {
        const priceFormatted = formatPrice(domain.price, domain.currency);
        return (
          <div key={domain.domain_name} className={`flex items-center justify-between ${index > 0 ? 'pt-2 border-t border-input' : ''}`}>
            <span className="min-w-0 mr-2">
              <span className="block text-sm truncate">{domain.domain_name}</span>
              {inclVat && domain.renewalPrice != null && (
                <span className="block text-xs text-muted-foreground">
                  {tr.renewsAt.replace('{price}', formatPrice(domain.renewalPrice, domain.currency))}
                </span>
              )}
            </span>
            <span className="text-sm font-medium flex-shrink-0">{priceFormatted}</span>
          </div>
        );
      })}
      <div className="flex items-center justify-between pt-2 border-t border-input">
        <span className="text-sm font-semibold">{tr.total} <span className="text-xs font-normal text-muted-foreground">({vatLabel})</span></span>
        <span className="text-sm font-semibold">{totalFormatted}</span>
      </div>
      <p className="text-xs text-muted-foreground">{inclVat ? tr.vatNoteIncluded : tr.vatNote}</p>
      <Button
        onClick={handleSubmit}
        disabled={isPending || selectedDomains.length === 0}
        className="w-full mt-2"
        size="sm"
      >
        {isPending ? tr.processing : tr.proceedToPayment}
      </Button>
    </div>
  ) : null;

  // Form sections
  const sections: HostFormSection[] = [
    {
      title: '',
      icon: Search,
      description: '',
      content: (
        <DomainAvailabilityChecker
          showCategories={true}
          onDomainSelect={handleDomainSelect}
          onDomainRemove={handleRemoveDomain}
          selectedDomainNames={selectedDomains.map(d => d.domain_name)}
          initialSearchTerm={initialSearchQuery}
          mobileSlot={mobileSummaryContent}
          priceVersion={priceVersion}
        />
      ),
    },
  ];

  const summaryFields: HostSummaryField[] = [];

  const summaryBottomFields: HostSummaryField[] = [
    {
      label: (
        <span className="text-base">
          {tr.total} <span className="text-xs font-normal text-muted-foreground">({vatLabel})</span>
        </span>
      ),
      value: <span className="text-base font-semibold">{totalFormatted}</span>,
      bordered: false,
    },
  ];

  const summaryContent = selectedDomains.length > 0 ? (
    <div className="space-y-3">
      {selectedDomains.map((domain, index) => {
        const priceFormatted = formatPrice(domain.price, domain.currency);
        const isExpanded = expandedDomains.has(domain.domain_name);

        return (
          <div key={domain.domain_name} className={`group space-y-2 ${index > 0 ? 'pt-4 mt-4 border-t border-input' : ''}`}>
            <button
              type="button"
              className="flex w-full items-center justify-between text-left cursor-pointer"
              aria-expanded={isExpanded}
              onClick={() => toggleDomainExpand(domain.domain_name)}
            >
              <span className="flex items-center gap-1">
                <span className="text-sm font-medium">{domain.domain_name}</span>
                {isExpanded ? (
                  <ChevronUp className="h-4 w-4 text-muted-foreground transition-opacity" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                )}
              </span>
              <span className="text-sm font-medium">{priceFormatted}</span>
            </button>

            {isExpanded && (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr.registrationPeriod}</span>
                  <span className="font-medium">{tr.oneYear}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr.autoRenew}</span>
                  <span className="font-medium">{autoRenew ? tr.enabled : tr.disabled}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr.whoisPrivacy}</span>
                  <span className="font-medium">{tr.free}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr.dnsManagement}</span>
                  <span className="font-medium">{tr.free}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr.customerSupport}</span>
                  <span className="font-medium">{tr.support247}</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveDomain(domain.domain_name);
                }}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline h-auto p-0"
              >
                {tr.remove}
              </Button>
              {(!inclVat || domain.renewalPrice != null) && (
                <span className="text-xs text-muted-foreground">
                  {tr.renewsAt.replace(
                    '{price}',
                    inclVat ? formatPrice(domain.renewalPrice, domain.currency) : priceFormatted,
                  )}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <>
    <HostEntityFormLayout
      title={tr.title}
      subtitle={tr.subtitle}
      sections={sections}
      summaryTitle={tr.purchaseSummary}
      summaryFields={summaryFields}
      summaryBottomFields={summaryBottomFields}
      summaryContent={summaryContent}
      onSubmit={handleSubmit}
      isPending={isPending || selectedDomains.length === 0}
      submitText={tr.proceedToPayment}
      submitVariant="default"
      showBackButton={false}
    />
    <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </>
  );
}
