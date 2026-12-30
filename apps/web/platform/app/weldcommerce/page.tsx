/**
 * WeldCommerce's Today: what needs a person now, in order, and what was done
 * without one. A phone shows the first question as a card to answer in place.
 * The figures are on Analytics.
 */
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import type { CommerceToday } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { AskAgentComposer } from '@/components/app-assistant/composer';
import { ReadyList, type ReadyItem } from '@/components/home/ready-list';
import { useCommerceToday } from '@/hooks/queries/use-commerce-assistant-queries';
import { useIsMobile } from '@/hooks/use-mobile';
import { useUser } from '@/lib/auth';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { amount, dayMonth, number } from './lib/assistant-format';
import { questionText, type AssistantCopy } from './lib/assistant-text';
import { fill } from './lib/text';
import { CommerceOverviewSkeleton } from './skeletons';
import { LimitPicture } from './today/limit-picture';
import { DoneSection, QuestionCard } from './today/sections';

export function greetingFor(hour: number, copy: AssistantCopy['today']['greeting']): string {
  if (hour < 12) return copy.morning;
  return hour < 18 ? copy.afternoon : copy.evening;
}

/** The lines of what is ready, orders first. On a phone the first question is a card of its own, not a line. */
function useLines(today: CommerceToday, withOrders: boolean): ReadyItem[] {
  const { t } = useI18n();
  const assistant = t.weldcommerceAssistant;
  const copy = assistant.today;
  const locale = getLocale();
  const lines: ReadyItem[] = [];
  const { orders, newProducts, offer, products } = today;
  if (withOrders && orders && orders.waiting > 0) {
    const first = orders.first;
    const going = orders.goingOut > 0 ? plural(orders.goingOut, copy.goingOut, locale) : null;
    lines.push({
      key: 'commerce:orders',
      app: 'weldcommerce',
      title: plural(orders.waiting, copy.waitsTitle, locale),
      detail: [first ? questionText(first, assistant.question).headline : null, going].filter(Boolean).join(' ') || undefined,
      picture: first?.kind === 'approval' ? <LimitPicture question={first} /> : undefined,
      href: '/weldcommerce/orders?view=waiting',
      action: plural(orders.waiting, copy.lookAt, locale),
    });
  }
  if (newProducts && newProducts.count > 0) {
    lines.push({
      key: 'commerce:new-products',
      app: 'weldcommerce',
      title: plural(newProducts.count, copy.newProducts, locale),
      detail: newProducts.source ? fill(copy.newProductsFrom, { source: newProducts.source }) : copy.newProductsNoSource,
      href: newProducts.batchId ? `/weldcommerce/products/new-from-list/${newProducts.batchId}` : '/weldcommerce/products/new-from-list',
      action: plural(newProducts.count, copy.goThrough, locale),
    });
  }
  if (offer?.first) {
    lines.push({
      key: 'commerce:offer',
      app: 'weldcommerce',
      title: fill(copy.offerTitle[offer.first.reason], { units: number(offer.first.reason === 'expires' ? offer.first.leftOver : offer.first.units), name: offer.first.item.name }),
      detail: fill(copy.offerDetail, { count: number(offer.first.leftOver), date: dayMonth(offer.first.until) }),
      href: '/weldcommerce/discounts?tab=ideas',
      action: copy.seeOffer,
    });
  }
  if (products && products.couldDoBetter > 0) {
    lines.push({
      key: 'commerce:better',
      app: 'weldcommerce',
      title: plural(products.couldDoBetter, copy.better, locale),
      detail: copy.betterDetail,
      href: '/weldcommerce/products?view=better',
      action: copy.showProducts,
    });
  }
  return lines;
}

function Start() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.today;
  const canProduct = useCan('products:create');
  const canChannel = useCan('commerce_channels:create');
  return (
    <EmptyState
      title={copy.emptyTitle}
      description={copy.emptyDescription}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {canProduct ? (
            <Button asChild size="sm">
              <Link href="/weldcommerce/products?view=table">{copy.emptyProduct}</Link>
            </Button>
          ) : null}
          {canProduct ? (
            <Button asChild size="sm" variant="outline">
              <Link href="/weldcommerce/products/new-from-list">{copy.emptyList}</Link>
            </Button>
          ) : null}
          {canChannel ? (
            <Button asChild size="sm" variant="outline">
              <Link href="/settings/apps/weldcommerce?tab=channels">{copy.emptyChannel}</Link>
            </Button>
          ) : null}
        </div>
      }
    />
  );
}

function Today({ today }: Readonly<{ today: CommerceToday }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.today;
  const locale = getLocale();
  const { user } = useUser();
  const mobile = useIsMobile();
  const question = mobile ? (today.orders?.first ?? null) : null;
  const lines = useLines(today, !question);
  const greeting = greetingFor(new Date().getHours(), copy.greeting);
  const { yesterday, lastWeek } = today;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-6 p-4 md:p-6">
          <header className="space-y-1">
            <h1 className="text-[29px] font-medium leading-tight tracking-tight">{user?.firstName ? `${greeting}, ${user.firstName}` : greeting}</h1>
            {yesterday ? (
              <p className="text-sm text-muted-foreground">
                {fill(plural(yesterday.orders, mobile ? copy.yesterdayShort : copy.yesterday, locale), { amount: amount(yesterday.revenue, yesterday.currency) })}{' '}
                {!mobile && yesterday.usual ? `${copy.usual[yesterday.usual]} ` : null}
                {!mobile && lastWeek ? `${copy.lastWeek[lastWeek]} ` : null}
                <Link href="/weldcommerce/analytics?ask=last_week" className="text-foreground underline-offset-4 hover:underline">
                  {copy.seeWhy}
                </Link>
              </p>
            ) : null}
          </header>
          {today.empty ? (
            <Start />
          ) : (
            <>
              {question ? <QuestionCard key={question.id} question={question} /> : null}
              {question && lines.length > 0 ? <h2 className="text-sm font-medium">{copy.afterThis}</h2> : null}
              <ReadyList items={lines} />
              {!question && lines.length === 0 ? <EmptyState title={copy.allDone} description={copy.allDoneHint} /> : null}
              <DoneSection done={today.done} />
            </>
          )}
        </div>
      </div>
      <AskAgentComposer placeholder={mobile ? copy.askShort : t.weldcommerceAssistant.common.askPlaceholder} />
    </div>
  );
}

export default function CommerceTodayPage() {
  const { t } = useI18n();
  const query = useCommerceToday();
  if (query.isError && !query.data) {
    return (
      <div className="p-6">
        <ErrorState message={t.weldcommerceAssistant.today.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) return <CommerceOverviewSkeleton />;
  return <Today today={query.data} />;
}
