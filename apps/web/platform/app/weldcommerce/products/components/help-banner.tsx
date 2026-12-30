/** How many products could do better, and why, with a way to see them. */
import { Button } from '@weldsuite/ui/components/button';
import type { ProductHelp, ProductHelpSummary } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { AppIcon } from '@/components/app-icon';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

const REASONS = ['no_text', 'short_text', 'no_photo', 'no_price', 'no_cost', 'low_margin', 'offer', 'ready_draft', 'not_in_channel'] as const satisfies readonly ProductHelp[];

export function HelpBanner({ summary }: Readonly<{ summary: ProductHelpSummary }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.products;
  if (summary.better <= 0) return null;
  const locale = getLocale();
  const reasons = REASONS.flatMap((reason) => {
    const count = summary.help[reason] ?? 0;
    return count > 0 ? [{ count, text: plural(count, copy.reasons[reason], locale) }] : [];
  })
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return (
    <div className="m-4 flex flex-wrap items-center gap-3 rounded-2xl bg-agent-soft px-4 py-3">
      <AppIcon icon="weldagent" className="size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{plural(summary.better, copy.bannerTitle, locale)}</p>
        {reasons.length > 0 ? <p className="text-[13px] text-muted-foreground">{reasons.map((reason) => reason.text).join(', ')}</p> : null}
      </div>
      <Button asChild size="sm" variant="outline">
        <Link href="/weldcommerce/products?view=better">{copy.bannerShowFirst}</Link>
      </Button>
    </div>
  );
}
